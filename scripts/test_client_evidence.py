#!/usr/bin/env python3
"""客户端实测证据闭环单元测试（离线，不发起网络请求）。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import client_evidence as ce  # noqa: E402
from validation.models import identity_key, rules_hash  # noqa: E402

SAMPLE = {
    "bookSourceName": "示例书源",
    "bookSourceUrl": "https://example.com",
    "bookSourceType": 0,
    "searchUrl": "https://example.com/search?q={{key}}",
    "ruleSearch": {"bookList": "@css:tbody tr", "name": "tag.a@text", "bookUrl": "tag.a@href"},
    "ruleToc": {"chapterList": "@css:a[href]"},
    "ruleContent": {"content": "id.content@text"},
}
PAT = "".join(["github_pat_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"])


class ClientEvidenceTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.store = self.root / "store.json"
        self.report = self.root / "report.json"
        self.out = self.root / "derived.json"
        self.audit = self.root / "audit.jsonl"
        self.source_file = self.root / "source.json"
        self.source_file.write_text(json.dumps(SAMPLE, ensure_ascii=False), encoding="utf-8")
        self.report_data = {
            "generated_at": "2026-12-27T00:00:00Z",
            "summary": {"total": 1},
            "records": [{
                "identity_key": identity_key(SAMPLE),
                "rules_hash": rules_hash(SAMPLE),
                "book_source_name": "示例书源",
                "verdict": "needs_client_test",
                "disposition": "REVIEW",
                "prior_tags": [],
            }],
            "audit": {"notes": []},
        }
        self.report.write_text(json.dumps(self.report_data, ensure_ascii=False), encoding="utf-8")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def run_cli(self, *argv: str) -> int:
        return ce.main(list(argv))

    def test_record_preview_and_confirm_promotion(self) -> None:
        self.assertEqual(self.run_cli("record", "--source", str(self.source_file), "--result", "pass",
                                      "--notes", "客户端搜索/详情/目录/正文实测通过", "--store", str(self.store)), 0)
        self.assertEqual(self.run_cli("verify", "--store", str(self.store)), 0)
        self.assertEqual(self.run_cli("status", "--report", str(self.report), "--store", str(self.store)), 0)
        # 默认预览不得升级
        self.assertEqual(self.run_cli("apply", "--report", str(self.report), "--out", str(self.out),
                                      "--store", str(self.store), "--audit", str(self.audit)), 0)
        preview = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(preview["client_evidence_apply"]["eligible_count"], 1)
        self.assertEqual(preview["client_evidence_apply"]["promotions_applied"], 0)
        self.assertTrue(preview["client_evidence_apply"]["requires_confirmation"])
        self.assertEqual(preview["records"][0]["disposition"], "REVIEW")
        self.assertFalse(self.audit.is_file())
        # 显式确认后升级
        self.assertEqual(self.run_cli("apply", "--report", str(self.report), "--out", str(self.out),
                                      "--store", str(self.store), "--audit", str(self.audit),
                                      "--confirm", "--confirmed-by", "维护者A"), 0)
        applied = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(applied["records"][0]["disposition"], "ENABLE")
        self.assertEqual(applied["records"][0]["verdict"], "needs_client_test")  # 不伪造 verdict
        self.assertTrue(applied["records"][0]["client_verified"])
        self.assertEqual(applied["client_evidence_apply"]["promotions_applied"], 1)
        audit_lines = self.audit.read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(audit_lines), 1)
        self.assertEqual(json.loads(audit_lines[0])["confirmed_by"], "维护者A")
        store = json.loads(self.store.read_text(encoding="utf-8"))
        self.assertEqual(store["records"][0]["promotion"]["status"], "promoted")

    def test_rule_change_invalidates_evidence(self) -> None:
        self.assertEqual(self.run_cli("record", "--source", str(self.source_file), "--result", "pass", "--store", str(self.store)), 0)
        changed = dict(SAMPLE, searchUrl="https://example.com/search?keyword={{key}}")
        self.report_data["records"][0]["rules_hash"] = rules_hash(changed)
        self.report.write_text(json.dumps(self.report_data, ensure_ascii=False), encoding="utf-8")
        self.assertEqual(self.run_cli("apply", "--report", str(self.report), "--out", str(self.out),
                                      "--store", str(self.store), "--audit", str(self.audit), "--confirm"), 0)
        applied = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(applied["client_evidence_apply"]["eligible_count"], 0)
        self.assertEqual(applied["records"][0]["disposition"], "REVIEW")
        self.assertFalse(self.audit.is_file())

    def test_fail_evidence_never_auto_disables(self) -> None:
        self.assertEqual(self.run_cli("record", "--source", str(self.source_file), "--result", "fail",
                                      "--notes", "客户端实测目录改版", "--store", str(self.store)), 0)
        self.assertEqual(self.run_cli("apply", "--report", str(self.report), "--out", str(self.out),
                                      "--store", str(self.store), "--audit", str(self.audit), "--confirm"), 0)
        applied = json.loads(self.out.read_text(encoding="utf-8"))
        self.assertEqual(applied["records"][0]["disposition"], "REVIEW")
        self.assertEqual(applied["client_evidence_apply"]["promotions_applied"], 0)

    def test_fail_closed_on_plaintext_credentials(self) -> None:
        payload = {"source": SAMPLE, "result": "pass", "notes": f"Cookie: session={PAT}"}
        payload_file = self.root / "payload.json"
        payload_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        self.assertEqual(self.run_cli("record", "--payload", str(payload_file), "--store", str(self.store)), 2)
        self.assertFalse(self.store.is_file())

    def test_reject_absolute_evidence_ref(self) -> None:
        self.assertEqual(self.run_cli("record", "--source", str(self.source_file), "--result", "pass",
                                      "--evidence-ref", "C:/Users/me/secret.png", "--store", str(self.store)), 2)

    def test_payload_and_stage_validation(self) -> None:
        payload = {"source": SAMPLE, "result": "PASS", "stages": {"search": "passed", "content": "passed"},
                   "client": "KUreader", "confirmed_by": "Qi"}
        pf = self.root / "payload.json"
        pf.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        self.assertEqual(self.run_cli("record", "--payload", str(pf), "--store", str(self.store)), 0)
        store = json.loads(self.store.read_text(encoding="utf-8"))
        self.assertEqual(store["records"][0]["result"], "pass")
        self.assertEqual(store["records"][0]["stages"]["content"], "passed")


if __name__ == "__main__":
    unittest.main()
