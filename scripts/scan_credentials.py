#!/usr/bin/env python3
"""统一凭据形态静态扫描器（SEC-01 / TASK-0A）。

默认扫描 sources/ 与 reports/，命中时退出码 1；输出仅含长度与掩码，绝不回显明文。
形态定义见 scripts/credential_patterns.json（v1.0.0），供 §10.4 门禁与 EX-AI 共用。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

DEFAULT_ROOTS = ("sources", "reports")
DEFAULT_PATTERNS = Path(__file__).with_name("credential_patterns.json")
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".pdf", ".zip", ".gz", ".sqlite", ".jar"}


def load_patterns(path: Path) -> dict:
    with path.open(encoding="utf-8") as f:
        spec = json.load(f)
    compiled = []
    for rule in spec["rules"]:
        compiled.append((rule["id"], re.compile(rule["pattern"])))
    return {
        "version": spec.get("version", "1.0.0"),
        "allow_placeholders": spec.get("allow_placeholders", []),
        "compiled": compiled,
    }


def merge_matches(matches: list[tuple[int, int, str]]) -> list[dict]:
    """合并同一行内重叠的命中区间，保留全部关联规则 ID。"""
    if not matches:
        return []
    matches.sort(key=lambda m: (m[0], -m[1]))
    merged: list[dict] = []
    for start, end, rule_id in matches:
        if merged and start <= merged[-1]["end"]:
            item = merged[-1]
            item["end"] = max(item["end"], end)
            if rule_id not in item["rules"]:
                item["rules"].append(rule_id)
        else:
            merged.append({"start": start, "end": end, "rules": [rule_id]})
    for item in merged:
        item["length"] = item["end"] - item["start"]
        item["rules"].sort()
        item["mask"] = "*" * min(item["length"], 12) + f"[len={item['length']}]"
    return merged


def scan_line(line: str, spec: dict) -> list[dict]:
    placeholders = spec["allow_placeholders"]
    hits: list[tuple[int, int, str]] = []
    for rule_id, regex in spec["compiled"]:
        for m in regex.finditer(line):
            text = m.group(0)
            if any(p in text for p in placeholders):
                continue
            hits.append((m.start(), m.end(), rule_id))
    return merge_matches(hits)


def iter_files(roots: list[Path]) -> list[Path]:
    files: list[Path] = []
    for root in roots:
        if root.is_file():
            files.append(root)
        elif root.is_dir():
            for dirpath, dirnames, filenames in os.walk(root):
                dirnames[:] = [d for d in sorted(dirnames) if d != ".git"]
                for name in sorted(filenames):
                    p = Path(dirpath) / name
                    if p.suffix.lower() not in SKIP_SUFFIXES:
                        files.append(p)
    return files


def scan(roots: list[Path], patterns_path: Path) -> dict:
    spec = load_patterns(patterns_path)
    files = iter_files(roots)
    hits = []
    for path in files:
        try:
            with path.open(encoding="utf-8", errors="ignore") as f:
                for lineno, line in enumerate(f, 1):
                    for item in scan_line(line, spec):
                        hits.append({
                            "file": str(path.as_posix()),
                            "line": lineno,
                            "rules": item["rules"],
                            "length": item["length"],
                            "mask": item["mask"],
                        })
        except OSError:
            continue
    return {"version": spec["version"], "scanned_files": len(files), "hits": hits}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="统一凭据形态静态扫描（不回显明文）")
    ap.add_argument("--root", action="append", type=Path, help="扫描根目录，可多次指定（默认 sources 与 reports）")
    ap.add_argument("--patterns", type=Path, default=DEFAULT_PATTERNS, help="凭据形态定义 JSON")
    ap.add_argument("--json", action="store_true", help="以 JSON 输出")
    args = ap.parse_args(argv)

    cwd = Path.cwd()
    roots = [p if p.is_absolute() else cwd / p for p in (args.root or [Path(r) for r in DEFAULT_ROOTS])]
    patterns = args.patterns if args.patterns.is_absolute() else cwd / args.patterns
    result = scan(roots, patterns)

    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"[SEC-SCAN] v{result['version']} scanned_files={result['scanned_files']} hits={len(result['hits'])}")
        for h in result["hits"]:
            print(f"  {h['file']}:{h['line']} rules={','.join(h['rules'])} len={h['length']} mask={h['mask']}")
    return 1 if result["hits"] else 0


if __name__ == "__main__":
    sys.exit(main())
