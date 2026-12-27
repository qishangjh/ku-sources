#!/usr/bin/env python3
"""酷阅口径可行版生成 / diff / 备份写回单元测试（离线，不改写仓库 sources）。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_kuyue_sources as bks  # noqa: E402
from validation.models import identity_key, assert_no_plaintext_secrets  # noqa: E402

GOOD = {"bookSourceName": "常规小说", "bookSourceUrl": "https://a.example.com", "bookSourceType": 0,
        "bookSourceGroup": "综合小说", "searchUrl": "https://a.example.com/s?q={{key}}"}
MANGA = {"bookSourceName": "漫画源", "bookSourceUrl": "https://m.example.com", "bookSourceType": 2,
         "bookSourceGroup": "漫画", "searchUrl": "https://m.example.com/s?q={{key}}"}
ADULT = {"bookSourceName": "成人向", "bookSourceUrl": "https://x.example.com", "bookSourceType": 0,
         "bookSourceGroup": "成人向", "searchUrl": "https://x.example.com/s?q={{key}}"}
BAD = {"bookSourceName": "隔离源", "bookSourceUrl": "https://b.example.com", "bookSourceType": 0,
       "searchUrl": "https://b.example.com/s?q={{key}}"}


class BuildKuyueSourcesTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.sources_dir = self.root / "sources"
        self.sources_dir.mkdir()
        self.candidates_dir = self.root / "candidates"
        self.orig_sources = bks.SOURCES_DIR
        bks.SOURCES_DIR = self.sources_dir
        self.input_file = self.root / "normalized.json"
        self.input_file.write_text(json.dumps([GOOD, MANGA, ADULT, BAD], ensure_ascii=False), encoding="utf-8")
        self.report_file = self.root / "report.json"
        records = []
        for src, disp in ((GOOD, "ENABLE"), (MANGA, "ENABLE"), (ADULT, "ENABLE"), (BAD, "QUARANTINE")):
            records.append({"identity_key": identity_key(src), "book_source_name": src["bookSourceName"],
                            "disposition": disp, "verdict": "valid" if disp == "ENABLE" else "rule_mismatch"})
        self.report_file.write_text(json.dumps({"records": records}, ensure_ascii=False), encoding="utf-8")
        for name in bks.TARGETS:
            self.sources_dir.joinpath(f"{name}.json").write_text("[]\n", encoding="utf-8")

    def tearDown(self) -> None:
        bks.SOURCES_DIR = self.orig_sources
        self.tmp.cleanup()

    def test_dry_run_categories_and_diff(self) -> None:
        code = bks.main(["--report", str(self.report_file), "--source-file", str(self.input_file),
                         "--candidates-dir", str(self.candidates_dir)])
        self.assertEqual(code, 0)
        all_c = json.loads((self.candidates_dir / "all.json").read_text(encoding="utf-8"))
        books_c = json.loads((self.candidates_dir / "books.json").read_text(encoding="utf-8"))
        manga_c = json.loads((self.candidates_dir / "manga.json").read_text(encoding="utf-8"))
        self.assertEqual({x["bookSourceName"] for x in all_c}, {"常规小说", "漫画源", "成人向"})
        self.assertEqual({x["bookSourceName"] for x in books_c}, {"常规小说"})
        self.assertEqual({x["bookSourceName"] for x in manga_c}, {"漫画源"})
        diff = json.loads((self.candidates_dir / "diff.json").read_text(encoding="utf-8"))
        self.assertEqual(diff["books"]["added_count"], 1)
        self.assertEqual(json.loads((self.sources_dir / "books.json").read_text(encoding="utf-8")), [])  # 未改写
        self.assertTrue(assert_no_plaintext_secrets((self.candidates_dir / "diff.md").read_text(encoding="utf-8")))

    def test_field_level_diff_and_writeback_rollback(self) -> None:
        changed = dict(GOOD, bookSourceName="常规小说-改版")
        (self.sources_dir / "books.json").write_text(json.dumps([changed], ensure_ascii=False), encoding="utf-8")
        code = bks.main(["--report", str(self.report_file), "--source-file", str(self.input_file),
                         "--candidates-dir", str(self.candidates_dir), "--confirm-write"])
        self.assertEqual(code, 0)
        diff = json.loads((self.candidates_dir / "diff.json").read_text(encoding="utf-8"))
        self.assertEqual(diff["books"]["changed_count"], 1)
        self.assertEqual(diff["books"]["changed"][identity_key(GOOD)]["bookSourceName"]["before"], "常规小说-改版")
        self.assertEqual(json.loads((self.sources_dir / "books.json").read_text(encoding="utf-8"))[0]["bookSourceName"], "常规小说")
        manifest = json.loads((self.candidates_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertTrue(manifest["writeback_performed"])
        backup_dir = Path(manifest["writeback"]["backup_dir"])
        self.assertEqual(bks.main(["--rollback", str(backup_dir)]), 0)
        self.assertEqual(json.loads((self.sources_dir / "books.json").read_text(encoding="utf-8"))[0]["bookSourceName"], "常规小说-改版")

    def test_redacts_secrets_in_diff(self) -> None:
        secret_src = dict(GOOD, header=json.dumps({"Cookie": "session=SecretValue123"}))
        (self.sources_dir / "books.json").write_text(json.dumps([secret_src], ensure_ascii=False), encoding="utf-8")
        bks.main(["--report", str(self.report_file), "--source-file", str(self.input_file),
                  "--candidates-dir", str(self.candidates_dir)])
        text = (self.candidates_dir / "diff.json").read_text(encoding="utf-8") + (self.candidates_dir / "diff.md").read_text(encoding="utf-8")
        self.assertNotIn("SecretValue123", text)
        self.assertTrue(assert_no_plaintext_secrets(text))


if __name__ == "__main__":
    unittest.main()
