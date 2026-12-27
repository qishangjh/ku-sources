#!/usr/bin/env python3
"""Validate Legado/KUreader book-source JSON files using only the Python standard library.

The check mirrors the deserialization contract of ``BookSource.kt`` in CalibreMD3:
numeric fields such as ``weight`` / ``lastUpdateTime`` / ``respondTime`` /
``customOrder`` must be JSON numbers (not arrays or strings), boolean flags must
be JSON booleans, and the four rule objects must carry the required selectors.

Usage::

    python3 scripts/validate_json.py --input sources/latest-all-usable.json
    python3 scripts/validate_json.py --input sources/*.json --expected-type 2
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path
from typing import Any

NUMERIC_FIELDS = ("weight", "lastUpdateTime", "respondTime", "customOrder")
REQUIRED_NUMERIC_FIELDS = ("weight",)
BOOLEAN_FIELDS = (
    "enabled",
    "enabledExplore",
    "enabledCookieJar",
    "eventListener",
    "customButton",
)
RULE_OBJECTS = ("ruleSearch", "ruleBookInfo", "ruleToc", "ruleContent", "ruleExplore")
REQUIRED_RULE_KEYS = {
    "ruleSearch": ("bookList",),
    "ruleToc": ("chapterList",),
    "ruleContent": ("content",),
}
ADVISORY_RULE_KEYS = {"ruleBookInfo": ("name",)}


def is_number(value: Any) -> bool:
    """Return True for int/float but explicitly exclude bool."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def root_key(url: str) -> str:
    """Normalize a bookSourceUrl for duplicate detection."""
    return url.split("#")[0].rstrip("/").lower()


def validate_source(
    source: Any,
    index: int,
    expected_type: int,
    strict: bool,
) -> tuple[list[str], list[str]]:
    """Validate one BookSource object, returning (errors, warnings)."""
    errors: list[str] = []
    warnings: list[str] = []
    label = f"[{index}]"

    if not isinstance(source, dict):
        return [f"{label} 顶层元素不是 JSON 对象"], []

    name = source.get("bookSourceName")
    url = source.get("bookSourceUrl")
    label = f"[{index}] {name or '<未命名>'}"

    if not isinstance(name, str) or not name.strip():
        errors.append(f"{label} bookSourceName 缺失或不是非空字符串")
    if not isinstance(url, str) or not url.strip():
        errors.append(f"{label} bookSourceUrl 缺失或不是非空字符串")
    elif not url.startswith(("http://", "https://")):
        errors.append(f"{label} bookSourceUrl 必须以 http:// 或 https:// 开头: {url}")

    source_type = source.get("bookSourceType")
    if not isinstance(source_type, int) or isinstance(source_type, bool):
        errors.append(f"{label} bookSourceType 必须是整数，实际 {type(source_type).__name__}")
    elif expected_type is not None and expected_type >= 0 and source_type != expected_type:
        errors.append(f"{label} bookSourceType={source_type}，期望 {expected_type}")

    for field in NUMERIC_FIELDS:
        value = source.get(field)
        if value is None:
            if field in REQUIRED_NUMERIC_FIELDS:
                errors.append(f"{label} 缺少必需数值字段 {field}")
            continue
        if not is_number(value):
            errors.append(
                f"{label} {field} 必须是数值（Int/Long），实际为 "
                f"{type(value).__name__}: {str(value)[:40]} -> Gson 会抛出类型不匹配错误"
            )

    for field in BOOLEAN_FIELDS:
        value = source.get(field)
        if value is not None and not isinstance(value, bool):
            errors.append(f"{label} {field} 必须是布尔值，实际 {type(value).__name__}")

    for rule_name in RULE_OBJECTS:
        value = source.get(rule_name)
        if value is None:
            continue
        if not isinstance(value, dict):
            errors.append(f"{label} {rule_name} 必须是 JSON 对象，实际 {type(value).__name__}")
            continue
        for key in REQUIRED_RULE_KEYS.get(rule_name, ()) + ADVISORY_RULE_KEYS.get(rule_name, ()):
            sub = value.get(key)
            if sub is not None and not isinstance(sub, str):
                errors.append(f"{label} {rule_name}.{key} 必须是字符串")

    for rule_name, keys in REQUIRED_RULE_KEYS.items():
        rule = source.get(rule_name)
        if not isinstance(rule, dict):
            errors.append(f"{label} 缺少规则对象 {rule_name}")
            continue
        for key in keys:
            value = rule.get(key)
            if not isinstance(value, str) or not value.strip():
                errors.append(f"{label} 缺少必需规则字段 {rule_name}.{key}")

    for rule_name, keys in ADVISORY_RULE_KEYS.items():
        rule = source.get(rule_name)
        if not isinstance(rule, dict):
            errors.append(f"{label} 缺少规则对象 {rule_name}")
            continue
        for key in keys:
            value = rule.get(key)
            if not isinstance(value, str) or not value.strip():
                message = f"{label} 建议补全 {rule_name}.{key}（详情页名称规则）"
                warnings.append(message)
                if strict:
                    errors.append(message)

    return errors, warnings


