#!/usr/bin/env python3
"""客户端实测证据闭环（P0-2）。

用途：登记 KUreader / 酷阅客户端的实测证据，使 `@js:` / `jsLib` 等
软失败源（REVIEW）可在**人工确认**后升级为 ENABLE；工具自身永远不自动禁用。

子命令：
  record  登记或更新一条实测证据（绑定 identity_key + rules_hash，脱敏 fail-closed）
  status  查看证据总数、可升级项、因规则变更失效的陈旧项
  verify  校验证据库完整性（schema、脱敏、引用路径）
  apply   将有效证据应用到校验报告，产出派生报告 + 追加审计日志；
          默认仅预览，必须显式 --confirm 才执行升级

示例：
  python3 scripts/client_evidence.py record --source /tmp/one.json --result pass \
      --client KUreader --notes "搜索/详情/目录/正文实测通过" --confirmed-by 维护者
  python3 scripts/client_evidence.py apply --report reports/670-validation-report.json \
      --out reports/derived-with-client-evidence.json --confirm
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validation.models import (  # noqa: E402
    assert_no_plaintext_secrets,
    identity_key,
    iso_z,
    redact_deep,
    rules_hash,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_STORE = REPO_ROOT / "data" / "client-verifications.json"
DEFAULT_AUDIT = REPO_ROOT / "reports" / "client-verification-audit.jsonl"
SCHEMA_VERSION = 1
VALID_RESULTS = frozenset({"pass", "fail"})
VALID_STAGES = frozenset({"search", "discovery", "info", "toc", "content"})
STAGE_VALUES = frozenset({"passed", "failed", "needs_client_test", "not_applicable", "skipped"})


class EvidenceError(ValueError):
    """证据库输入或状态不合法。"""


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if not assert_no_plaintext_secrets(text):
        raise EvidenceError("脱敏断言失败：输出含明文凭据，已阻断写入")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def empty_store() -> dict[str, Any]:
    return {"schema_version": SCHEMA_VERSION, "updated_at": iso_z(), "records": []}


def load_store(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return empty_store()
    doc = load_json(path)
    if not isinstance(doc, dict) or doc.get("schema_version") != SCHEMA_VERSION:
        raise EvidenceError(f"证据库 schema 不兼容：{path}")
    records = doc.get("records")
    if not isinstance(records, list):
        raise EvidenceError("证据库 records 必须是数组")
    return doc


def redact_text(value: Any, field: str) -> str:
    text = str(value or "").strip()
    if not assert_no_plaintext_secrets(text):
        raise EvidenceError(f"字段 {field} 含明文凭据，已拒绝登记")
    return redact_deep(text)


def validate_evidence_ref(ref: str) -> str:
    ref = ref.strip()
    if not ref:
        return ""
    if ref.startswith(("/", "\\")) or ".." in Path(ref).parts or ":" in ref.split("/")[0]:
        raise EvidenceError("evidence_ref 只能是仓库内相对路径，不允许绝对路径或盘符")
    return ref


def build_evidence(payload: dict[str, Any], store: dict[str, Any]) -> dict[str, Any]:
    source = payload.get("source")
    if not isinstance(source, dict):
        raise EvidenceError("必须提供单条书源对象 source")
    key = identity_key(source)
    rhash = rules_hash(source)
    if not key or not source.get("bookSourceUrl"):
        raise EvidenceError("source.bookSourceUrl 缺失，无法计算 identity_key")

    result = str(payload.get("result") or "").strip().lower()
    if result not in VALID_RESULTS:
        raise EvidenceError("result 只能是 pass 或 fail")

    stages = payload.get("stages") or {}
    if isinstance(stages, str):
        stages = json.loads(stages)
    if not isinstance(stages, dict):
        raise EvidenceError("stages 必须是对象")
    clean_stages: dict[str, str] = {}
    for name, status in stages.items():
        if name not in VALID_STAGES:
            raise EvidenceError(f"未知环节：{name}")
        if status not in STAGE_VALUES:
            raise EvidenceError(f"环节 {name} 状态非法：{status}")
        clean_stages[name] = status

    now = iso_z()
    existing = next((r for r in store["records"] if r.get("identity_key") == key and r.get("rules_hash") == rhash), None)
    record = {
        "identity_key": key,
        "rules_hash": rhash,
        "book_source_name": redact_text(source.get("bookSourceName"), "bookSourceName"),
        "client": redact_text(payload.get("client") or "KUreader", "client")[:80],
        "verified_at": redact_text(payload.get("verified_at") or now, "verified_at"),
        "result": result,
        "stages": clean_stages,
        "notes": redact_text(payload.get("notes"), "notes")[:1000],
        "evidence_ref": validate_evidence_ref(redact_text(payload.get("evidence_ref"), "evidence_ref")),
        "confirmed_by": redact_text(payload.get("confirmed_by") or "", "confirmed_by")[:80],
        "promotion": existing.get("promotion") if existing else None,
    }
    serialized = json.dumps(record, ensure_ascii=False)
    if not assert_no_plaintext_secrets(serialized):
        raise EvidenceError("脱敏断言失败：证据含明文凭据，已拒绝登记")
    return record


def cmd_record(args: argparse.Namespace) -> int:
    store = load_store(Path(args.store))
    if args.payload:
        payload = load_json(Path(args.payload))
        if not isinstance(payload, dict):
            raise EvidenceError("--payload 必须是 JSON 对象")
    else:
        if not args.source:
            raise EvidenceError("请提供 --source 或 --payload")
        payload = {
            "source": load_json(Path(args.source)),
            "client": args.client,
            "result": args.result,
            "stages": args.stages,
            "notes": args.notes,
            "evidence_ref": args.evidence_ref,
            "confirmed_by": args.confirmed_by,
        }
    record = build_evidence(payload, store)
    key = record["identity_key"]
    records = [r for r in store["records"] if not (r.get("identity_key") == key and r.get("rules_hash") == record["rules_hash"])]
    records.append(record)
    store["records"] = sorted(records, key=lambda r: (r["identity_key"], r["rules_hash"]))
    store["updated_at"] = iso_z()
    write_json(Path(args.store), store)
    print(json.dumps({"status": "recorded", "identity_key": key, "rules_hash": record["rules_hash"],
                      "result": record["result"], "store": str(args.store)}, ensure_ascii=False, indent=2))
    return 0


def verify_store(store: dict[str, Any]) -> list[str]:
    issues: list[str] = []
    seen: set[tuple[str, str]] = set()
    for idx, rec in enumerate(store.get("records", [])):
        if not isinstance(rec, dict):
            issues.append(f"记录 #{idx} 不是对象")
            continue
        key, rhash = rec.get("identity_key"), rec.get("rules_hash")
        if not isinstance(key, str) or "|" not in key:
            issues.append(f"记录 #{idx} identity_key 非法")
        if not isinstance(rhash, str) or not rhash.startswith("sha256:"):
            issues.append(f"记录 #{idx} rules_hash 非法")
        pair = (key, rhash)
        if pair in seen:
            issues.append(f"重复证据：{key} @ {rhash}")
        seen.add(pair)
        if rec.get("result") not in VALID_RESULTS:
            issues.append(f"记录 #{idx} result 非法")
        if rec.get("evidence_ref"):
            try:
                validate_evidence_ref(rec["evidence_ref"])
            except EvidenceError as exc:
                issues.append(str(exc))
        if not assert_no_plaintext_secrets(json.dumps(rec, ensure_ascii=False)):
            issues.append(f"记录 #{idx} 含明文凭据")
    return issues


def cmd_verify(args: argparse.Namespace) -> int:
    store = load_store(Path(args.store))
    issues = verify_store(store)
    print(json.dumps({"ok": not issues, "records": len(store["records"]), "issues": issues}, ensure_ascii=False, indent=2))
    return 0 if not issues else 1


def eligible_records(report: dict[str, Any], store: dict[str, Any]) -> list[dict[str, Any]]:
    """返回可人工确认升级的 (report_record, evidence) 列表；仅 REVIEW + pass + 规则指纹一致。"""
    by_key: dict[str, dict[str, Any]] = {}
    for ev in store["records"]:
        if ev.get("result") != "pass":
            continue
        key = ev.get("identity_key")
        # 同一 identity_key 多条 pass 证据时取最新 verified_at
        if key not in by_key or str(ev.get("verified_at") or "") > str(by_key[key].get("verified_at") or ""):
            by_key[key] = ev
    eligible: list[dict[str, Any]] = []
    for rec in report.get("records", []):
        if rec.get("disposition") != "REVIEW":
            continue
        ev = by_key.get(rec.get("identity_key"))
        if ev and ev.get("rules_hash") == rec.get("rules_hash"):
            eligible.append({"identity_key": rec["identity_key"], "rules_hash": rec["rules_hash"],
                             "book_source_name": rec.get("book_source_name"), "evidence": ev})
    return eligible


def cmd_status(args: argparse.Namespace) -> int:
    store = load_store(Path(args.store))
    issues = verify_store(store)
    out: dict[str, Any] = {"store": str(args.store), "records": len(store["records"]),
                           "pass": sum(1 for r in store["records"] if r.get("result") == "pass"),
                           "fail": sum(1 for r in store["records"] if r.get("result") == "fail"),
                           "issues": issues}
    if args.report:
        report = load_json(Path(args.report))
        report_keys = {r.get("identity_key"): r for r in report.get("records", []) if isinstance(r, dict)}
        eligible = eligible_records(report, store)
        stale = [
            {"identity_key": ev["identity_key"], "evidence_rules_hash": ev["rules_hash"],
             "current_rules_hash": report_keys[ev["identity_key"]].get("rules_hash")}
            for ev in store["records"]
            if ev.get("result") == "pass" and ev["identity_key"] in report_keys
            and ev["rules_hash"] != report_keys[ev["identity_key"]].get("rules_hash")
        ]
        out["eligible_for_promotion"] = len(eligible)
        out["stale_due_to_rule_change"] = len(stale)
        out["eligible_samples"] = eligible[:5]
        out["stale_samples"] = stale[:5]
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0 if not issues else 1


def cmd_apply(args: argparse.Namespace) -> int:
    report = load_json(Path(args.report))
    if not isinstance(report, dict) or not isinstance(report.get("records"), list):
        raise EvidenceError("校验报告必须是含 records 数组的对象")
    store = load_store(Path(args.store))
    issues = verify_store(store)
    if issues:
        raise EvidenceError("证据库完整性检查失败：" + "; ".join(issues[:5]))

    eligible = eligible_records(report, store)
    by_key = {e["identity_key"]: e for e in eligible}
    report_hash = hashlib.sha256(Path(args.report).read_bytes()).hexdigest()
    promotions: list[dict[str, Any]] = []
    now = iso_z()
    confirmed_by = args.confirmed_by or "维护者"

    for rec in report["records"]:
        ev = by_key.get(rec.get("identity_key"))
        if not ev:
            continue
        promotions.append({
            "identity_key": rec["identity_key"],
            "book_source_name": rec.get("book_source_name"),
            "rules_hash": rec["rules_hash"],
            "previous_disposition": rec["disposition"],
            "new_disposition": "ENABLE",
            "verdict_unchanged": rec.get("verdict"),
            "client": ev["evidence"]["client"],
            "verified_at": ev["evidence"]["verified_at"],
            "confirmed_by": confirmed_by,
            "evidence_ref": ev["evidence"].get("evidence_ref", ""),
        })
        if args.confirm:
            rec["disposition"] = "ENABLE"
            rec["client_verified"] = True
            rec["client_verified_at"] = ev["evidence"]["verified_at"]
            rec["client_verified_by"] = confirmed_by
            rec["human_explanation"] = "工具判定为待复核（软失败），经客户端实测人工确认可用；工具未自动禁用或伪造 verdict"

    derived = dict(report)
    derived["client_evidence_apply"] = {
        "applied_at": now,
        "source_report_sha256": report_hash,
        "store": str(args.store),
        "eligible_count": len(promotions),
        "promotions_applied": len(promotions) if args.confirm else 0,
        "requires_confirmation": not args.confirm,
        "policy": "仅 REVIEW + pass + rules_hash 一致；首次运行须显式 --confirm；失败证据只记录，绝不自动禁用",
        "promotions": promotions,
    }
    if isinstance(derived.get("audit"), dict):
        notes = derived["audit"].setdefault("notes", [])
        if isinstance(notes, list):
            notes.append(f"客户端实测证据应用：{'已确认升级' if args.confirm else '预览未升级'} {len(promotions)} 条")
    write_json(Path(args.out), derived)

    if args.confirm and promotions:
        audit_path = Path(args.audit)
        audit_path.parent.mkdir(parents=True, exist_ok=True)
        lines = [json.dumps({"at": now, "action": "REVIEW->ENABLE", "report_sha256": report_hash, **p}, ensure_ascii=False) for p in promotions]
        with audit_path.open("a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
        if not assert_no_plaintext_secrets("\n".join(lines)):
            raise EvidenceError("脱敏断言失败：审计日志含明文凭据")
        for item in promotions:
            for ev in store["records"]:
                if ev["identity_key"] == item["identity_key"] and ev["rules_hash"] == item["rules_hash"]:
                    ev["promotion"] = {"status": "promoted", "confirmed_by": confirmed_by, "confirmed_at": now,
                                       "previous_disposition": "REVIEW", "report_sha256": report_hash}
        store["updated_at"] = now
        write_json(Path(args.store), store)

    print(json.dumps({
        "status": "applied" if args.confirm else "preview",
        "eligible": len(promotions),
        "applied": len(promotions) if args.confirm else 0,
        "out": str(args.out),
        "audit": str(args.audit) if (args.confirm and promotions) else None,
    }, ensure_ascii=False, indent=2))
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="客户端实测证据闭环")
    sub = p.add_subparsers(dest="command", required=True)

    rec = sub.add_parser("record", help="登记或更新实测证据")
    rec.add_argument("--source", help="单条书源 JSON 文件")
    rec.add_argument("--payload", help="包含 source 及证据字段的 JSON 文件（Web 入口）")
    rec.add_argument("--client", default="KUreader")
    rec.add_argument("--result", default="pass", choices=sorted(VALID_RESULTS))
    rec.add_argument("--stages", default="{}", help="五列阶段状态 JSON 字符串")
    rec.add_argument("--notes", default="")
    rec.add_argument("--evidence-ref", default="")
    rec.add_argument("--confirmed-by", default="")

    st = sub.add_parser("status", help="查看证据与可升级统计")
    st.add_argument("--report", help="可选：对照校验报告，统计可升级与陈旧项")

    vf = sub.add_parser("verify", help="校验证据库完整性")
    ap = sub.add_parser("apply", help="将证据应用到校验报告")
    ap.add_argument("--report", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--confirm", action="store_true", help="显式确认后才执行 REVIEW→ENABLE 升级")
    ap.add_argument("--confirmed-by", default="维护者")
    ap.add_argument("--audit", default=str(DEFAULT_AUDIT))
    for cmd in (rec, st, vf, ap):
        cmd.add_argument("--store", default=str(DEFAULT_STORE))
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return {
            "record": cmd_record,
            "status": cmd_status,
            "verify": cmd_verify,
            "apply": cmd_apply,
        }[args.command](args)
    except (EvidenceError, OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"错误：{exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
