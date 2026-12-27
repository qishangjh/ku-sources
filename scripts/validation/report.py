"""结构化报告 JSON / Markdown / 三态清单与酷阅诊断清单输出（不覆盖 sources/*.json）。"""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path
from typing import Any

from .models import (
    STAGE_COLUMN_STATUSES,
    TOOL_VERSION,
    ProbePolicy,
    iso_z,
    redact_deep,
    redact_string,
)

STAGE_COLUMNS = ("search", "discovery", "info", "toc", "content")


def kuyue_summary(dicts: list[dict[str, Any]]) -> dict[str, Any]:
    """酷阅分组与五列分项统计（diagnostic_only，绝不参与启停）。"""
    group_counts: Counter[str] = Counter()
    stage_counts: dict[str, Counter[str]] = {col: Counter() for col in STAGE_COLUMNS}
    four_stage_pass = 0
    for record in dicts:
        for group in record.get("kuyue_groups") or []:
            group_counts[str(group)] += 1
        matrix = record.get("stage_matrix")
        if isinstance(matrix, dict):
            for col in STAGE_COLUMNS:
                cell = matrix.get(col) or {}
                status = cell.get("status", "skipped")
                if status in STAGE_COLUMN_STATUSES:
                    stage_counts[col][status] += 1
            if matrix.get("all_four_pass"):
                four_stage_pass += 1
    return {
        "kuyue_group_counts": dict(group_counts),
        "stage_status_counts": {col: {s: stage_counts[col].get(s, 0) for s in STAGE_COLUMN_STATUSES} for col in STAGE_COLUMNS},
        "all_four_pass_count": four_stage_pass,
        "kuyue_diagnostic_only": True,
    }


def kuyue_lists(dicts: list[dict[str, Any]]) -> dict[str, list[str]]:
    """酷阅诊断清单：四端全通 / 部分通过 / 按酷阅口径不可用（不等于自动禁用）。"""
    four_stage_pass: list[str] = []
    partial_pass: list[str] = []
    unavailable: list[str] = []
    for record in dicts:
        key = record["identity_key"]
        matrix = record.get("stage_matrix")
        if isinstance(matrix, dict):
            if matrix.get("all_four_pass"):
                four_stage_pass.append(key)
                continue
            primary_ok = (matrix.get("search") or {}).get("status") == "passed" or (matrix.get("discovery") or {}).get("status") == "passed"
            needs_client = any((matrix.get(col) or {}).get("status") == "needs_client_test" for col in STAGE_COLUMNS)
            if record.get("verdict") == "valid" or primary_ok or needs_client:
                partial_pass.append(key)
            else:
                unavailable.append(key)
        elif record.get("verdict") in ("invalid", "rule_mismatch", "unreachable", "auth_required", "timeout"):
            unavailable.append(key)
    return {"four_stage_pass": four_stage_pass, "partial_pass": partial_pass, "unavailable": unavailable}


def build_report(
    records: list[dict[str, Any]],
    policy: ProbePolicy,
    input_files: list[str],
    input_hashes: dict[str, str],
    cache_hits: int,
    audit_notes: list[str],
) -> dict[str, Any]:
    dicts = [dict(record) for record in records]
    verdict_counts = dict(Counter(record["verdict"] for record in dicts))
    disposition_counts = dict(Counter(record["disposition"] for record in dicts))
    error_kind_counts = dict(Counter(str(record["error_kind"] or "null") for record in dicts))
    lists: dict[str, Any] = {
        "usable": [r["identity_key"] for r in dicts if r["disposition"] == "ENABLE"],
        "review": [r["identity_key"] for r in dicts if r["disposition"] == "REVIEW"],
        "unusable": [r["identity_key"] for r in dicts if r["disposition"] == "QUARANTINE"],
    }
    if policy.four_stage:
        lists["kuyue"] = kuyue_lists(dicts)
    summary: dict[str, Any] = {
        "total": len(dicts),
        "cache_hits": cache_hits,
        "verdict_counts": verdict_counts,
        "disposition_counts": disposition_counts,
        "error_kind_counts": error_kind_counts,
    }
    if policy.four_stage:
        summary.update(kuyue_summary(dicts))
    return redact_deep({
        "generated_at": iso_z(),
        "tool_version": TOOL_VERSION,
        "mode": policy.mode,
        "policy": policy.to_dict(),
        "summary": summary,
        "records": dicts,
        "lists": lists,
        "audit": {
            "inputs": input_files,
            "input_sha256": input_hashes,
            "redaction": "fail-closed：PAT/Bearer/JWT/Cookie/签名头与敏感查询参数全量掩码；主键与纯数值统计表不误伤",
            "notes": [redact_string(note) for note in audit_notes],
            "soft_failure_auto_disable": False,
            "kuyue_group_writeback": False,
            "kuyue_write_source_comment": False,
            "kuyue_groups_affect_disposition": False,
        },
    })