def validate_file(
    path: Path,
    expected_type: int,
    strict: bool,
    allow_root_collisions: bool = False,
) -> tuple[list[str], list[str], dict[str, Any]]:
    """Load and validate one JSON file; return (errors, warnings, stats)."""
    errors: list[str] = []
    warnings: list[str] = []
    try:
        raw = path.read_text(encoding="utf-8-sig")
        document = json.loads(raw)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        return [f"JSON 语法/读取失败: {exc}"], [], {}

    if isinstance(document, dict):
        sources = [document]
    elif isinstance(document, list):
        sources = document
    else:
        return [f"顶层必须是 JSON 数组或单个书源对象，实际 {type(document).__name__}"], [], {}

    all_errors: list[str] = []
    all_warnings: list[str] = []
    seen: dict[str, int] = {}
    duplicates: list[str] = []
    type_counts: Counter[Any] = Counter()

    for index, source in enumerate(sources, 1):
        errs, warns = validate_source(source, index, expected_type, strict)
        all_errors.extend(errs)
        all_warnings.extend(warns)
        if isinstance(source, dict):
            type_counts[source.get("bookSourceType")] += 1
            url = source.get("bookSourceUrl")
            if isinstance(url, str) and url.strip():
                key = (f"{url.strip().lower()}|{source.get('bookSourceType')}"
                       if allow_root_collisions else root_key(url))
                if key in seen:
                    duplicates.append(f"[{index}] 与 [{seen[key]}] 重复: {key}")
                else:
                    seen[key] = index

    all_errors.extend(duplicates)
    stats = {
        "count": len(sources),
        "unique": len(seen),
        "duplicates": len(duplicates),
        "bookSourceType": dict(type_counts),
        "errors": len(all_errors),
        "warnings": len(all_warnings),
    }
    return all_errors, all_warnings, stats


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    parser = argparse.ArgumentParser(
        description="校验 Legado/KUreader 漫画书源 JSON 的语法、字段类型与规则完整性。"
    )
    parser.add_argument(
        "--input",
        nargs="+",
        required=True,
        help="一个或多个书源 JSON 文件路径（支持相对路径与通配符展开）",
    )
    parser.add_argument(
        "--expected-type",
        type=int,
        default=2,
        help="期望的 bookSourceType，默认 2（图片/漫画）；传 -1 跳过类型一致性校验",
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="严格模式：把 ruleBookInfo.name 缺失也视为错误",
    )
    parser.add_argument(
        "--allow-root-collisions",
        action="store_true",
        help="按 identity_key(url|type) 去重，保留 #/## 后缀的同根键碰撞（与本项目主口径一致）",
    )
    args = parser.parse_args(argv)

    failed_files = 0
    total_sources = 0
    for file_arg in args.input:
        path = Path(file_arg)
        errors, warnings, stats = validate_file(path, args.expected_type, args.strict, args.allow_root_collisions)
        total_sources += stats.get("count", 0)
        status = "PASS" if not errors else "FAIL"
        print(f"[{status}] {path}")
        if stats:
            print(
                f"       书源数={stats['count']}  去重后={stats['unique']}  "
                f"重复={stats['duplicates']}  bookSourceType={stats['bookSourceType']}"
            )
        if warnings:
            print(f"       警告 {len(warnings)} 条:")
            for warn in warnings[:10]:
                print(f"         - {warn}")
            if len(warnings) > 10:
                print(f"         ... 其余 {len(warnings) - 10} 条省略")
        if errors:
            failed_files += 1
            print(f"       错误 {len(errors)} 条:")
            for err in errors[:20]:
                print(f"         - {err}")
            if len(errors) > 20:
                print(f"         ... 其余 {len(errors) - 20} 条省略")

    print(f"\n汇总: {len(args.input)} 个文件，{'全部通过' if failed_files == 0 else str(failed_files) + ' 个失败'}，共 {total_sources} 个书源")
    return 1 if failed_files else 0


if __name__ == "__main__":
    sys.exit(main())
