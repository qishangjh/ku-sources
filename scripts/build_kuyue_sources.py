#!/usr/bin/env python3
"""酷阅口径可行版生成、字段级 diff 与备份写回（P0-3）。

设计原则：
- 默认 dry-run：只生成候选文件与 diff 到 reports/kuyue-candidates/，绝不改写 sources/*.json。
- 权威启停只看 disposition（三态）；酷阅五列矩阵 / groups 仅作诊断，不参与启停判决。
- 写回必须显式 --confirm-write；写回前自动备份并可 --rollback 回滚。
- 所有 diff / 报告输出经过脱敏 fail-closed 断言。

用法：
  python3 scripts/build_kuyue_sources.py
  python3 scripts/build_kuyue_sources.py --kuyue-report /path/to/kuyue-report.json
  python3 scripts/build_kuyue_sources.py --confirm-write
  python3 scripts/build_kuyue_sources.py --rollback reports/kuyue-candidates/backup-20261227T...
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validation.models import (  # noqa: E402
    CREDENTIAL_TEXT_PATTERN,
    assert_no_plaintext_secrets,
    canonical_json,
    identity_key,
    iso_z,
    redact_deep,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCES_DIR = REPO_ROOT / "sources"
DEFAULT_SOURCES = [SOURCES_DIR / "full-670-normalized.json", SOURCES_DIR / "manga.json"]
DEFAULT_REPORTS = [REPO_ROOT / "reports" / "670-validation-report.json"]
TARGETS = ("all", "books", "manga")


class BuildError(ValueError):
    """构建或写回失败。"""


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path: Path, data: Any, assert_redacted: bool = True) -> None:
    """写入 JSON；报告/diff 默认强制脱敏断言，规范书源数据须保真（规则内的 token= 是站点 API 代码而非用户凭据）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if assert_redacted and not assert_no_plaintext_secrets(text):
        raise BuildError("脱敏断言失败：输出含明文凭据，已阻断写入")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def count_credential_pattern_hits(items: list[dict[str, Any]]) -> int:
    return sum(1 for item in items if CREDENTIAL_TEXT_PATTERN.search(json.dumps(item, ensure_ascii=False)))


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def collect_records(report_paths: list[Path]) -> dict[str, dict[str, Any]]:
    """合并多份校验报告；同一 identity_key 以 disposition 更保守者优先（QUARANTINE > REVIEW > ENABLE）。"""
    rank = {"QUARANTINE": 3, "REVIEW": 2, "ENABLE": 1}
    merged: dict[str, dict[str, Any]] = {}
    for path in report_paths:
        doc = load_json(path)
        records = doc.get("records") if isinstance(doc, dict) else doc
        if not isinstance(records, list):
            raise BuildError(f"报告缺少 records 数组：{path}")
        for rec in records:
            if not isinstance(rec, dict) or not rec.get("identity_key"):
                continue
            key = rec["identity_key"]
            prev = merged.get(key)
            if prev is None or rank.get(str(rec.get("disposition")), 0) > rank.get(str(prev.get("disposition")), 0):
                merged[key] = dict(rec, _report_source=path.name)
    return merged


def load_sources(paths: list[Path]) -> dict[str, dict[str, Any]]:
    """按 identity_key 去重加载源；先出现者优先（保持手工整理顺序），重复只记录不覆盖。"""
    out: dict[str, dict[str, Any]] = {}
    for path in paths:
        doc = load_json(path)
        items = doc if isinstance(doc, list) else [doc]
        for item in items:
            if not isinstance(item, dict):
                continue
            key = identity_key(item)
            if key in out:
                continue
            # 剥离清洗管线内部元数据（如 _category），候选文件保持可导入 BookSource 契约
            out[key] = {k: v for k, v in item.items() if not k.startswith("_")}
    return out


def classify(source: dict[str, Any]) -> set[str]:
    """返回该源应进入的目标集合；与现有 books/manga 分类口径一致。"""
    targets: set[str] = set()
    stype = source.get("bookSourceType")
    is_adult_or_tool = bool(source.get("_adultOrTool")) or any(
        word in " ".join(str(source.get(k) or "") for k in ("bookSourceName", "bookSourceGroup", "bookSourceUrl"))
        for word in ("成人", "色情", "18+", "xxx", "porn", "adult", "ao3", "archiveofourown", "工具", "导航")
    )
    targets.add("all")
    if stype != 2 and not is_adult_or_tool:
        targets.add("books")
    if stype == 2:
        targets.add("manga")
    return targets


def compact_value(value: Any, limit: int = 240) -> Any:
    safe = redact_deep(value)
    text = canonical_json(safe) if isinstance(safe, (dict, list)) else str(safe)
    return text if len(text) <= limit else text[:limit] + "…(已截断)"