def write_report(report: dict[str, Any], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    summary = report["summary"]
    lines = [
        "# 书源分层校验报告",
        "",
        f"- 生成时间：{report['generated_at']}",
        f"- 模式：{report['mode']}　工具版本：{report['tool_version']}",
        f"- 总数：{summary['total']}　缓存命中：{summary['cache_hits']}",
        f"- 三态：{summary['disposition_counts']}",
        f"- verdict：{summary['verdict_counts']}",
        "",
        "> 铁律：超时 ≠ 失效；软失败（timeout / unreachable / auth_required / needs_client_test / unknown）绝不自动禁用 enabled。",
        "",
    ]
    if report.get("policy", {}).get("four_stage"):
        lines += [
            "## 酷阅五列分项（诊断标签，不参与启停判决）",
            "",
            f"- 四端全通数：`{summary.get('all_four_pass_count', 0)}`",
            f"- 酷阅分组统计：`{summary.get('kuyue_group_counts', {})}`",
            "- 酷阅客户端会把「校验超时」「js失效」等分组视为失效；本工具仅作诊断对照，**不会因此自动禁用**，也不写回 `bookSourceGroup` / `bookSourceComment`。",
            "",
            "| 名称 | identity_key | entry_branch | 搜索 | 发现 | 详情 | 目录 | 正文 | all_four_pass | 酷阅分组（诊断） |",
            "|---|---|---|---|---|---|---|---|---|---|",
        ]
        symbols = {"passed": "✓", "failed": "✗", "needs_client_test": "?", "skipped": "–", "not_applicable": "○"}
        for record in report["records"]:
            matrix = record.get("stage_matrix")
            if not isinstance(matrix, dict):
                continue
            cells = [symbols.get((matrix.get(col) or {}).get("status", "skipped"), "–") for col in STAGE_COLUMNS]
            lines.append(
                f"| {record['book_source_name']} | `{record['identity_key']}` | {matrix.get('entry_branch') or '-'} | "
                + " | ".join(cells)
                + f" | {'是' if matrix.get('all_four_pass') else '否'} | {','.join(record.get('kuyue_groups') or []) or '-'} |"
            )
        lines.append("")
    lines += [
        "## 逐条结论",
        "",
        "| 名称 | identity_key | verdict | disposition | error_kind | 置信度 | 说明 |",
        "|---|---|---|---|---|---:|---|",
    ]
    for record in report["records"]:
        lines.append(
            f"| {record['book_source_name']} | `{record['identity_key']}` | {record['verdict']} | "
            f"{record['disposition']} | {record['error_kind'] or '-'} | {record['confidence']} | "
            f"{record['human_explanation'][:120]} |"
        )
    (out_path.parent / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # 派生三态清单（仅摘要，不覆盖人工分类）
    lists_dir = out_path.parent / "lists"
    lists_dir.mkdir(parents=True, exist_ok=True)
    by_key = {r["identity_key"]: r for r in report["records"]}
    for name, keys in report["lists"].items():
        if name == "kuyue":
            kuyue_dir = lists_dir / "kuyue"
            kuyue_dir.mkdir(parents=True, exist_ok=True)
            for sub_name, sub_keys in keys.items():
                items = [
                    {
                        "identity_key": key,
                        "source_id": by_key[key]["source_id"],
                        "verdict": by_key[key]["verdict"],
                        "disposition": by_key[key]["disposition"],
                        "stage_matrix": by_key[key].get("stage_matrix"),
                        "kuyue_groups": by_key[key].get("kuyue_groups", []),
                    }
                    for key in sub_keys if key in by_key
                ]
                (kuyue_dir / f"{sub_name}.json").write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            continue
        items = [
            {
                "identity_key": key,
                "source_id": by_key[key]["source_id"],
                "verdict": by_key[key]["verdict"],
                "prior_tags": by_key[key]["prior_tags"],
                "evidence_digest": (by_key[key]["evidence"][0]["message_digest"] if by_key[key]["evidence"] else ""),
            }
            for key in keys if key in by_key
        ]
        (lists_dir / f"{name}.json").write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
