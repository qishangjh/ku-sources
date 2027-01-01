"""TASK-2026-12-28-02：searchUrl/exploreUrl 模板解析修复与全量语料静态扫描回归。"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

from validation.kuyue import parse_explore_urls
from validation.models import ProbePolicy
from validation.probe import RequestBudget, RootThrottle, http_get
from validation.templates import (
    analyze_s2,
    expand_page_brackets,
    parse_loose_options,
    parse_search_url,
    split_trailing_options,
)

ROOT = Path(__file__).resolve().parent.parent
CORPUS = ROOT / "sources" / "full-670-normalized.json"
DIRTY_RE = re.compile(r"[<>\n\r]|\{\{|\}\}|,\{")


def load_corpus() -> list[dict]:
    return json.loads(CORPUS.read_text(encoding="utf-8"))


def by_name(items: list[dict], name: str) -> dict:
    for item in items:
        if item.get("bookSourceName") == name:
            return item
    raise KeyError(name)


class SearchUrlParsingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.corpus = load_corpus()

    def test_post_options_with_key(self) -> None:
        """三八小说2：多行 POST 选项含 {{key}}，URL 不得包含选项块。"""
        src = by_name(self.corpus, "三八小说2")
        t = parse_search_url(src["searchUrl"], src["bookSourceUrl"])
        self.assertEqual(t["blocking_reason"], "")
        self.assertEqual(t["url"], "https://www.38xs.com/search.html")
        self.assertEqual(t["method"], "POST")
        self.assertEqual(t["body"], "searchtype=all&searchkey=abc123")
        self.assertEqual(t["headers"], {})

    def test_nested_headers_and_page_option(self) -> None:
        """嵌套 headers 仅保留白名单头并脱敏；选项块中的 {{page}} 被替换。"""
        raw = '/search?q={{key}},{\n  "method": "post",\n  "body": "kw={{key}}&p={{page-1}}",\n  "headers": {"User-Agent": "Test/1.0", "Cookie": "secret=1"}\n}'
        t = parse_search_url(raw, "https://example.com/")
        self.assertEqual(t["blocking_reason"], "")
        self.assertEqual(t["url"], "https://example.com/search?q=abc123")
        self.assertEqual(t["method"], "POST")
        self.assertEqual(t["body"], "kw=abc123&p=0")
        self.assertEqual(t["headers"], {"User-Agent": "Test/1.0"})

    def test_loose_single_quote_options(self) -> None:
        """单引号 JS 对象字面量：受限安全解析或明确 blocking_reason，不用 eval。"""
        parsed = parse_loose_options("{'method': 'POST', 'body': 'keyword={{key}}'}")
        self.assertEqual(parsed, {"method": "POST", "body": "keyword={{key}}"})
        t = parse_search_url("/search?k={{key}},{'method': 'POST', 'body': 'keyword={{key}}'}", "https://example.com/")
        self.assertEqual(t["blocking_reason"], "")
        self.assertEqual(t["method"], "POST")
        self.assertEqual(t["body"], "keyword=abc123")
        # 含代码/嵌套对象时必须安全拒绝且剥离选项块
        bad = parse_search_url("/search?k={{key}},{script: alert(1)}", "https://example.com/")
        self.assertTrue(bad["blocking_reason"])
        self.assertNotIn(",{", bad["url"])

    def test_truncated_or_invalid_options_stripped(self) -> None:
        raw = '/search?k={{key}},{\n  "method": "POST",\n  "body": "k={{key}'
        head, options, balanced = split_trailing_options(raw)
        self.assertEqual(head, "/search?k={{key}}")
        self.assertFalse(balanced)
        t = parse_search_url(raw, "https://example.com/")
        self.assertTrue(t["blocking_reason"])
        self.assertNotIn(",{", t["url"])
        self.assertFalse(DIRTY_RE.search(t["url"]))

    def test_page_brackets_and_encode_key(self) -> None:
        self.assertEqual(expand_page_brackets("/list/<,{{page}}.html>", 1), "/list/")
        self.assertEqual(expand_page_brackets("/list/<a,b,c>/{{page}}", 3), "/list/c/{{page}}")
        self.assertEqual(expand_page_brackets("/list/<a,b,c>/{{page}}", 99), "/list/c/{{page}}")
        src = by_name(self.corpus, "笔趣阁124")
        t = parse_search_url(src["searchUrl"], src["bookSourceUrl"])
        self.assertEqual(t["blocking_reason"], "")
        self.assertEqual(t["url"], "https://www.biquge.xin/search/result.html?searchtype=novelname&searchkey=abc123")
        custom = by_name(self.corpus, "自制书源【永久有效】")
        c = parse_search_url(custom["searchUrl"], custom["bookSourceUrl"])
        self.assertEqual(c["url"], "https://api.rouwenapp.com/reader/book/search?app_key=4037465544&page=1&keyword=abc123&bookSource=po18to")

    def test_script_search_url_still_rejected(self) -> None:
        src = by_name(self.corpus, "Lofter")
        t = parse_search_url(src["searchUrl"], src["bookSourceUrl"])
        self.assertIn("脚本", t["blocking_reason"])
        self.assertEqual(t["url"], "")


class ExploreUrlParsingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.corpus = load_corpus()

    def test_json_array_with_page_brackets(self) -> None:
        src = by_name(self.corpus, "三八小说2")
        urls, err = parse_explore_urls(src["exploreUrl"], src["bookSourceUrl"])
        self.assertEqual(err, "")
        self.assertTrue(urls)
        self.assertEqual(urls[0], "https://www.38xs.com/XuanHuan/")
        self.assertFalse(any(DIRTY_RE.search(u) for u in urls))

    def test_title_double_colon_multiline(self) -> None:
        src = by_name(self.corpus, "创世中文")
        urls, err = parse_explore_urls(src["exploreUrl"], src["bookSourceUrl"])
        self.assertEqual(err, "")
        self.assertEqual(len(urls), 15)
        self.assertEqual(urls[0], "http://chuangshi.qq.com/bk/xz1gx3/p/1.html")
        self.assertFalse(any(DIRTY_RE.search(u) for u in urls))

    def test_plain_url_dash_and_scripts(self) -> None:
        self.assertEqual(parse_explore_urls("  ", "https://example.com/"), ([], "DISCOVERY_RULE_EMPTY"))
        self.assertEqual(parse_explore_urls("-", "https://example.com/"), ([], "DISCOVERY_RULE_EMPTY"))
        self.assertEqual(parse_explore_urls("/rank.html", "https://example.com/"), (["https://example.com/rank.html"], ""))
        self.assertEqual(parse_explore_urls("@js:java.ajax('x')", "https://example.com/"), ([], "JS_UNOBSERVABLE"))
        self.assertEqual(parse_explore_urls('[{"url":"{{java.xxx}}"},{"url":"/ok"}]', "https://example.com/"), ([], "JS_UNOBSERVABLE"))
        # 截断 JSON 数组：回退提取 url 字段
        urls, err = parse_explore_urls('[{"title":"a","url":"/a.html"},{"title":"b","url":"/b.html"', "https://example.com/")
        self.assertEqual(err, "")
        self.assertEqual(urls, ["https://example.com/a.html", "https://example.com/b.html"])

    def test_trailing_options_in_explore_url_stripped(self) -> None:
        src = by_name(self.corpus, "盒子游戏")
        urls, err = parse_explore_urls(src["exploreUrl"], src["bookSourceUrl"])
        self.assertEqual(err, "")
        self.assertIn("https://h.4399.com/wap/offlinegame.htm", urls)
        self.assertFalse(any(DIRTY_RE.search(u) for u in urls))


class HttpGetInvalidUrlTest(unittest.TestCase):
    def test_invalid_url_returns_structured_error_without_network(self) -> None:
        policy = ProbePolicy(mode="probe", timeout=1, max_retries=0)
        budget = RequestBudget(10)
        throttle = RootThrottle(0)
        for bad in ("http://example.com/<,{{page}}.html>", "http://example.com/a\nb", "javascript:alert(1)", "/relative?q={{key}}"):
            with self.subTest(bad=bad):
                resp = http_get(bad, policy, budget, throttle, interval_ms=0)
                self.assertFalse(resp.ok)
                self.assertEqual(resp.error_kind, "INVALID_URL")
                self.assertEqual(resp.verdict, "unknown")
        self.assertEqual(budget.used, 0, "预检拦截不得消耗请求预算")


class FullCorpusStaticScanTest(unittest.TestCase):
    def test_656_sources_analyze_and_explore_without_dirty_urls(self) -> None:
        items = load_corpus()
        self.assertEqual(len(items), 656)
        blocked = 0
        explore_count = 0
        for src in items:
            with self.subTest(name=src.get("bookSourceName")):
                analysis = analyze_s2(src)
                template = analysis["template"]
                if template["blocking_reason"]:
                    blocked += 1
                if template["url"]:
                    self.assertIsNone(DIRTY_RE.search(template["url"]), template["url"])
                urls, _ = parse_explore_urls(str(src.get("exploreUrl") or ""), str(src.get("bookSourceUrl") or ""))
                explore_count += len(urls)
                for url in urls:
                    self.assertIsNone(DIRTY_RE.search(url), url)
        self.assertGreater(explore_count, 200)
        self.assertLess(blocked, len(items))


class JsonPathAlternativesTest(unittest.TestCase):
    def test_resolve_json_path_supports_or_alternatives(self) -> None:
        from validation.probe import resolve_json_path

        expr = "$.data.result||$.data.data"
        rank = resolve_json_path({"data": {"result": [{"book_name": "榜单书"}]}}, expr)
        self.assertEqual(rank[0]["book_name"], "榜单书")
        category = resolve_json_path({"data": {"data": [{"book_name": "分类书"}]}}, expr)
        self.assertEqual(category[0]["book_name"], "分类书")
        empty_first = resolve_json_path({"data": {"result": [], "data": [{"book_name": "回退书"}]}}, expr)
        self.assertEqual(empty_first[0]["book_name"], "回退书")
        self.assertIsNone(resolve_json_path({"data": {}}, expr))


if __name__ == "__main__":
    unittest.main(verbosity=2)
