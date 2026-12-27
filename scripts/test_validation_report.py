#!/usr/bin/env python3
"""BUG-A / BUG-B 回归单测：主键含 ? 不被 URL 重编码、统计计数键名不被掩码、PAT 仍 fail-closed。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validation.models import ProbePolicy, assert_no_plaintext_secrets, redact_deep, redact_string  # noqa: E402
from validation.report import build_report, write_report  # noqa: E402

PAT = "".join(["github_pat_", "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"])


class RedactionConsistencyTest(unittest.TestCase):
    def test_bug_a_identity_key_with_query_preserved(self) -> None:
        for key in (
            "https://ubook.reader.qq.com/?g_f=4000001|0",
            "https://so.ihuaben.com/search?keyword=我是|0",
            "https://fanqienovel.com##漫画版|2",
        ):
            self.assertEqual(redact_string(key), key)
            self.assertEqual(redact_deep({"identity_key": key})["identity_key"], key)

    def test_bug_a_sensitive_query_value_still_masked(self) -> None:
        url = "https://example.com/search?q=abc123&token=SecretValue123&x-argus=SignValue456"
        redacted = redact_string(url)
        self.assertIn("q=abc123", redacted)
        self.assertNotIn("SecretValue123", redacted)
        self.assertNotIn("SignValue456", redacted)
        self.assertTrue(assert_no_plaintext_secrets(redacted))

    def test_bug_b_statistics_counts_kept_as_integers(self) -> None:
        report = {
            "summary": {
                "total": 656,
                "verdict_counts": {"auth_required": 30, "CSS_TOKEN_MISS": 77, "valid": 154},
                "error_kind_counts": {"CSS_TOKEN_MISS": 77, "HTTP_403": 30, "null": 154},
                "disposition_counts": {"ENABLE": 154, "REVIEW": 399, "QUARANTINE": 103},
            },
            "records": [
                {"identity_key": "https://ubook.reader.qq.com/?g_f=4000001|0", "verdict": "auth_required", "evidence": [{"url": "https://example.com/?q=a&cookie=Secret123"}]},
            ],
        }
        safe = redact_deep(report)
        self.assertEqual(safe["summary"]["verdict_counts"]["auth_required"], 30)
        self.assertEqual(safe["summary"]["error_kind_counts"]["CSS_TOKEN_MISS"], 77)
        self.assertEqual(safe["summary"]["disposition_counts"]["REVIEW"], 399)
        self.assertEqual(safe["records"][0]["identity_key"], "https://ubook.reader.qq.com/?g_f=4000001|0")
        self.assertIn("q=a", safe["records"][0]["evidence"][0]["url"])
        self.assertNotIn("Secret123", safe["records"][0]["evidence"][0]["url"])

    def test_fail_closed_pat_bearer_jwt(self) -> None:
        bearer = "".join(["Bearer ", "abcdefghij0123456789"])
        jwt = "".join(["eyJhbGciOiJIUzI1NiJ9", ".eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".signature12345"])
        for secret in (PAT, bearer, jwt):
            text = f"# 求助\n{secret}"
            self.assertFalse(assert_no_plaintext_secrets(text))
            redacted = redact_string(text)
            self.assertTrue(assert_no_plaintext_secrets(redacted))
            self.assertNotIn(secret[:20], redacted)

    def test_build_report_and_write_report_consistency(self) -> None:
        from validation.models import ValidationRecord, StageResult
        policy = ProbePolicy(mode="probe")
        stages = [StageResult("S0", True, "valid"), StageResult("S1", True, "valid"), StageResult("S2", True, "valid")]
        records = []
        for idx, key in enumerate(("https://ubook.reader.qq.com/?g_f=4000001|0", "https://so.ihuaben.com/search?keyword=我是|0", "https://example.com|0")):
            records.append(ValidationRecord(
                source_id=f"{idx:016x}", identity_key=key, root_key=key.split("|")[0].split("?")[0],
                book_source_name=f"源{idx}", book_source_type=0, rules_hash="sha256:test",
                checked_at="2026-12-27T00:00:00Z", expires_at="2026-12-30T00:00:00Z",
                latency_ms=10, http_status=200, verdict=("auth_required", "rule_mismatch", "valid")[idx],
                error_kind=("HTTP_403", "CSS_TOKEN_MISS", None)[idx], retry_count=0, confidence=0.5,
                prior_tags=[], disposition=("REVIEW", "QUARANTINE", "ENABLE")[idx],
                stage_results=stages, evidence=[],
            ))
        report = build_report([r.to_dict() for r in records], policy, ["input.json"], {"input.json": "abc"}, 0, [f"备注含 {PAT}"])
        self.assertEqual(report["summary"]["verdict_counts"]["auth_required"], 1)
        self.assertEqual(report["summary"]["error_kind_counts"]["CSS_TOKEN_MISS"], 1)
        self.assertEqual([r["identity_key"] for r in report["records"]], [r.identity_key for r in records])
        self.assertTrue(assert_no_plaintext_secrets(json.dumps(report, ensure_ascii=False)))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "report.json"
            write_report(report, out)
            written = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(written["summary"], report["summary"])
            self.assertEqual(len(json.loads((out.parent / "lists" / "review.json").read_text(encoding="utf-8"))), 1)
            self.assertTrue(assert_no_plaintext_secrets((out.parent / "report.md").read_text(encoding="utf-8")))


class KuyueAlignmentTest(unittest.TestCase):
    def test_settings_normalization_u1_constants(self) -> None:
        from validation.models import KuyueSettings, MIN_TIMEOUT_MILLIS, MAX_TIMEOUT_MILLIS, DEFAULT_TIMEOUT_MILLIS, DEFAULT_THREAD_COUNT, MIN_THREAD_COUNT, MAX_THREAD_COUNT
        self.assertEqual((MIN_TIMEOUT_MILLIS, MAX_TIMEOUT_MILLIS, DEFAULT_TIMEOUT_MILLIS), (1000, 300000, 180000))
        self.assertEqual((MIN_THREAD_COUNT, MAX_THREAD_COUNT, DEFAULT_THREAD_COUNT), (1, 64, 8))
        s = KuyueSettings(timeout_ms=600000, thread_count=1000, check_search=False, check_discovery=False).normalized()
        self.assertEqual(s.timeout_ms, 300000)
        self.assertEqual(s.thread_count, 64)
        self.assertTrue(s.check_search)
        self.assertFalse(s.write_source_comment)
        self.assertEqual(s.normalized(max_timeout_ms=8000, max_threads=8).timeout_ms, 8000)

    def test_invalid_group_names_and_diagnostic_only(self) -> None:
        from validation.models import kuyue_invalid_group_names
        groups = ["校验超时", "搜索失效", "搜索链接规则为空", "发现规则为空", "待验证", "搜索目录失效", "搜索正文失效", "js失效"]
        self.assertEqual(kuyue_invalid_group_names(groups), ["校验超时", "搜索失效", "搜索目录失效", "搜索正文失效", "js失效"])
        from validation.templates import decide_disposition
        self.assertEqual(decide_disposition("timeout"), "REVIEW")
        self.assertEqual(decide_disposition("needs_client_test"), "REVIEW")
        self.assertEqual(decide_disposition("valid"), "ENABLE")

    def test_five_column_matrix_and_all_four_pass(self) -> None:
        from validation.models import StageCell, StageMatrix, ProbePolicy
        from validation.report import build_report, kuyue_lists, kuyue_summary
        matrix = StageMatrix(
            search=StageCell("passed"), discovery=StageCell("not_applicable"),
            info=StageCell("passed"), toc=StageCell("passed"), content=StageCell("passed"),
            entry_branch="search", all_four_pass=True,
        )
        rec = {
            "source_id": "a" * 16, "identity_key": "https://ubook.reader.qq.com/?g_f=4000001|2",
            "book_source_name": "四端全通", "verdict": "valid", "disposition": "ENABLE",
            "error_kind": None, "prior_tags": [], "evidence": [], "stage_matrix": matrix.to_dict(),
            "kuyue_groups": ["校验超时"], "kuyue_invalid_group_names": ["校验超时"],
        }
        # 分组含「校验超时」也不得改变 disposition（诊断标签）
        self.assertEqual(rec["disposition"], "ENABLE")
        report = build_report([rec], ProbePolicy(mode="kuyue", four_stage=True, kuyue_settings={"timeout_ms": 8000}), ["a.json"], {"a.json": "h"}, 0, [])
        self.assertEqual(report["summary"]["verdict_counts"]["valid"], 1)
        self.assertEqual(report["summary"]["all_four_pass_count"], 1)
        self.assertEqual(report["summary"]["kuyue_group_counts"]["校验超时"], 1)
        self.assertEqual(report["summary"]["stage_status_counts"]["search"]["passed"], 1)
        self.assertEqual(report["lists"]["kuyue"]["four_stage_pass"], [rec["identity_key"]])
        self.assertEqual(report["records"][0]["identity_key"], rec["identity_key"])
        self.assertTrue(assert_no_plaintext_secrets(json.dumps(report, ensure_ascii=False)))

    def test_partial_pass_and_type3_not_applicable(self) -> None:
        from validation.models import StageCell, StageMatrix, ProbePolicy
        from validation.report import kuyue_lists
        matrix = StageMatrix(
            search=StageCell("passed"), discovery=StageCell("not_applicable"),
            info=StageCell("passed"), toc=StageCell("not_applicable"), content=StageCell("not_applicable"),
            entry_branch="search", all_four_pass=True,
        )
        rec = {"identity_key": "https://example.com|3", "verdict": "valid", "disposition": "ENABLE", "stage_matrix": matrix.to_dict(), "kuyue_groups": []}
        self.assertIn(rec["identity_key"], kuyue_lists([rec])["four_stage_pass"])
        matrix.content = StageCell("needs_client_test", "JS_RUNTIME_REQUIRED")
        matrix.all_four_pass = False
        rec["stage_matrix"] = matrix.to_dict()
        self.assertIn(rec["identity_key"], kuyue_lists([rec])["partial_pass"])


class CssTokenBoundaryTest(unittest.TestCase):
    def test_class_token_exact_whitespace_boundary(self) -> None:
        from validation.probe import css_token_count, css_tokens_count_typed, check_rule_match
        rule = "class.content"
        for html in (
            "<div class='no-content'>空</div>",
            "<div class=\"content-extra\">空</div>",
            "<div class='my-content'>空</div>",
            "<div class='content2'>空</div>",
        ):
            self.assertEqual(css_tokens_count_typed(html, rule), {}, html)
            self.assertEqual(css_token_count(html, rule), 0, html)
            ok, verdict, matched, kind = check_rule_match(html, "text/html", rule, {"ruleContent.content": "CSS"}, "ruleContent")
            self.assertFalse(ok, html)
            self.assertEqual(verdict, "rule_mismatch")
            self.assertEqual(kind, "CSS_TOKEN_MISS")
        self.assertEqual(css_tokens_count_typed("<div class='content active'>正文</div>", rule), {"class.content": 1})
        self.assertEqual(css_tokens_count_typed("<div class='a content'>正文</div>", rule), {"class.content": 1})

    def test_id_token_exact_boundary(self) -> None:
        from validation.probe import css_token_count, css_tokens_count_typed
        for html in ("<div id='sub-main'>空</div>", "<div id='main-content'>空</div>", "<div id='xmain'>空</div>"):
            self.assertEqual(css_tokens_count_typed(html, "id.main"), {}, html)
            self.assertEqual(css_token_count(html, "id.main"), 0, html)
            self.assertEqual(css_token_count(html, "#main"), 0, html)
        self.assertEqual(css_tokens_count_typed("<div id='main'>正文</div>", "id.main"), {"id.main": 1})
        self.assertEqual(css_token_count("<div id='main'>正文</div>", "#main"), 1)

    def test_kuyue_content_empty_scenario(self) -> None:
        from unittest.mock import patch
        from validation.kuyue import KuyueChainSimulator
        from validation.models import ProbePolicy, kuyue_invalid_group_names
        from validation.probe import ProbeResponse, RequestBudget, RootThrottle
        from validation.templates import analyze_s2

        base = "http://127.0.0.1:18766"
        source = {
            "bookSourceName": "正文空场景", "bookSourceUrl": base, "bookSourceType": 0,
            "enabled": True, "weight": 0, "searchUrl": "/search?q={{key}}",
            "ruleSearch": {"bookList": "class.book-list", "bookUrl": "class.book-item@href", "name": "class.book-item@text"},
            "ruleBookInfo": {"name": "class.book-item@text", "tocUrl": "id.toc-link@href"},
            "ruleToc": {"chapterList": "class.chapter-list li", "chapterName": "class.chapter@text", "chapterUrl": "class.chapter@href"},
            "ruleContent": {"content": "class.content"},
        }
        responses = {
            "/search": "<div class='book-list'><a class='book-item' href='/book/1'>abc123</a></div>",
            "/book/1": "<a id='toc-link' href='/toc/1'>目录</a>",
            "/toc/1": "<ul class='chapter-list'><li><a class='chapter' href='/chapter/1'>第1章</a></li></ul>",
            "/chapter/1": "<div class='no-content'>空</div>",
        }
        policy = ProbePolicy(mode="probe", timeout=8, max_retries=0, four_stage=True, kuyue_settings={"timeout_ms": 8000})

        from urllib.parse import urlsplit

        def fake_request(self, url, src, stage, interval_ms, method="GET", body="", extra_headers=None):
            path = urlsplit(url).path
            page = responses.get(path, "")
            return ProbeResponse(ok=True, status=200, body=page, content_type="text/html", url=url, final_url=url, latency_ms=1, message_digest="HTTP 200")

        sim = KuyueChainSimulator(policy, RequestBudget(100), RootThrottle(1000))
        with patch.object(KuyueChainSimulator, "_request", fake_request):
            outcome = sim.run_online(source, analyze_s2(source))
        self.assertEqual(outcome.matrix.search.status, "passed")
        self.assertEqual(outcome.matrix.toc.status, "passed")
        self.assertEqual(outcome.matrix.content.status, "failed", "no-content 不得误判为 class.content 命中")
        self.assertEqual(outcome.matrix.content.error_kind, "CONTENT_EMPTY")
        self.assertFalse(outcome.matrix.all_four_pass)
        self.assertIn("搜索正文失效", outcome.kuyue_groups)
        self.assertIn("搜索正文失效", kuyue_invalid_group_names(outcome.kuyue_groups))


if __name__ == "__main__":
    unittest.main(verbosity=2)
