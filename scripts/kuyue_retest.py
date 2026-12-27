#!/usr/bin/env python3
"""
酷阅口径全量重测脚本（T05；本轮不执行，供下一轮单独计时运行）。

按 docs/kuyue-alignment-design.md §7 策略：
先 manga.json（67 条），再 normalized-all.json（656 条，按 --max-requests 分批），
输出到 /workspace/processed/kuyue-alignment/，绝不改写 /workspace/sources/ 与既有 processed 文件。
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

STUDIO = Path(__file__).resolve().parent.parent
CLI = STUDIO / "scripts" / "validate_sources.py"
OUT = Path("/workspace/processed/kuyue-alignment")
POLICY = {
    "workers": 8, "timeout": 8, "max_retries": 1, "min_host_interval_ms": 1000,
    "check_domain": False, "quick_mode": False, "write_source_comment": False,
}


def now_iso() -> str:
    return subprocess.check_output(["date", "-Iseconds"], text=True).strip()


def now_epoch() -> int:
    return int(subprocess.check_output(["date", "+%s"], text=True).strip())


def jwrite(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run_batch(source: Path, out: Path, max_requests: int) -> dict[str, Any]:
    start_iso, start_ep = now_iso(), now_epoch()
    cmd = [
        sys.executable, str(CLI), "--mode", "kuyue", "--input", str(source),
        "--out", str(out), "--workers", str(POLICY["workers"]),
        "--timeout", str(POLICY["timeout"]), "--max-retries", str(POLICY["max_retries"]),
        "--max-requests", str(max_requests), "--refresh",
        "--kuyue-timeout-ms", "8000", "--kuyue-threads", "8",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    end_iso, end_ep = now_iso(), now_epoch()
    report = json.loads(out.read_text(encoding="utf-8")) if out.is_file() else {"records": [], "summary": {}}
    summary = {
        "input": str(source), "output": str(out),
        "started_at": start_iso, "started_epoch": start_ep,
        "ended_at": end_iso, "ended_epoch": end_ep,
        "duration_seconds": end_ep - start_ep,
        "exit_code": proc.returncode, "stderr": proc.stderr.strip()[:300],
        "verdict_counts": report.get("summary", {}).get("verdict_counts", {}),
        "disposition_counts": report.get("summary", {}).get("disposition_counts", {}),
        "all_four_pass_count": report.get("summary", {}).get("all_four_pass_count", 0),
        "kuyue_group_counts": report.get("summary", {}).get("kuyue_group_counts", {}),
    }
    return summary


def compare_keys(baseline: Path, report_path: Path) -> dict[str, Any]:
    sys.path.insert(0, str(STUDIO / "scripts"))
    from validation.models import identity_key
    base = json.loads(baseline.read_text(encoding="utf-8-sig"))
    rep = json.loads(report_path.read_text(encoding="utf-8"))
    expected = {identity_key(s) for s in base}
    actual = {r["identity_key"] for r in rep.get("records", [])}
    return {
        "baseline_count": len(expected), "reported_count": len(actual),
        "missing": sorted(expected - actual)[:20],
        "extra": sorted(actual - expected)[:20],
        "identity_key_set_equal": expected == actual,
    }


def main() -> None:
    start_iso, start_ep = now_iso(), now_epoch()
    OUT.mkdir(parents=True, exist_ok=True)
    batches: list[dict[str, Any]] = []
    batches.append(run_batch(STUDIO.parent / "sources" / "manga.json", OUT / "manga" / "kuyue-report.json", 260))
    # 656 条主批次：输入为上一轮规范化输出（只读）
    normalized = Path("/workspace/processed/normalized-all.json")
    if normalized.is_file():
        batches.append(run_batch(normalized, OUT / "all" / "kuyue-report.json", 1200))
    end_iso, end_ep = now_iso(), now_epoch()
    meta = {
        "started_at": start_iso, "started_epoch": start_ep,
        "ended_at": end_iso, "ended_epoch": end_ep,
        "total_duration_seconds": end_ep - start_ep,
        "policy": POLICY, "batches": batches,
        "key_conservation": {
            "manga": compare_keys(STUDIO.parent / "sources" / "manga.json", OUT / "manga" / "kuyue-report.json") if (OUT / "manga" / "kuyue-report.json").is_file() else None,
            "all": compare_keys(normalized, OUT / "all" / "kuyue-report.json") if normalized.is_file() and (OUT / "all" / "kuyue-report.json").is_file() else None,
        },
    }
    jwrite(OUT / "processing-meta.json", meta)
    lines = [
        "# 酷阅口径全量重测摘要", "",
        f"- 开始：{start_iso}（{start_ep}）　结束：{end_iso}（{end_ep}）　总耗时：{end_ep - start_ep} 秒",
        f"- 策略：{POLICY}", "",
        "| 批次 | 耗时(秒) | exit | verdict | 三态 | 四端全通 |",
        "|---|---:|---:|---|---|---:|",
    ]
    for b in batches:
        lines.append(f"| {Path(b['input']).name} | {b['duration_seconds']} | {b['exit_code']} | {b['verdict_counts']} | {b['disposition_counts']} | {b['all_four_pass_count']} |")
    lines.append("")
    (OUT / "diff-vs-baseline.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps(meta, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