def field_diff(before: dict[str, Any], after: dict[str, Any]) -> dict[str, dict[str, Any]]:
    keys = sorted(set(before) | set(after))
    changes: dict[str, dict[str, Any]] = {}
    for key in keys:
        b, a = before.get(key), after.get(key)
        if canonical_json(b) != canonical_json(a):
            changes[key] = {"before": compact_value(b), "after": compact_value(a)}
    return changes


def brief(item: dict[str, Any]) -> dict[str, Any]:
    return {k: compact_value(item.get(k), 120) for k in ("bookSourceName", "bookSourceUrl", "bookSourceType")}


def compare_file(name: str, current: list[dict[str, Any]], candidate: list[dict[str, Any]]) -> dict[str, Any]:
    cur = {identity_key(x): x for x in current}
    new = {identity_key(x): x for x in candidate}
    added = sorted(set(new) - set(cur))
    removed = sorted(set(cur) - set(new))
    changed = {key: field_diff(cur[key], new[key]) for key in sorted(set(cur) & set(new))
               if canonical_json(cur[key]) != canonical_json(new[key])}
    return {
        "file": f"sources/{name}.json",
        "current_count": len(cur),
        "candidate_count": len(new),
        "added_count": len(added),
        "removed_count": len(removed),
        "changed_count": len(changed),
        "added": [{"identity_key": k, **brief(new[k])} for k in added],
        "removed": [{"identity_key": k, **brief(cur[k])} for k in removed],
        "changed": {k: v for k, v in changed.items()},
    }


