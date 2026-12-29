#!/usr/bin/env python3
"""
统一书源分层校验 CLI（自包含，供 server/app.py ValidationBridge 调用）。

用法：
  python3 scripts/validate_sources.py --mode static|probe|full \
      --input <单条或数组 JSON> --out <report.json> \
      --workers 6 --timeout 10 --max-retries 2 --max-requests 200 \
      [--sample 0.05] [--refresh] [--exclude-adult] [--fail-on-soft]
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

from validation.cache import load_cached, save_cached  # noqa: E402
from validation.kuyue import KuyueChainSimulator  # noqa: E402
from validation.models import (  # noqa: E402
    DEFAULT_THREAD_COUNT,
    DEFAULT_TIMEOUT_MILLIS,
    KuyueSettings,
    ProbePolicy,
    StageResult,
    identity_key,
    is_adult_or_tool,
    is_soft_failure,
    iso_z,
    source_id,
)
from validation.probe import BudgetExhausted, RequestBudget, RootThrottle, run_explore_fallback, run_s3, run_s4, run_s5  # noqa: E402
from validation.report import build_report, write_report  # noqa: E402
from validation.templates import analyze_s2, evaluate_matrix, validate_s0  # noqa: E402

STUDIO_ROOT = Path(__file__).resolve().parent.parent
GSON_JAVA = STUDIO_ROOT / "scripts" / "CheckGsonCompat.java"
TMP_DIR = STUDIO_ROOT / ".runtime" / "tmp"


def find_gson_jar(explicit: str | None = None) -> Path | None:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit))
    if os.environ.get("GSON_JAR"):
        candidates.append(Path(os.environ["GSON_JAR"]))
    candidates.extend([
        STUDIO_ROOT / ".runtime" / "lib" / "gson-2.11.0.jar",
        STUDIO_ROOT / "gson-2.11.0.jar",
        STUDIO_ROOT.parent / "gson-2.11.0.jar",
    ])
    return next((path for path in candidates if path.is_file()), None)


def compile_gson_checker(jar: Path, javac: str) -> Path | None:
    classes_dir = TMP_DIR / "gson-classes"
    classes_dir.mkdir(parents=True, exist_ok=True)
    compiled = classes_dir / "CheckGsonCompat.class"
    if compiled.is_file() and compiled.stat().st_mtime >= GSON_JAVA.stat().st_mtime:
        return classes_dir
    try:
        proc = subprocess.run(
            [javac, "-cp", str(jar), "-d", str(classes_dir), str(GSON_JAVA)],
            capture_output=True, text=True, timeout=60, check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return classes_dir if proc.returncode == 0 else None


def run_s1_batch(sources: list[dict[str, Any]], jar: Path | None, java: str | None, javac: str | None) -> dict[str, bool]:
    """S1 Gson LENIENT 反序列化兼容；缺依赖时返回空字典（标记 skipped）。"""
    if jar is None or java is None or javac is None or not GSON_JAVA.is_file():
        return {}
    classes_dir = compile_gson_checker(jar, javac)
    if classes_dir is None:
        return {}
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    result: dict[str, bool] = {}

    def check_one(item: dict[str, Any]) -> bool:
        tmp = TMP_DIR / f"s1-{source_id(identity_key(item))}.json"
        tmp.write_text(json.dumps([item], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            proc = subprocess.run(
                [java, "-cp", f"{classes_dir}{os.pathsep}{jar}", "CheckGsonCompat", str(tmp)],
                capture_output=True, text=True, timeout=45, check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            return False
        return proc.returncode == 0

    if len(sources) == 1:
        item = sources[0]
        result[identity_key(item)] = check_one(item)
        return result
    batch_file = TMP_DIR / "s1-batch.json"
    batch_file.write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        proc = subprocess.run(
            [java, "-cp", f"{classes_dir}{os.pathsep}{jar}", "CheckGsonCompat", str(batch_file)],
            capture_output=True, text=True, timeout=90, check=False,
        )
        if proc.returncode == 0:
            return {identity_key(item): True for item in sources}
    except (OSError, subprocess.TimeoutExpired):
        return {}
    for item in sources:
        result[identity_key(item)] = check_one(item)
    return result


def load_input(path: Path, origin_prefix: str = "") -> list[tuple[dict[str, Any], str]]:
    """加载单条对象、数组，或 excluded-index.json（自动展开 L2 清单）。"""
    raw = path.read_text(encoding="utf-8-sig")
    doc = json.loads(raw)
    if isinstance(doc, dict) and "levels" in doc and "L2" in doc.get("levels", {}):
        l2_file = doc["levels"]["L2"].get("file")
        if isinstance(l2_file, str):
            target = path.parent / l2_file
            if target.is_file():
                return load_input(target, f"{origin_prefix}{path.name}#L2:")
    items = [doc] if isinstance(doc, dict) else doc
    if not isinstance(items, list):
        raise ValueError(f"输入文件顶层必须是数组或对象：{path}")
    return [
        (item, f"{origin_prefix}{path.name}#{index}")
        for index, item in enumerate(items)
        if isinstance(item, dict)
    ]


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="书源分层校验统一入口（S0–S5）")
    parser.add_argument("--mode", choices=("static", "probe", "full", "kuyue"), default="static")
    parser.add_argument("--input", nargs="+", required=True, help="一个或多个书源 JSON 文件")
    parser.add_argument("--out", default=str(STUDIO_ROOT / "reports" / "report.json"))
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--timeout", type=int, default=10)
    parser.add_argument("--max-retries", type=int, default=2)
    parser.add_argument("--max-requests", type=int, default=200)
    parser.add_argument("--min-host-interval-ms", type=int, default=1000)
    parser.add_argument("--sample", type=float, default=0.05)
    parser.add_argument("--exclude-adult", action="store_true")
    parser.add_argument("--refresh", action="store_true")
    parser.add_argument("--fail-on-soft", action="store_true")
    parser.add_argument("--include-manual-disabled", action="store_true")
    parser.add_argument("--expected-type", type=int, default=-1)
    parser.add_argument("--gson-jar", default=None)
    parser.add_argument("--skip-s1", action="store_true")
    # 酷阅口径对齐（诊断标签共存，绝不参与启停判决）
    parser.add_argument("--four-stage", action="store_true", help="附加酷阅五列分项矩阵与分组（仅诊断）")
    parser.add_argument("--kuyue-quick-mode", action="store_true")
    parser.add_argument("--kuyue-check-domain", action="store_true")
    parser.add_argument("--kuyue-timeout-ms", type=int, default=None)
    parser.add_argument("--kuyue-threads", type=int, default=None)
    parser.add_argument("--kuyue-check-search", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--kuyue-check-discovery", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--kuyue-check-info", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--kuyue-check-category", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--kuyue-check-content", action=argparse.BooleanOptionalAction, default=True)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not 0 <= args.sample <= 1:
        print("参数错误：--sample 必须在 [0, 1] 之间", file=sys.stderr)
        return 2
    input_paths: list[Path] = []
    for name in args.input:
        path = Path(name)
        if not path.is_file():
            print(f"参数错误：输入文件不存在：{name}", file=sys.stderr)
            return 2
        input_paths.append(path)
    try:
        raw_items: list[tuple[dict[str, Any], str]] = []
        for path in input_paths:
            raw_items.extend(load_input(path))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"参数错误：输入解析失败：{exc}", file=sys.stderr)
        return 2

    four_stage = args.four_stage or args.mode == "kuyue"
    effective_mode = "probe" if args.mode == "kuyue" else args.mode
    settings = KuyueSettings(
        timeout_ms=args.kuyue_timeout_ms if args.kuyue_timeout_ms is not None else min(DEFAULT_TIMEOUT_MILLIS, min(30, max(1, args.timeout)) * 1000),
        thread_count=args.kuyue_threads if args.kuyue_threads is not None else min(DEFAULT_THREAD_COUNT, min(16, max(1, args.workers))),
        quick_mode=args.kuyue_quick_mode,
        check_domain=args.kuyue_check_domain,
        check_search=args.kuyue_check_search,
        check_discovery=args.kuyue_check_discovery,
        check_info=args.kuyue_check_info,
        check_category=args.kuyue_check_category,
        check_content=args.kuyue_check_content,
    ).normalized(max_timeout_ms=min(30, max(1, args.timeout)) * 1000, max_threads=min(16, max(1, args.workers)))
    policy = ProbePolicy(
        workers=min(16, max(1, args.workers)),
        timeout=min(30, max(1, args.timeout)),
        max_retries=min(3, max(0, args.max_retries)),
        min_host_interval_ms=max(1000, args.min_host_interval_ms),
        max_requests=max(1, args.max_requests),
        sample=args.sample,
        exclude_adult=args.exclude_adult,
        refresh=args.refresh,
        fail_on_soft=args.fail_on_soft,
        include_manual_disabled=args.include_manual_disabled,
        mode=effective_mode,
        four_stage=four_stage,
        kuyue_settings=settings.to_dict() if four_stage else None,
    )
    if args.workers > 16:
        print("告警：--workers 超过上限 16，已按 16 执行", file=sys.stderr)
    if args.timeout > 30:
        print("告警：--timeout 超过上限 30，已按 30 执行", file=sys.stderr)

    audit_notes: list[str] = []
    if args.exclude_adult:
        before = len(raw_items)
        raw_items = [(item, origin) for item, origin in raw_items if not is_adult_or_tool(item)]
        audit_notes.append(f"--exclude-adult：从探测队列过滤 {before - len(raw_items)} 条成人向/非书源工具，未改写数据")

    # 按 identity_key 去重，重复仅提示不覆盖
    seen: set[str] = set()
    items: list[tuple[dict[str, Any], str]] = []
    for item, origin in raw_items:
        key = identity_key(item)
        if key in seen:
            audit_notes.append(f"重复条目跳过（不覆盖）：{key}")
            continue
        seen.add(key)
        items.append((item, origin))

    # --expected-type 保留以兼容 scripts/validate_json.py 调用习惯；本引擎不做类型筛选
    analyses = [analyze_s2(source) for source, _ in items]
    s0_ok = [not any(i["code"] != "ADVISORY" for i in analyze_s2(source)["s0_errors"]) for source, _ in items]
    jar = None if args.skip_s1 else find_gson_jar(args.gson_jar)
    java = shutil.which("java")
    javac = shutil.which("javac")
    if jar is None or java is None or javac is None:
        audit_notes.append("S1 Gson 兼容检查依赖缺失，已标记 skipped（不参与硬失败判定）")
    s1_results = run_s1_batch([source for source, ok in zip([i[0] for i in items], s0_ok) if ok], jar, java, javac)

    budget = RequestBudget(policy.max_requests)
    throttle = RootThrottle(policy.min_host_interval_ms)
    single_input = len(items) == 1
    # 单源定向探测（后端 /api/validate/probe 场景）始终执行 S5 抽检；批量按 --sample 比例
    sample_for = lambda sid: 1.0 if (single_input and policy.mode == "full") else policy.sample

    def process(index: int) -> tuple[int, dict[str, Any]]:
        source, origin = items[index]
        analysis = analyses[index]
        key = identity_key(source)
        started = iso_z()
        stages: list[StageResult] = []

        s0_errors = analysis["s0_errors"]
        s0_passed = not any(issue["code"] != "ADVISORY" for issue in s0_errors)
        stages.append(StageResult(
            "S0", s0_passed, "valid" if s0_passed else "invalid",
            None if s0_passed else (s0_errors[0]["code"] if s0_errors else "FIELD_TYPE"),
            None, 0, False, None,
        ))
        if s1_results.get(key):
            stages.append(StageResult("S1", True, "valid", None, None, 0, False, None))
        else:
            stages.append(StageResult("S1", False, "unknown", None, None, 0, True, "S1 Gson 兼容检查未执行或依赖缺失"))
        s2_blocking = analysis["template"]["blocking_reason"]
        search_empty_with_discovery = (
            s2_blocking == "还没有填写搜索地址模板"
            and bool(str(source.get("exploreUrl") or "").strip())
        )
        s2_passed = (
            analysis["required_keys_ok"]
            and (not s2_blocking or search_empty_with_discovery)
            and not any("请求头" in msg for msg in analysis["syntax_issues"])
        )
        if s2_passed:
            s2_verdict, s2_error = "valid", None
        elif analysis["needs_client_test"] and ("脚本" in s2_blocking or "客户端实测" in s2_blocking):
            s2_verdict, s2_error = "needs_client_test", "JS_RUNTIME_REQUIRED"
        else:
            s2_verdict, s2_error = "invalid", "TEMPLATE_UNRESOLVABLE"
        stages.append(StageResult("S2", s2_passed, s2_verdict, s2_error, None, 0, False, None))

        if policy.mode != "static" and s0_passed and s2_passed:
            cached = load_cached(key, analysis["rules_hash"], policy)
            if cached is not None:
                cached = dict(cached)
                cached["cache_hit"] = True
                cached["stage_results"] = [s.to_dict() for s in stages] + cached.get("stage_results", [])
                return index, cached

        retry_count = 0
        latency_ms = 0
        http_status: int | None = None
        if policy.mode in ("probe", "full") and s0_passed and s2_passed:
            s3, search_resp = run_s3(source, analysis, policy, budget, throttle)
            if not s3.passed and s3.error_kind in ("HTTP_410", "SEARCH_EMPTY"):
                # 部分站点对默认无结果词 abc123 返回 410 而非 200 空列表；
                # 与 Node PROBE_KEYS 对齐，用源 checkKeyWord / 常用中文词复核，避免误判站点失效。
                check_keyword = str((source.get("ruleSearch") or {}).get("checkKeyWord") or "")
                for alt_keyword in (check_keyword, "我的", "小说"):
                    if not alt_keyword or alt_keyword == "abc123":
                        continue
                    s3_alt, resp_alt = run_s3(source, analysis, policy, budget, throttle, keyword=alt_keyword)
                    if s3_alt.passed and resp_alt is not None:
                        s3, search_resp = s3_alt, resp_alt
                        break
            stages.append(s3)
            if s3.evidence:
                latency_ms += s3.evidence.latency_ms
                http_status = s3.evidence.http_status
            if search_resp is not None:
                retry_count += search_resp.retries
            if s3.passed and search_resp is not None:
                s4 = run_s4(source, analysis, search_resp)
                chain_branch = "ruleSearch"
                chain_response = search_resp
                if not s4.passed:
                    # 与 Node PROBE_KEYS 对齐：abc123 无结果时换常用中文词复核，避免把空结果误判为规则失效
                    for alt_keyword in ("我的", "小说"):
                        s3_alt, resp_alt = run_s3(source, analysis, policy, budget, throttle, keyword=alt_keyword)
                        if s3_alt.passed and resp_alt is not None:
                            if s3_alt.evidence:
                                latency_ms += s3_alt.evidence.latency_ms
                            s4_alt = run_s4(source, analysis, resp_alt)
                            if s4_alt.passed:
                                s3, search_resp, s4, chain_response = s3_alt, resp_alt, s4_alt, resp_alt
                                http_status = s3_alt.evidence.http_status if s3_alt.evidence else http_status
                                break
                if not s4.passed:
                    # 搜索端点返回空结果但发现分支有效时，与 Node 双分支口径对齐
                    s4_explore, explore_resp = run_explore_fallback(source, analysis, policy, budget, throttle)
                    if s4_explore is not None and s4_explore.passed:
                        s4, chain_branch, chain_response = s4_explore, "ruleExplore", explore_resp
                stages.append(s4)
                if s4.evidence:
                    latency_ms += s4.evidence.latency_ms
                if s4.passed and policy.mode == "full":
                    sid = source_id(key)
                    if (int(sid, 16) % 10000) / 10000.0 < sample_for(sid):
                        s5 = run_s5(source, analysis, chain_response, policy, budget, throttle, branch=chain_branch)
                        stages.append(s5)
                    else:
                        stages.append(StageResult("S5", False, "unknown", None, None, 0, True, "未命中 --sample 抽检比例"))
                else:
                    stages.append(StageResult("S5", False, "unknown", None, None, 0, True, "S4 未通过，跳过链路抽检"))
            else:
                stages.append(StageResult("S4", False, "unknown", None, None, 0, True, "S3 未通过，跳过命中验证"))
                stages.append(StageResult("S5", False, "unknown", None, None, 0, True, "S3 未通过，跳过链路抽检"))
        else:
            for name, reason in (("S3", "离线静态模式或未通过前序门禁"), ("S4", "未执行"), ("S5", "未执行")):
                stages.append(StageResult(name, False, "unknown", None, None, 0, True, reason))

        kuyue_outcome = None
        if policy.four_stage and s0_passed and s2_passed:
            simulator = KuyueChainSimulator(policy, budget, throttle)
            kuyue_outcome = (
                simulator.run_online(source, analysis)
                if policy.mode in ("probe", "full")
                else simulator.run(source, analysis, s0_passed)
            )
        record = evaluate_matrix(
            source, analysis, stages, policy,
            checked_at=started, cache_hit=False, source_origin=origin,
            retry_count=retry_count, latency_ms=latency_ms, http_status=http_status,
            kuyue_outcome=kuyue_outcome,
        )
        record_dict = record.to_dict()
        if policy.mode != "static" and s0_passed and s2_passed and not budget_exhausted(stages):
            save_cached(record_dict, policy)
        return index, record_dict

    def budget_exhausted(stages: list[StageResult]) -> bool:
        return any(stage.error_kind == "BUDGET_EXHAUSTED" for stage in stages)

    records_by_index: dict[int, dict[str, Any]] = {}
    workers = policy.workers if policy.mode in ("probe", "full") else 1
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        future_to_index = {executor.submit(process, i): i for i in range(len(items))}
        for future in concurrent.futures.as_completed(future_to_index):
            idx = future_to_index[future]
            try:
                _, record = future.result()
            except BudgetExhausted:
                continue
            except Exception as exc:  # noqa: BLE001 - 单条异常不得中断整批
                source, origin = items[idx]
                analysis = analyses[idx]
                stages = [
                    StageResult("S0", False, "unknown", None, None, 0, True, "内部处理异常"),
                    StageResult("S1", False, "unknown", None, None, 0, True, "未执行"),
                    StageResult("S2", False, "unknown", None, None, 0, True, "未执行"),
                ]
                record = evaluate_matrix(source, analysis, stages, policy, cache_hit=False, source_origin=origin).to_dict()
                record["error_kind"] = "INTERNAL_ERROR"
                record["verdict"] = "unknown"
                record["disposition"] = "REVIEW"
                record["human_explanation"] = f"内部处理异常：{type(exc).__name__}；未禁用，建议待复核"
                audit_notes.append(f"{identity_key(source)} 内部异常：{type(exc).__name__}")
            records_by_index[idx] = record

    ordered = [records_by_index[i] for i in range(len(items)) if i in records_by_index]
    input_hashes = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in input_paths}
    report = build_report(ordered, policy, [str(path) for path in input_paths], input_hashes,
                          sum(1 for r in ordered if r.get("cache_hit")), audit_notes)
    if args.mode == "kuyue":
        report["mode"] = "kuyue"
    write_report(report, Path(args.out))

    hard = any(r["verdict"] in ("invalid", "rule_mismatch") for r in report["records"])
    soft = any(is_soft_failure(r["verdict"]) for r in report["records"])
    if hard:
        return 1
    if args.fail_on_soft and soft:
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
