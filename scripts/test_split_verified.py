#!/usr/bin/env python3
"""全量书源已校验/未通过拆分单元测试（离线）。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import split_verified as sv  # noqa: E402
from validation.models import identity_key, assert_no_plaintext_secrets  # noqa: E402

A = {"bookSourceName": "通过源", "bookSourceUrl": "https://a.example.com", "bookSourceType": 0, "_category": "内部"}
B = {"bookSourceName": "待复核源", "bookSourceUrl": "https://b.example.com", "bookSourceType": 0}
C = {"bookSourceName": "隔离源", "bookSourceUrl": "https://c.example.com", "bookSourceType": 0}
D = {"bookSourceName": "未校验源", "bookSourceUrl": "https://d.example.com", "bookSourceType": 0}


class SplitVerifiedTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.src = self.root / "sources"
        self.rep = self.root / "reports"
        self.src.mkdir()
        self.rep.mkdir()
        self.orig_out, self.orig_rep = sv.SOURCES_DIR, sv.REPO_ROOT
        sv.SOURCES_DIR = self.src
        sv.REPO_ROOT = self.root
        (self.src / "pool.json").write_text(json.dumps([A, B, C, D], ensure_ascii=False), encoding="utf-8")
        records = [
            {"identity_key": identity_key(A), "disposition": "ENABLE", "verdict": "valid", "human_explanation": "通过"},
            {"identity_key": identity_key(B), "disposition": "REVIEW", "verdict": "timeout", "human_explanation": "超时≠失效"},
            {"identity_key": identity_key(C), "disposition": "QUARANTINE", "verdict": "invalid", "human_explanation": "结构失效"},
        ]
        (self.rep / "report.json").write_text(json.dumps({"records": records}, ensure_ascii=False), encoding="utf-8")

    def tearDown(self) -> None:
        sv.SOURCES_DIR, sv.REPO_ROOT = self.orig_out, self.orig_rep
        self.tmp.cleanup()

    def test_split_buckets_and_clean_contract(self) -> None:
        code = sv.main(["--sources", str(self.src / "pool.json"), "--report", str(self.rep / "report.json"),
                        "--out-dir", str(self.src), "--report-dir", str(self.rep / "split")])
        self.assertEqual(code, 0)
        verified = json.loads((self.src / "verified.json").read_text(encoding="utf-8"))
        not_passed = json.loads((self.src / "not-passed.json").read_text(encoding="utf-8"))
        self.assertEqual([x["bookSourceName"] for x in verified], ["通过源"])
        self.assertEqual({x["bookSourceName"] for x in not_passed}, {"待复核源", "隔离源", "未校验源"})
        self.assertNotIn("_category", verified[0])
        self.assertNotIn("_origin_file", verified[0])
        manifest = json.loads((self.rep / "split" / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["disposition_counts"], {"ENABLE": 1, "REVIEW": 1, "QUARANTINE": 1, "UNVALIDATED": 1})
        index = json.loads((self.rep / "split" / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(index[identity_key(B)]["verdict"], "timeout")
        self.assertEqual(index[identity_key(D)]["disposition"], "UNVALIDATED")
        self.assertTrue(assert_no_plaintext_secrets((self.rep / "split" / "summary.md").read_text(encoding="utf-8")))


if __name__ == "__main__":
    unittest.main()