def render_diff_md(diff: dict[str, Any], manifest: dict[str, Any]) -> str:
    lines = [
        "# 酷阅口径可行版候选与字段级 diff",
        "",
        f"- 生成时间：{manifest['generated_at']}",
        f"- 权威报告：{', '.join(manifest['inputs']['reports'])}",
        f"- 候选源输入：{', '.join(manifest['inputs']['sources'])}",
        f"- 诊断报告：{', '.join(manifest['inputs']['kuyue_reports']) or '未提供（仅按三态权威口径，见下方说明）'}",
        "- **口径说明**：启停只看三态 `disposition == ENABLE`；酷阅五列矩阵与分组仅作诊断，不进入启停判决。",
        "- **安全说明**：默认 dry-run，未改写 `sources/*.json`；写回需显式 `--confirm-write`，写回前自动备份。",
        "",
        "| 目标文件 | 当前 | 候选 | 新增 | 移除 | 字段变更 |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name, info in diff.items():
        lines.append(f"| `{info['file']}` | {info['current_count']} | {info['candidate_count']} | "
                     f"{info['added_count']} | {info['removed_count']} | {info['changed_count']} |")
    lines += ["", "## 字段级变更明细", ""]
    for name, info in diff.items():
        lines.append(f"### `{info['file']}`")
        if not info["changed"]:
            lines.append("- 无同主键字段变更")
        else:
            for key, fields in info["changed"].items():
                lines.append(f"- `{key}`：{'、'.join(sorted(fields))}")
        lines.append("")
    lines += [
        "## 写回与回滚",
        "",
        "```bash",
        "python3 scripts/build_kuyue_sources.py --confirm-write",
        "# 如需回滚：",
        "python3 scripts/build_kuyue_sources.py --rollback <backup-dir>",
        "```",
        "",
    ]
    return "\n".join(lines)


def writeback(candidates: dict[str, list[dict[str, Any]]], backup_root: Path) -> dict[str, Any]:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_dir = backup_root / f"backup-{stamp}"
    backup_dir.mkdir(parents=True, exist_ok=False)
    manifest = {"created_at": iso_z(), "files": []}
    for name in TARGETS:
        target = SOURCES_DIR / f"{name}.json"
        if target.is_file():
            backup_file = backup_dir / f"{name}.json"
            shutil.copy2(target, backup_file)
            manifest["files"].append({"name": name, "target": f"sources/{name}.json",
                                      "backup": f"{backup_file.name}", "sha256": sha256_file(backup_file)})
    write_json(backup_dir / "rollback.json", manifest)
    for name in TARGETS:
        write_json(SOURCES_DIR / f"{name}.json", candidates[name], assert_redacted=False)
    return {"backup_dir": str(backup_dir), "restored_files": [f["target"] for f in manifest["files"]]}


def rollback(backup_dir: Path) -> dict[str, Any]:
    manifest = load_json(backup_dir / "rollback.json")
    restored: list[str] = []
    for item in manifest.get("files", []):
        target = (SOURCES_DIR / f"{item['name']}.json").resolve()
        if SOURCES_DIR.resolve() not in target.parents:
            raise BuildError(f"拒绝写回非 sources 目录：{target}")
        src = backup_dir / item["backup"]
        if not src.is_file():
            raise BuildError(f"备份文件缺失：{src}")
        shutil.copy2(src, target)
        restored.append(item["target"])
    return {"rollback_from": str(backup_dir), "restored": restored}


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="酷阅口径可行版生成 / diff / 备份写回")
    p.add_argument("--report", nargs="+", default=[str(x) for x in DEFAULT_REPORTS], help="权威校验报告（可多个）")
    p.add_argument("--source-file", nargs="+", default=[str(x) for x in DEFAULT_SOURCES], help="候选书源集合")
    p.add_argument("--kuyue-report", nargs="*", default=[], help="可选：酷阅五列逐条报告（仅诊断统计）")
    p.add_argument("--candidates-dir", default=str(REPO_ROOT / "reports" / "kuyue-candidates"))
    p.add_argument("--confirm-write", action="store_true", help="显式确认后才覆盖 sources/*.json（先备份）")
    p.add_argument("--backup-dir", default=None, help="备份根目录，默认 <candidates-dir>")
    p.add_argument("--rollback", default=None, help="从指定备份目录恢复 sources/*.json")
    args = p.parse_args(argv)

    try:
        if args.rollback:
            print(json.dumps(rollback(Path(args.rollback)), ensure_ascii=False, indent=2))
            return 0

        report_paths = [Path(x) for x in args.report]
        source_paths = [Path(x) for x in args.source_file]
        kuyue_paths = [Path(x) for x in args.kuyue_report]
        for path in report_paths + source_paths + kuyue_paths:
            if not path.is_file():
                raise BuildError(f"输入不存在：{path}")

        records = collect_records(report_paths)
        sources = load_sources(source_paths)
        kuyue_records = collect_records(kuyue_paths) if kuyue_paths else {}
        candidates = {name: [] for name in TARGETS}
        diagnostic = {"kuyue_reported": 0, "kuyue_all_four_pass": 0, "kuyue_reported_enable": 0}
        for key, source in sources.items():
            rec = records.get(key)
            if not rec or rec.get("disposition") != "ENABLE":
                continue
            for target in classify(source):
                candidates[target].append(source)
            kr = kuyue_records.get(key)
            if kr:
                diagnostic["kuyue_reported"] += 1
                if kr.get("all_four_pass"):
                    diagnostic["kuyue_all_four_pass"] += 1
                if kr.get("disposition") == "ENABLE":
                    diagnostic["kuyue_reported_enable"] += 1

        candidates_dir = Path(args.candidates_dir)
        candidates_dir.mkdir(parents=True, exist_ok=True)
        for name in TARGETS:
            write_json(candidates_dir / f"{name}.json", candidates[name], assert_redacted=False)

        diff = {name: compare_file(name, load_json(SOURCES_DIR / f"{name}.json"), candidates[name])
                for name in TARGETS}
        write_json(candidates_dir / "diff.json", diff)
        manifest = {
            "generated_at": iso_z(),
            "inputs": {
                "reports": [p.name for p in report_paths],
                "sources": [p.name for p in source_paths],
                "kuyue_reports": [p.name for p in kuyue_paths],
            },
            "input_sha256": {p.name: sha256_file(p) for p in report_paths + source_paths},
            "candidate_counts": {name: len(candidates[name]) for name in TARGETS},
            "diagnostic_only": diagnostic,
            "credential_pattern_hits_in_candidates": {name: count_credential_pattern_hits(candidates[name]) for name in TARGETS},
            "caveat": "未提供逐条酷阅五列报告时，候选仅基于权威三态报告 ENABLE；酷阅诊断字段不参与启停。候选书源保留原始规则文本（含站点 API 规则中的 token= 等代码，非用户凭据），diff 与报告输出强制脱敏。",
            "writeback_performed": False,
        }
        write_json(candidates_dir / "manifest.json", manifest)
        (candidates_dir / "diff.md").write_text(render_diff_md(diff, manifest), encoding="utf-8")

        result: dict[str, Any] = {"status": "dry-run", "candidates_dir": str(candidates_dir),
                                  "candidate_counts": manifest["candidate_counts"]}
        if args.confirm_write:
            wb = writeback(candidates, Path(args.backup_dir or candidates_dir))
            manifest["writeback_performed"] = True
            manifest["writeback"] = wb
            write_json(candidates_dir / "manifest.json", manifest)
            result = {"status": "written", "candidates_dir": str(candidates_dir),
                      "candidate_counts": manifest["candidate_counts"], **wb}
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (BuildError, OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
