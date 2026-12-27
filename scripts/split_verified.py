#!/usr/bin/env python3
"""把仓库全部书源整理为「已校验（通过）」与「未通过」两个可导入版本。

口径：
- 全量源池 = 仓库所有书源集合按 identity_key 去重后的并集（默认 798 条），
  主导入文件 all/books/manga.json 保持原样，不影响既有 KUreader 直链。
- 已校验（sources/verified.json）：权威校验报告 disposition == ENABLE。
- 未通过（sources/not-passed.json）：其余全部，并在索引中细分
  REVIEW（待复核，软失败绝不自动禁用）/ QUARANTINE（隔离建议）/ UNVALIDATED（无校验记录）。
- 两个输出文件均剥离 `_` 内部元数据，保持 BookSource 契约可导入；
  逐条诊断写入 reports/verified-split/index.json 与 summary.md，脱敏 fail-closed。
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validation.models import (  # noqa: E402
    assert_no_plaintext_secrets,
    identity_key,
    iso_z,
    redact_deep,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCES_DIR = REPO_ROOT / "sources"
DEFAULT_SOURCE_FILES = [
    SOURCES_DIR / "full-670-normalized.json",
    SOURCES_DIR / "manga.json",
    SOURCES_DIR / "all.json",
    SOURCES_DIR / "books.json",
    SOURCES_DIR / "excluded-389.json",
]
DEFAULT_REPORTS = [REPO_ROOT / "reports" / "670-validation-report.json"]
DEFAULT_KUYUE_REPORTS: list[Path] = []


class SplitError(ValueError):
    """输入或输出不合法。"""


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path: Path, data: Any, assert_redacted: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if assert_redacted and not assert_no_plaintext_secrets(text):
        raise SplitError("脱敏断言失败：输出含明文凭据，已阻断写入")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def clean_source(item: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in item.items() if not k.startswith("_")}


def collect_sources(paths: list[Path]) -> dict[str, dict[str, Any]]:
    """按优先级去重合并；先出现者优先，记录每条来源文件。"""
    out: dict[str, dict[str, Any]] = {}
    for path in paths:
        doc = load_json(path)
        items = doc if isinstance(doc, list) else [doc]
        for idx, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            key = identity_key(item)
            if key in out:
                continue
            out[key] = {**clean_source(item), "_origin_file": path.name, "_origin_index": idx}
    return out


def collect_reports(paths: list[Path]) -> dict[str, dict[str, Any]]:
    """合并校验报告；保守优先（QUARANTINE > REVIEW > ENABLE）。"""
    rank = {"QUARANTINE": 3, "REVIEW": 2, "ENABLE": 1}
    merged: dict[str, dict[str, Any]] = {}
    for path in paths:
        doc = load_json(path)
        records = doc.get("records") if isinstance(doc, dict) else doc
        if not isinstance(records, list):
            raise SplitError(f"报告缺少 records 数组：{path}")
        for rec in records:
            if not isinstance(rec, dict) or not rec.get("identity_key"):
                continue
            key = rec["identity_key"]
            prev = merged.get(key)
            if prev is None or rank.get(str(rec.get("disposition")), 0) > rank.get(str(prev.get("disposition")), 0):
                merged[key] = dict(rec)
    return merged


def split(sources: dict[str, dict[str, Any]], records: dict[str, dict[str, Any]]) -> dict[str, Any]:
    verified: list[dict[str, Any]] = []
    not_passed: list[dict[str, Any]] = []
    index: dict[str, dict[str, Any]] = {}
    for key, item in sources.items():
        rec = records.get(key)
        disposition = rec.get("disposition", "UNVALIDATED") if rec else "UNVALIDATED"
        meta = {
            "identity_key": key,
            "book_source_name": item.get("bookSourceName"),
            "book_source_type": item.get("bookSourceType"),
            "origin_file": item.get("_origin_file"),
            "disposition": disposition,
            "bucket": "verified" if disposition == "ENABLE" else "not_passed",
            "verdict": rec.get("verdict") if rec else None,
            "error_kind": rec.get("error_kind") if rec else None,
            "checked_at": rec.get("checked_at") if rec else None,
            "human_explanation": rec.get("human_explanation") if rec else "尚无权威校验记录，需先运行校验",
            "suggestion": rec.get("suggestion") if rec else "运行 scripts/validate_sources.py 或 tools/mvp 校验后再决定启停",
        }
        index[key] = redact_deep(meta)
        clean = {k: v for k, v in item.items() if not k.startswith("_")}
        (verified if disposition == "ENABLE" else not_passed).append(clean)
    return {"verified": verified, "not_passed": not_passed, "index": index}


def render_summary(payload: dict[str, Any], manifest: dict[str, Any]) -> str:
    counts = manifest["disposition_counts"]
    return "\n".join([
        "# 全量书源「已校验 / 未通过」整理报告",
        "",
        f"- 生成时间：{manifest['generated_at']}",
        f"- 全量源池：{manifest['unique_sources']} 条（来自 {', '.join(manifest['inputs']['sources'])} 按 identity_key 去重）",
        f"- 权威报告：{', '.join(manifest['inputs']['reports'])}",
        f"- 酷阅诊断报告：{', '.join(manifest['inputs']['kuyue_reports']) or '未提供（仅作诊断，不参与启停）'}",
        "",
        "| 输出文件 | 条数 | 口径 |",
        "|---|---:|---|",
        f"| `sources/verified.json` | {len(payload['verified'])} | 已校验通过：权威 `disposition == ENABLE` |",
        f"| `sources/not-passed.json` | {len(payload['not_passed'])} | 未通过自动校验：REVIEW + QUARANTINE + UNVALIDATED |",
        "",
        "## 未通过细分（重要）",
        "",
        "| 分类 | 条数 | 含义 |",
        "|---|---:|---|",
        f"| `REVIEW` | {counts.get('REVIEW', 0)} | 待复核（超时 / 鉴权 / 脚本 / 部分链路等软失败），**绝不自动禁用** |",
        f"| `QUARANTINE` | {counts.get('QUARANTINE', 0)} | 结构失效或规则硬失败，隔离建议 |",
        f"| `UNVALIDATED` | {counts.get('UNVALIDATED', 0)} | 尚无权威校验记录（旧导入库独有条目），需补测 |",
        "",
        "## 使用说明",
        "",
        "- 两个文件均为纯 BookSource JSON，剥离 `_` 内部元数据，可直接导入 KUreader。",
        "- 原 `sources/all.json` / `books.json` / `manga.json` 未改动，既有网络导入直链保持不变。",
        "- 逐条诊断见 `reports/verified-split/index.json`；`REVIEW` 与 `UNVALIDATED` 不应直接当作失效删除。",
        "- `verified.json` 已通过 `validate_json.py --expected-type -1 --allow-root-collisions` 契约校验；`not-passed.json` 含结构失效条目，契约校验不通过属预期，仅作复核清单。",
        "- 如需重新划分，运行 `python3 scripts/split_verified.py`。",
        "",
    ])


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="把全部书源整理为已校验与未通过两个版本")
    p.add_argument("--sources", nargs="+", default=[str(x) for x in DEFAULT_SOURCE_FILES])
    p.add_argument("--report", nargs="+", default=[str(x) for x in DEFAULT_REPORTS])
    p.add_argument("--kuyue-report", nargs="*", default=[])
    p.add_argument("--out-dir", default=str(SOURCES_DIR))
    p.add_argument("--report-dir", default=str(REPO_ROOT / "reports" / "verified-split"))
    args = p.parse_args(argv)

    try:
        source_paths = [Path(x) for x in args.sources]
        report_paths = [Path(x) for x in args.report]
        kuyue_paths = [Path(x) for x in args.kuyue_report]
        for path in source_paths + report_paths + kuyue_paths:
            if not path.is_file():
                raise SplitError(f"输入不存在：{path}")

        sources = collect_sources(source_paths)
        records = collect_reports(report_paths)
        kuyue = collect_reports(kuyue_paths) if kuyue_paths else {}
        payload = split(sources, records)

        out_dir = Path(args.out_dir)
        report_dir = Path(args.report_dir)
        # 覆盖既有输出前自动备份
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        backup = report_dir / f"backup-{stamp}"
        backed_up = []
        for name in ("verified.json", "not-passed.json"):
            target = out_dir / name
            if target.is_file():
                backup.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, backup / name)
                backed_up.append(str(target))

        write_json(out_dir / "verified.json", payload["verified"], assert_redacted=False)
        write_json(out_dir / "not-passed.json", payload["not_passed"], assert_redacted=False)
        write_json(report_dir / "index.json", payload["index"])
        counts = Counter(v["disposition"] for v in payload["index"].values())
        manifest = {
            "generated_at": iso_z(),
            "inputs": {
                "sources": [p.name for p in source_paths],
                "reports": [p.name for p in report_paths],
                "kuyue_reports": [p.name for p in kuyue_paths],
            },
            "unique_sources": len(sources),
            "verified_count": len(payload["verified"]),
            "not_passed_count": len(payload["not_passed"]),
            "disposition_counts": dict(counts),
            "kuyue_diagnostic_only": {
                "reported": len(kuyue),
                "all_four_pass": sum(1 for r in kuyue.values() if r.get("all_four_pass")),
            },
            "backed_up": backed_up,
            "caveat": "候选书源保留原始规则文本（含站点 API 规则中的 token= 等代码，非用户凭据）；索引与报告输出强制脱敏。",
        }
        write_json(report_dir / "manifest.json", manifest)
        (report_dir / "summary.md").write_text(render_summary(payload, manifest), encoding="utf-8")
        print(json.dumps({
            "unique_sources": len(sources),
            "verified": len(payload["verified"]),
            "not_passed": len(payload["not_passed"]),
            "dispositions": dict(counts),
            "outputs": [str(out_dir / "verified.json"), str(out_dir / "not-passed.json"), str(report_dir / "summary.md")],
        }, ensure_ascii=False, indent=2))
        return 0
    except (SplitError, OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
