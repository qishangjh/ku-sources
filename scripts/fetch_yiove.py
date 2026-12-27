#!/usr/bin/env python3
"""Fetch live Legado comic book sources from the Yiove book-source library.

Pipeline (equivalent to the ad-hoc fetch_all_yiove.py / retry_yiove.py /
fetch_yiove.py scripts used during the 2026-12-27 investigation):

1. Query ``https://shuyuan-api.yiove.com/shuyuan/search`` page by page to
   collect source metadata (``id``, ``name``, ``create_time``, ``view_total``).
2. Fetch each source payload from ``/import/book-source/{id}`` with retries.
3. Keep ``bookSourceType == 2`` (image/comic), normalize field types to match
   ``BookSource.kt``, remove private/underscore metadata keys, deduplicate by
   normalized root domain, and write a ready-to-import JSON array.

Usage::

    python3 scripts/fetch_yiove.py --keyword 漫画 --pages 10 --out /tmp/raw.json
    python3 scripts/fetch_yiove.py --keyword 漫画 --pages 3 --exclude-adult --since 2026-01-01
"""

from __future__ import annotations

import argparse
import collections
import concurrent.futures
import datetime
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

import requests

SEARCH_API = "https://shuyuan-api.yiove.com/shuyuan/search"
IMPORT_API = "https://shuyuan-api.yiove.com/import/book-source/{source_id}"
DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9",
}
# Conservative adult/NSFW keyword filter for the optional --exclude-adult mode.
ADULT_PATTERN = re.compile(
    r"🔞|18禁|18\+|成人|绅士|禁漫|腐|耽|肉|色|福利|写真|直播|视频|套图|"
    r"hentai|Jable|夜明|污|瑟|哔咔|baka|G站|G社|pica|pixiv|热辣|久久|友漫画",
    re.IGNORECASE,
)
NUMERIC_FIELDS = ("weight", "lastUpdateTime", "respondTime", "customOrder")
BOOL_FIELDS = ("enabled", "enabledExplore", "enabledCookieJar", "eventListener", "customButton")
RULE_FIELDS = ("ruleSearch", "ruleExplore", "ruleBookInfo", "ruleToc", "ruleContent")


def request_json(url: str, timeout: float, retries: int, session: requests.Session) -> Any:
    """GET a JSON endpoint with bounded retries and short backoff."""
    last_error: Exception | None = None
    for attempt in range(max(1, retries + 1)):
        try:
            response = session.get(url, timeout=timeout)
            if response.status_code != 200:
                last_error = RuntimeError(f"HTTP {response.status_code}")
            else:
                return response.json()
        except (requests.RequestException, ValueError) as exc:
            last_error = exc
        if attempt < retries:
            time.sleep(0.6 * (attempt + 1))
    raise RuntimeError(f"请求失败({url}): {last_error}")


def fetch_metadata(
    keyword: str,
    pages: int,
    page_size: int,
    timeout: float,
    retries: int,
    session: requests.Session,
) -> list[dict[str, Any]]:
    """Collect metadata entries from the Yiove search API."""
    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for page in range(1, pages + 1):
        url = (
            f"{SEARCH_API}?search_key={requests.utils.quote(keyword)}"
            f"&search_type=book-sources&page={page}&page_size={page_size}"
        )
        try:
            payload = request_json(url, timeout, retries, session)
        except RuntimeError as exc:
            print(f"[warn] 元数据第 {page} 页拉取失败: {exc}", file=sys.stderr)
            continue
        batch = payload.get("items") if isinstance(payload, dict) else payload
        if not isinstance(batch, list) or not batch:
            break
        for entry in batch:
            if not isinstance(entry, dict):
                continue
            if entry.get("is_valid") is False:
                continue
            source_id = str(entry.get("id") or "")
            if not source_id or source_id in seen_ids:
                continue
            seen_ids.add(source_id)
            items.append(entry)
        total_pages = payload.get("pages") if isinstance(payload, dict) else None
        if isinstance(total_pages, int) and page >= total_pages:
            break
        print(f"元数据 page={page}: 累计 {len(items)} 条", file=sys.stderr)
    return items


def normalize_source(source: dict[str, Any], expected_type: int) -> dict[str, Any]:
    """Coerce BookSource fields to KUreader-compatible types and strip private keys."""
    clean: dict[str, Any] = {}
    for key, value in source.items():
        if key.startswith("_"):
            continue
        clean[key] = value
    clean["bookSourceType"] = int(expected_type)
    for field in NUMERIC_FIELDS:
        value = clean.get(field)
        if isinstance(value, list):
            value = value[0] if value else 0
        if value is None:
            value = 0
        if isinstance(value, bool):
            value = int(value)
        if isinstance(value, str):
            try:
                value = int(float(value.strip()))
            except ValueError:
                value = 0
        if isinstance(value, (int, float)):
            clean[field] = int(value)
        else:
            clean[field] = 0
    for field in BOOL_FIELDS:
        if field in clean and not isinstance(clean[field], bool):
            clean[field] = bool(clean[field])
    # BookSource.kt declares every rule object as nullable *Rule, so an empty
    # JSON array (common in legacy exports) must become {} to avoid Gson errors.
    for field in RULE_FIELDS:
        if field in clean and not isinstance(clean[field], dict):
            clean[field] = {}
    return clean


