#!/usr/bin/env python3
"""Probe book-source JSON files for reachability and rule-feature hits.

Combines the root-domain / searchUrl checks from ``probe_sources.py`` and
``probe_all_type2.py`` with the full-rule verification from ``verify_rules.py``:

* resolve ``searchUrl`` templates (``{{key}}``, ``{{page}}``, ``{{page-1}}``,
  trailing ``,{...}`` JSON option block with ``method``/``body``/``headers``);
* request the root domain and the resolved search endpoint concurrently;
* check ``ruleSearch.bookList`` CSS tokens against the search response body, or
  mark JS/JSON rules as requiring in-app verification;
* check completeness of ``ruleBookInfo.name`` / ``ruleToc.chapterList`` /
  ``ruleContent.content`` and emit a per-source verdict.

Usage::

    python3 scripts/probe_sources.py --input sources/latest-curated.json --workers 6
    python3 scripts/probe_sources.py --input sources/latest-all-usable.json --workers 16 --out /tmp/probe.json
"""

from __future__ import annotations

import argparse
import collections
import concurrent.futures
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path
from typing import Any

import requests

UA = (
    "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
)
DEFAULT_HEADERS = {"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"}
NUMERIC_FIELDS = ("weight", "lastUpdateTime", "respondTime", "customOrder")
CSS_TOKEN_PATTERN = re.compile(r"(?:class|id)\.([A-Za-z0-9_-]+)|([.#][A-Za-z0-9_-]+)")


def normalize_source(source: dict[str, Any]) -> dict[str, Any]:
    """Coerce numeric BookSource fields to int, mirroring the shipped sources."""
    clean = dict(source)
    for key in NUMERIC_FIELDS:
        value = clean.get(key)
        if isinstance(value, list):
            value = value[0] if value else 0
        if value is None:
            value = 0
        try:
            clean[key] = int(float(value))
        except (TypeError, ValueError):
            clean[key] = 0
    clean["bookSourceType"] = 2
    return clean


def clean_url(expr: str | None, base: str) -> tuple[str | None, str, Any, dict[str, str]]:
    """Extract a directly requestable URL, HTTP method, body and headers from searchUrl."""
    text = (expr or "").strip()
    method = "GET"
    body: Any = None
    headers: dict[str, str] = {}

    option_match = re.match(r"^(.*?)\s*,\s*(\{.*\})\s*$", text, re.S)
    if option_match:
        text = option_match.group(1).strip()
        try:
            options = json.loads(option_match.group(2))
            method = str(options.get("method", "GET")).upper()
            body = options.get("body")
            raw_headers = options.get("headers")
            if isinstance(raw_headers, str):
                raw_headers = json.loads(raw_headers)
            if isinstance(raw_headers, dict):
                headers.update({str(k): str(v) for k, v in raw_headers.items()})
        except (ValueError, AttributeError):
            pass

    def replace_placeholder(match: re.Match[str]) -> str:
        token = match.group(1).strip()
        if token == "key":
            return "abc123"
        if token == "page":
            return "1"
        if token == "page-1":
            return "0"
        if token in ("page+10", "page+1"):
            return "11"
        if token.startswith("24*"):
            return "0"
        numbers = re.findall(r"\d+", token)
        return numbers[0] if numbers else "1"

    text = re.sub(r"\{\{([^}]+)\}\}", replace_placeholder, text)
    if "{{" in text or "<js" in text or "@js:" in text or "防循环" in text or text.startswith("<"):
        return None, method, body, headers
    if text.startswith("/"):
        text = urllib.parse.urljoin(base, text)
    if not text.startswith(("http://", "https://")):
        return None, method, body, headers
    return text, method, body, headers


def fetch(
    url: str,
    method: str = "GET",
    body: Any = None,
    headers: dict[str, str] | None = None,
    timeout: float = 10.0,
) -> dict[str, Any]:
    """Perform one HTTP request and return a compact result dict."""
    started = time.time()
    request_headers = dict(DEFAULT_HEADERS)
    request_headers.update(headers or {})
    try:
        if method == "POST":
            payload = body.encode("utf-8") if isinstance(body, str) else body
            response = requests.post(url, data=payload, headers=request_headers, timeout=timeout, allow_redirects=True)
        else:
            response = requests.get(url, headers=request_headers, timeout=timeout, allow_redirects=True)
        return {
            "ok": True,
            "status": response.status_code,
            "len": len(response.content),
            "dt": round(time.time() - started, 2),
            "final": response.url,
            "ct": response.headers.get("Content-Type", "")[:40],
            # Keep enough of the body for CSS-token hit checks without retaining it in reports
            "head": response.text[:200000].replace("\n", " "),
        }
    except requests.RequestException as exc:
        return {
            "ok": False,
            "err": f"{type(exc).__name__}: {str(exc)[:90]}",
            "dt": round(time.time() - started, 2),
        }


def source_headers(source: dict[str, Any]) -> dict[str, str]:
    """Extract safe per-source headers from the ``header`` JSON string."""
    result: dict[str, str] = {}
    try:
        parsed = json.loads(source.get("header") or "{}")
    except (TypeError, ValueError):
        return result
    if not isinstance(parsed, dict):
        return result
    allowed = {"user-agent", "referer", "cookie", "accept", "accept-language"}
    for key, value in parsed.items():
        if isinstance(value, str) and str(key).lower() in allowed:
            result[str(key)] = value
    return result


