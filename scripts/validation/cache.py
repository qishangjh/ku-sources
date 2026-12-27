"""TTL 增量缓存（.runtime/cache/validation.jsonl），按 identity_key + rules_hash + 策略指纹失效。"""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any

from .models import ProbePolicy, SCHEMA_VERSION, canonical_json, utc_now

STUDIO_ROOT = Path(__file__).resolve().parent.parent.parent
CACHE_DIR = STUDIO_ROOT / ".runtime" / "cache"
CACHE_FILE = CACHE_DIR / "validation.jsonl"
MAX_CACHE_BYTES = 10 * 1024 * 1024
MAX_ROTATIONS = 3


def policy_fingerprint(policy: ProbePolicy) -> str:
    """影响结论的策略参数指纹：不同 timeout / max_retries / mode / 抽检比例不得复用旧结论。"""
    effective = {
        "mode": policy.mode,
        "timeout": policy.timeout,
        "max_retries": policy.max_retries,
        "min_host_interval_ms": policy.min_host_interval_ms,
        "max_requests": policy.max_requests,
        "sample": policy.sample,
        "four_stage": policy.four_stage,
        "kuyue_settings": policy.kuyue_settings or {},
    }
    return "sha256:" + hashlib.sha256(canonical_json(effective).encode("utf-8")).hexdigest()[:16]


def _parse_iso(value: str) -> datetime | None:
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None


def load_cached(identity_key: str, rules_hash: str, policy: ProbePolicy) -> dict[str, Any] | None:
    """读取同 identity_key + rules_hash + 策略指纹的最新未过期记录；--refresh 直接跳过。"""
    if policy.refresh or not CACHE_FILE.is_file():
        return None
    now = utc_now()
    fingerprint = policy_fingerprint(policy)
    try:
        lines = CACHE_FILE.read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in reversed(lines):
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if entry.get("schema_version") != SCHEMA_VERSION:
            continue
        if entry.get("identity_key") != identity_key or entry.get("rules_hash") != rules_hash:
            continue
        if entry.get("policy_fingerprint") != fingerprint:
            continue
        if entry.get("mode") not in (None, policy.mode):
            continue
        expires = _parse_iso(str(entry.get("expires_at") or ""))
        if expires is None or expires <= now:
            return None
        return entry.get("record")
    return None


def _rotate_if_needed() -> None:
    """超过 10MB 轮转为时间戳归档，最多保留 3 份，避免无限增长。"""
    if not CACHE_FILE.is_file() or CACHE_FILE.stat().st_size < MAX_CACHE_BYTES:
        return
    stamp = utc_now().strftime("%Y%m%dT%H%M%SZ")
    archive = CACHE_DIR / f"validation.{stamp}.jsonl"
    os.replace(CACHE_FILE, archive)
    archives = sorted(CACHE_DIR.glob("validation.*.jsonl"), reverse=True)
    for stale in archives[MAX_ROTATIONS:]:
        stale.unlink(missing_ok=True)


def save_cached(record: dict[str, Any], policy: ProbePolicy) -> None:
    """追加写 JSONL，保留历史供审计；绝不写入 sources/。"""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    _rotate_if_needed()
    line = json.dumps(
        {
            "schema_version": SCHEMA_VERSION,
            "mode": policy.mode,
            "policy_fingerprint": policy_fingerprint(policy),
            "identity_key": record.get("identity_key"),
            "rules_hash": record.get("rules_hash"),
            "expires_at": record.get("expires_at"),
            "record": record,
        },
        ensure_ascii=False,
    ) + "\n"
    with CACHE_FILE.open("a", encoding="utf-8") as handle:
        handle.write(line)
        handle.flush()
        os.fsync(handle.fileno())