def download_source(
    meta: dict[str, Any],
    expected_type: int,
    timeout: float,
    retries: int,
    session: requests.Session,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Fetch one source payload and return (meta, normalized matching sources)."""
    source_id = meta["id"]
    try:
        payload = request_json(IMPORT_API.format(source_id=source_id), timeout, retries, session)
    except RuntimeError:
        return meta, []
    entries = payload if isinstance(payload, list) else ([payload] if isinstance(payload, dict) else [])
    matched: list[dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        raw_type = entry.get("bookSourceType")
        if isinstance(raw_type, list):
            raw_type = raw_type[0] if raw_type else 0
        try:
            type_int = int(raw_type)
        except (TypeError, ValueError):
            continue
        if type_int != expected_type:
            continue
        normalized = normalize_source(entry, expected_type)
        normalized["_date"] = datetime.datetime.fromtimestamp(
            float(meta.get("create_time") or 0)
        ).strftime("%Y-%m-%d")
        normalized["_views"] = int(meta.get("view_total") or 0)
        matched.append(normalized)
    return meta, matched


def deduplicate(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate by normalized root domain, preferring newer/more-viewed sources."""
    best: dict[str, dict[str, Any]] = {}
    for source in sources:
        url = str(source.get("bookSourceUrl") or "")
        key = url.split("#")[0].rstrip("/").lower()
        if not key.startswith(("http://", "https://")):
            continue
        previous = best.get(key)
        rank = (source.get("_date", ""), source.get("_views", 0))
        if previous is None or rank > (previous.get("_date", ""), previous.get("_views", 0)):
            best[key] = source
    ordered = sorted(best.values(), key=lambda s: (s.get("_date", ""), s.get("_views", 0)), reverse=True)
    return ordered


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description="从 Yiove 实时书源库拉取并规范化漫画书源 JSON。")
    parser.add_argument("--keyword", default="漫画", help="搜索关键字，默认「漫画」")
    parser.add_argument("--pages", type=int, default=10, help="拉取元数据页数，默认 10")
    parser.add_argument("--page-size", type=int, default=100, help="每页元数据条数，默认 100")
    parser.add_argument("--type", type=int, default=2, help="目标 bookSourceType，默认 2（图片/漫画）")
    parser.add_argument("--workers", type=int, default=8, help="并发下载线程数，默认 8")
    parser.add_argument("--retries", type=int, default=2, help="单个请求失败重试次数，默认 2")
    parser.add_argument("--timeout", type=float, default=15.0, help="单次请求超时秒数，默认 15")
    parser.add_argument("--out", default="/tmp/yiove-sources.json", help="输出 JSON 路径")
    parser.add_argument("--meta-out", default=None, help="可选：同时保存元数据 JSON 路径")
    parser.add_argument("--since", default=None, help="仅保留该日期(YYYY-MM-DD)之后更新的书源")
    parser.add_argument("--exclude-adult", action="store_true", help="按名称/URL 关键词过滤成人向书源")
    parser.add_argument("--with-meta", action="store_true", help="输出中保留 _date/_views 溯源字段")
    args = parser.parse_args(argv)

    session = requests.Session()
    session.headers.update(DEFAULT_HEADERS)
    metadata = fetch_metadata(args.keyword, max(1, args.pages), max(1, args.page_size), args.timeout, args.retries, session)
    print(f"拉取元数据: {len(metadata)} 条", file=sys.stderr)

    if args.exclude_adult:
        metadata = [
            m for m in metadata
            if not ADULT_PATTERN.search(f"{m.get('name') or ''} {m.get('url') or ''} {m.get('description') or ''}")
        ]
        print(f"过滤成人向后候选: {len(metadata)} 条", file=sys.stderr)
    if args.since:
        cutoff = datetime.datetime.strptime(args.since, "%Y-%m-%d").timestamp()
        metadata = [m for m in metadata if float(m.get("create_time") or 0) >= cutoff]
        print(f"按 {args.since} 过滤后候选: {len(metadata)} 条", file=sys.stderr)

    if args.meta_out:
        Path(args.meta_out).write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")

    collected: list[dict[str, Any]] = []
    stats: collections.Counter[Any] = collections.Counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as executor:
        futures = [
            executor.submit(download_source, meta, args.type, args.timeout, args.retries, session)
            for meta in metadata
        ]
        for future in concurrent.futures.as_completed(futures):
            meta, matched = future.result()
            if not matched:
                stats["fetch_fail_or_type_mismatch"] += 1
            for source in matched:
                stats[args.type] += 1
                collected.append(source)

    unique = deduplicate(collected)
    print(f"类型/失败统计: {dict(stats)}", file=sys.stderr)
    print(f"bookSourceType={args.type} 原始={len(collected)} 去重后={len(unique)}", file=sys.stderr)

    output: list[dict[str, Any]] = []
    for source in unique:
        if not args.with_meta:
            source = {k: v for k, v in source.items() if not k.startswith("_")}
        output.append(source)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已写出: {out_path} ({len(output)} 个书源)")

    for source in output[:20]:
        print(
            f"  {source.get('_date', '-'):<10} | ★{source.get('_views', 0):>5} | "
            f"{str(source.get('bookSourceName', ''))[:26]:<26} | {source.get('bookSourceUrl')}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
