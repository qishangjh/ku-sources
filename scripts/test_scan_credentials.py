#!/usr/bin/env python3
"""SEC-01 统一凭据形态扫描器 8 项回归用例（夹具均为明显假造样例，不含真实凭据）。"""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from scan_credentials import load_patterns, main, scan_line

PATTERNS = Path(__file__).with_name("credential_patterns.json")
SPEC = load_patterns(PATTERNS)

# 全部为合成占位样例（重复字符），非真实凭据
FAKE = {
    "github_fine_grained_pat": "github_pat_" + "A" * 30,
    "github_classic_token": "ghp_" + "B" * 30,
    "bearer_token": "Bearer " + "C" * 30,
    "jwt": "eyJ" + "D" * 20 + "." + "E" * 20 + "." + "F" * 20,
    "authorization_header": "authorization: " + "G" * 40,
    "cookie_header": "Cookie: sid=" + "H" * 24,
    "session_param": "session=" + "I" * 24,
}


class TestScanCredentials(unittest.TestCase):
    def test_01_all_seven_rules_covered(self):
        self.assertEqual({r["id"] for r in json.loads(PATTERNS.read_text(encoding="utf-8"))["rules"]}, set(FAKE))
        for rule_id, sample in FAKE.items():
            with self.subTest(rule=rule_id):
                hits = scan_line(sample, SPEC)
                self.assertTrue(hits, f"规则 {rule_id} 未命中合成样例")
                self.assertIn(rule_id, {r for h in hits for r in h["rules"]})

    def test_02_placeholders_allowed(self):
        for line in [
            'authorization: <REDACTED>',
            '"authorization": "[REDACTED]"',
            '"cookie": "REDACTED"',
        ]:
            with self.subTest(line=line):
                self.assertEqual(scan_line(line, SPEC), [])

    def test_03_rule_code_not_flagged(self):
        for line in [
            "var token = match[1];",
            "var t = token= java.get('x');",
            "searchUrl = 'https://x.com/?token = match';",
        ]:
            with self.subTest(line=line):
                self.assertEqual(scan_line(line, SPEC), [])

    def test_04_url_query_uuid_token_not_flagged(self):
        line = "https://example.com/api?_token=123e4567-e89b-12d3-a456-426614174000&page=1"
        self.assertEqual(scan_line(line, SPEC), [])

    def test_05_php_sessid_concat_template_not_flagged(self):
        line = "var url = 'https://x.com/?PHPSESSID=' + java.getCookie('PHPSESSID');"
        self.assertEqual(scan_line(line, SPEC), [])

    def test_06_overlap_merge(self):
        line = '"header": "' + "authorization: YunTu." + FAKE["jwt"] + '"'
        hits = scan_line(line, SPEC)
        self.assertEqual(len(hits), 1)
        self.assertIn("authorization_header", hits[0]["rules"])
        self.assertIn("jwt", hits[0]["rules"])
        self.assertGreater(hits[0]["length"], 60)
        self.assertIn("[len=", hits[0]["mask"])
        self.assertNotIn("eyJ", hits[0]["mask"])

    def test_07_cli_exit_code(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / "sources"
            root.mkdir()
            self.assertEqual(main(["--root", str(root), "--json"]), 0)
            (root / "sample.json").write_text('{"x": "' + FAKE["github_fine_grained_pat"] + '"}', encoding="utf-8")
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = main(["--root", str(root), "--json"])
            self.assertEqual(code, 1)
            self.assertEqual(json.loads(buf.getvalue())["hits"][0]["rules"], ["github_fine_grained_pat"])

    def test_08_output_never_leaks_plaintext(self):
        line = '"authorization": "' + FAKE["jwt"] + '"'
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / "reports"
            root.mkdir()
            (root / "r.json").write_text(line + "\n", encoding="utf-8")
            for flag in ([], ["--json"]):
                buf = io.StringIO()
                with contextlib.redirect_stdout(buf):
                    code = main(["--root", str(root)] + flag)
                out = buf.getvalue()
                self.assertEqual(code, 1)
                self.assertNotIn(FAKE["jwt"], out)
                self.assertNotIn("eyJ", out)
                self.assertIn("[len=", out)


if __name__ == "__main__":
    unittest.main()
