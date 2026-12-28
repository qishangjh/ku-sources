"""Python 权威流水线：搜索分支未命中时由发现分支兜底（S4/S5）回归测试。"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from validation import probe  # noqa: E402
from validation.models import ProbePolicy, StageResult  # noqa: E402
from validation.templates import analyze_s2, evaluate_matrix, parse_search_url  # noqa: E402


def make_probe_response(body: str, url: str) -> probe.ProbeResponse:
    return probe.ProbeResponse(
        url=url,
        final_url=url,
        status=200,
        ok=True,
        body=body,
        content_type="text/html; charset=utf-8",
        verdict="valid",
        message_digest="",
        error_kind=None,
        budget_exhausted=False,
    )


DISCOVERY_HTML = """<html><body><div id="hotcontent"><div class="item">
<dl><dt><a href="/1/">杀神</a><span>逆苍天</span></dt><dd>简介</dd></dl>
</div></div></body></html>"""
DETAIL_HTML = """<html><body><div id="list"><dl>
<dd><a href="/1/2.html">第一章</a></dd>
</dl></div></body></html>"""
CONTENT_HTML = """<html><body><div id="content">正文内容测试</div></body></html>"""


class ExploreFallbackTest(unittest.TestCase):
    def setUp(self) -> None:
        self.source = {
            "bookSourceName": "发现兜底测试源",
            "bookSourceUrl": "https://example.com",
            "bookSourceType": 0,
            "searchUrl": "https://example.com/search.html?keyword={{key}}",
            "exploreUrl": "https://example.com/XuanHuan/",
            "ruleSearch": {"bookList": ".result li", "name": "a@text", "bookUrl": "a@href"},
            "ruleExplore": {"bookList": "#hotcontent .item", "name": "dl dt a@text", "bookUrl": "dl dt a@href"},
            "ruleBookInfo": {"name": "#info h1@text"},
            "ruleToc": {"chapterList": "#list dd a", "chapterName": "text", "chapterUrl": "href"},
            "ruleContent": {"content": "#content@html"},
        }
        self.analysis = analyze_s2(self.source)
        self.policy = ProbePolicy(mode="full", max_requests=50, timeout=10, min_host_interval_ms=0)
        self.budget = probe.RequestBudget(max_requests=50)
        self.throttle = probe.RootThrottle(min_interval_ms=0)

    def test_s4_discovery_fallback_and_s5_chain(self) -> None:
        responses = {
            "https://example.com/XuanHuan/": make_probe_response(DISCOVERY_HTML, "https://example.com/XuanHuan/"),
            "https://example.com/1/": make_probe_response(DETAIL_HTML, "https://example.com/1/"),
            "https://example.com/1/2.html": make_probe_response(CONTENT_HTML, "https://example.com/1/2.html"),
        }
        original = probe.http_get

        def fake_get(url, *args, **kwargs):
            return responses.get(url, make_probe_response("not found", url))

        probe.http_get = fake_get
        try:
            s4, explore_resp = probe.run_explore_fallback(self.source, self.analysis, self.policy, self.budget, self.throttle)
            self.assertIsNotNone(s4)
            self.assertTrue(s4.passed)
            self.assertIn("发现分支兜底", s4.skip_reason or "")
            self.assertIsNotNone(explore_resp)

            s5 = probe.run_s5(self.source, self.analysis, explore_resp, self.policy, self.budget, self.throttle, branch="ruleExplore")
            self.assertTrue(s5.passed, f"{s5.verdict} {s5.error_kind} {s5.skip_reason}")

            stages = [
                StageResult("S0", True, "valid"),
                StageResult("S2", True, "valid"),
                StageResult("S3", True, "valid"),
                s4,
                s5,
            ]
            record = evaluate_matrix(self.source, self.analysis, stages, self.policy)
            self.assertEqual(record.verdict, "valid")
            self.assertEqual(record.disposition, "ENABLE")
        finally:
            probe.http_get = original

    def test_fallback_not_applicable_for_script_explore(self) -> None:
        self.source["exploreUrl"] = "@js:java.ajax('x')"
        analysis = analyze_s2(self.source)
        s4, resp = probe.run_explore_fallback(self.source, analysis, self.policy, self.budget, self.throttle)
        self.assertIsNone(s4)
        self.assertIsNone(resp)

    def test_charset_aware_keyword_encoding(self) -> None:
        tpl = parse_search_url(
            'https://www.52shuku123.org/modules/article/search.php,{"body":"searchkey={{key}}","charset":"GBK","method":"POST"}',
            'https://www.52shuku123.org', '我的',
        )
        self.assertEqual(tpl["body"], "searchkey=%CE%D2%B5%C4")
        tpl_get = parse_search_url(
            'http://www.111bz.cc/modules/article/search.php?searchkey={{key}},{"charset":"gbk"}',
            'http://www.111bz.cc', '我的',
        )
        self.assertTrue(tpl_get["url"].endswith("searchkey=%CE%D2%B5%C4"))

    def test_s4_or_branches_evaluated_independently(self) -> None:
        html = '<html><body><table><tr><td>书</td></tr></table></body></html>'
        ok, verdict, matched, error_kind = probe.check_rule_match(
            html, "text/html", "tr!0||.panel-body > div", {}, "ruleSearch"
        )
        self.assertTrue(ok, f"{verdict} {error_kind}")
        self.assertIn("tag.tr", matched)

    def test_s3_alternative_probe_keyword(self) -> None:
        calls: list[str] = []
        original = probe.http_get

        def fake_get(url, *args, **kwargs):
            calls.append(url)
            return make_probe_response("<html><body>ok</body></html>", url)

        probe.http_get = fake_get
        try:
            s3, _ = probe.run_s3(self.source, self.analysis, self.policy, self.budget, self.throttle, keyword="我的")
            self.assertTrue(s3.passed)
            self.assertTrue("%E6%88%91%E7%9A%84" in " ".join(calls))
        finally:
            probe.http_get = original


if __name__ == "__main__":
    unittest.main()