def probe_source(source: dict[str, Any], timeout: float, min_search_len: int) -> dict[str, Any]:
    """Probe one source and compute its connectivity + rule-hit verdict."""
    clean = normalize_source(source)
    name = str(clean.get("bookSourceName") or "<未命名>")
    raw_url = str(clean.get("bookSourceUrl") or "")
    base = raw_url.split("#")[0].rstrip("/")
    result: dict[str, Any] = {
        "name": name,
        "url": base,
        "origin": clean.get("_origin", ""),
        "comment": str(clean.get("bookSourceComment") or "").strip().split("\n")[0][:70],
    }
    if not base.startswith(("http://", "https://")):
        result.update({"root": {"ok": False, "err": "缺少合法 bookSourceUrl"}, "verdict": "不可达"})
        return result

    root = fetch(base + "/", timeout=timeout)
    result["root"] = {k: v for k, v in root.items() if k != "head"}
    su, method, body, option_headers = clean_url(clean.get("searchUrl"), base)
    result["search_url"] = su
    if su:
        headers = source_headers(clean)
        headers.update(option_headers)
        search = fetch(su, method, body, headers, timeout=timeout)
    else:
        search = {"ok": False, "err": "规则含 JS/占位符，需客户端执行"}

    ok_root = root["ok"] and 200 <= root["status"] < 400
    ok_search = search["ok"] and 200 <= search["status"] < 400 and search["len"] > min_search_len
    result["search"] = {k: v for k, v in search.items() if k != "head"}

    rule_search = clean.get("ruleSearch") or {}
    rule_book = clean.get("ruleBookInfo") or {}
    rule_toc = clean.get("ruleToc") or {}
    rule_content = clean.get("ruleContent") or {}
    book_list = str(rule_search.get("bookList") or "")
    body_text = search.get("head", "") if search.get("ok") else ""
    is_js_or_json = (
        "@js:" in book_list
        or "<js>" in book_list
        or "@Json:" in book_list
        or book_list.strip().startswith(("$.", "$["))
        or body_text.lstrip()[:1] in "{["
    )
    rule_hit: dict[str, int] | None = None
    hit = 0
    if is_js_or_json:
        mode = "JS/JSON规则"
        hit = 1 if body_text else 0
    else:
        tokens = CSS_TOKEN_PATTERN.findall(book_list)
        keys = list(dict.fromkeys((a or b).lstrip(".#") for a, b in tokens))[:5]
        rule_hit = {key: body_text.count(key) for key in keys}
        hit = sum(1 for count in rule_hit.values() if count > 0)
        mode = f"CSS规则 {list(rule_hit)[:3]}"

    complete = bool(
        str(rule_book.get("name") or "").strip()
        and str(rule_toc.get("chapterList") or "").strip()
        and str(rule_content.get("content") or "").strip()
    )
    result["rule_hit"] = rule_hit
    result["rule_hit_count"] = hit
    result["rule_mode"] = mode
    result["rules_complete"] = complete

    # JS/JSON 规则无法在脚本层按 CSS 特征验证，须排除在「可用」之外
    if ok_root and ok_search and hit > 0 and not is_js_or_json and complete:
        verdict = "可用"
    elif ok_root and ok_search and is_js_or_json and complete:
        verdict = "规则待实测"
    elif ok_root:
        verdict = "站点可达/规则存疑"
    else:
        verdict = "不可达"
    result["verdict"] = verdict
    return result


def load_sources(path: Path, limit: int | None) -> list[dict[str, Any]]:
    """Load a JSON array or single BookSource object from disk."""
    document = json.loads(path.read_text(encoding="utf-8-sig"))
    if isinstance(document, dict):
        sources = [document]
    elif isinstance(document, list):
        sources = [s for s in document if isinstance(s, dict)]
    else:
        raise ValueError(f"{path}: 顶层必须是 JSON 数组或单个对象")
    return sources[:limit] if limit else sources


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description="探测书源连通性与规则特征命中，输出表格与判定。")
    parser.add_argument("--input", required=True, help="书源 JSON 文件路径")
    parser.add_argument("--workers", type=int, default=16, help="并发线程数，默认 16")
    parser.add_argument("--timeout", type=float, default=10.0, help="单次请求超时秒数，默认 10")
    parser.add_argument("--min-search-len", type=int, default=150, help="搜索响应最小字节数，默认 150")
    parser.add_argument("--limit", type=int, default=None, help="最多探测前 N 个书源")
    parser.add_argument("--out", default=None, help="可选：输出探测结果 JSON 路径")
    parser.add_argument("--include-source", action="store_true", help="在 JSON 输出中附带完整原始书源对象")
    args = parser.parse_args(argv)

    sources = load_sources(Path(args.input), args.limit)
    print(f"待探测书源: {len(sources)} 个 (workers={args.workers})")
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as executor:
        results = list(
            executor.map(
                lambda s: probe_source(s, args.timeout, args.min_search_len),
                sources,
            )
        )

    for index, item in enumerate(results, 1):
        root = item["root"]
        search = item["search"]
        root_text = f"{root['status']}/{root.get('len', '-')}" if root.get("ok") else root.get("err", "-")[:34]
        search_text = f"{search['status']}/{search.get('len', '-')}" if search.get("ok") else search.get("err", "-")[:34]
        print(
            f"{index:2d}. {item['name'][:24]:<24} | {item['verdict']:<12} | "
            f"root={root_text:<34} | search={search_text:<34} | {item['rule_mode'][:38]}"
        )

    counts = collections.Counter(item["verdict"] for item in results)
    print("\n判定汇总: " + ", ".join(f"{k}={v}" for k, v in counts.items()))

    if args.out:
        if not args.include_source:
            export = results
        else:
            export = [dict(item, source=sources[i]) for i, item in enumerate(results)]
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(export, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"已写出探测结果: {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
