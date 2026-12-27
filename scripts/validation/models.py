"""数据模型、主键/指纹、脱敏管道与判定矩阵常量（对齐 /workspace/docs/validation-design.md）。"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

TOOL_VERSION = "1.0.0"
SCHEMA_VERSION = 2

VALID_VERDICTS = (
    "valid", "timeout", "unreachable", "auth_required",
    "rule_mismatch", "invalid", "needs_client_test", "unknown",
)
SOFT_VERDICTS = frozenset({"timeout", "unreachable", "auth_required", "needs_client_test", "unknown"})
HARD_VERDICTS = frozenset({"invalid", "rule_mismatch"})
DISPOSITIONS = ("ENABLE", "REVIEW", "QUARANTINE")
RULE_OBJECTS = ("ruleSearch", "ruleBookInfo", "ruleToc", "ruleContent", "ruleExplore")
NUMERIC_FIELDS = ("weight", "lastUpdateTime", "respondTime", "customOrder")
BOOLEAN_FIELDS = ("enabled", "enabledExplore", "enabledCookieJar", "eventListener", "customButton")
HEADER_WHITELIST = ("User-Agent", "Referer", "Accept", "Accept-Language")
REQUIRED_RULE_KEYS = {"ruleSearch": ("bookList",), "ruleToc": ("chapterList",), "ruleContent": ("content",)}
ADVISORY_RULE_KEYS = {"ruleBookInfo": ("name",)}

STATUS_TAG_WORDS = (
    "校验超时", "搜索失效", "发现失效", "搜索目录失效", "发现目录失效",
    "搜索正文失效", "发现正文失效", "已禁用", "待验证", "发现规则为空",
)
SOFT_PRIOR_TAGS = ("校验超时", "待验证", "发现规则为空")

TTL_DAYS = {"valid": 7, "unknown": 1}
SOFT_TTL_DAYS = 3

# 酷阅（CalibreMD3）设置与分组常量（对齐 CheckSourceSettingsGateway.kt / BookSourceCheckRepository.kt）
MIN_TIMEOUT_SECONDS = 1
MAX_TIMEOUT_SECONDS = 300
MIN_TIMEOUT_MILLIS = 1000
MAX_TIMEOUT_MILLIS = 300000
DEFAULT_TIMEOUT_MILLIS = 180000
MIN_THREAD_COUNT = 1
MAX_THREAD_COUNT = 64
DEFAULT_THREAD_COUNT = 8

GROUP_TIMEOUT = "校验超时"
GROUP_JS_INVALID = "js失效"
GROUP_SITE_INVALID = "网站失效"
GROUP_DOMAIN_INVALID = "域名失效"
GROUP_SEARCH_INVALID = "搜索失效"
GROUP_DISCOVERY_INVALID = "发现失效"
GROUP_SEARCH_URL_EMPTY = "搜索链接规则为空"
GROUP_DISCOVERY_URL_EMPTY = "发现规则为空"
TYPE_SEARCH = "搜索"
TYPE_DISCOVERY = "发现"

KUYUE_ERROR_KINDS = (
    "KUYUE_TIMEOUT", "JS_UNOBSERVABLE", "DOMAIN_UNREACHABLE", "SEARCH_URL_EMPTY",
    "DISCOVERY_RULE_EMPTY", "SEARCH_EMPTY", "DISCOVERY_EMPTY", "TOC_EMPTY", "CONTENT_EMPTY",
)
STAGE_COLUMN_STATUSES = ("passed", "failed", "skipped", "needs_client_test", "not_applicable")

SENSITIVE_KEY_PATTERN = re.compile(
    r"(cookie|token|sessionid|sign|x-argus|x-ladon|authorization|openudid|password|api[_-]?key|secret|credential|auth)",
    re.IGNORECASE,
)
# 结构性元数据键名含 token/auth 但不是凭据；仍递归脱敏其值，不整体打码
NON_SENSITIVE_KEY_PATTERN = re.compile(r"^(matched_tokens|token_hits|token_count|token_counts|auth_verdict)$", re.IGNORECASE)
CREDENTIAL_TEXT_PATTERN = re.compile(
    r"(github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|"
    r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|"
    r"(?:cookie|token|sessionid|authorization|password|api[_-]?key|secret|x-argus|x-ladon|openudid)\s*[:=]\s*(?!\*{2,})[A-Za-z0-9._~+/=-]{4,})",
    re.IGNORECASE,
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_z(dt: datetime | None = None) -> str:
    return (dt or utc_now()).astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def canonical_json(value: Any) -> str:
    if value is None or not isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    return "{" + ",".join(
        f"{json.dumps(str(key), ensure_ascii=False)}:{canonical_json(value[key])}"
        for key in sorted(value.keys())
    ) + "}"


def identity_key(source: dict[str, Any]) -> str:
    """主键：保留 # / ## 后缀，避免同根键碰撞误合并。"""
    url = str(source.get("bookSourceUrl") or "").strip().lower()
    return f"{url}|{source.get('bookSourceType')}"


def root_key(url: str) -> str:
    return (url or "").split("#")[0].rstrip("/").lower()


def source_id(key: str) -> str:
    return sha256_hex(key)[:16]


def is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


# 结构性主键与统计字段：不得因键名含 auth/token 或值含 '?' 被误脱敏
STRUCTURAL_KEY_WHITELIST = frozenset({
    "identity_key", "root_key", "source_id", "rules_hash", "generated_at", "checked_at",
    "expires_at", "summary", "lists", "policy", "verdict_counts", "disposition_counts",
    "error_kind_counts", "cache_hits", "total", "audit", "inputs", "input_sha256",
    "stage_matrix", "kuyue_groups", "kuyue_invalid_group_names", "kuyue_respond_time_ms",
    "kuyue_diagnostic_only", "kuyue_settings", "four_stage", "kuyue_group_counts",
    "stage_status_counts", "all_four_pass_count", "entry_branch", "all_four_pass",
    "all_four_pass_reason", "kuyue", "four_stage_pass", "partial_pass", "unavailable",
    "kuyue_group_writeback", "kuyue_write_source_comment", "kuyue_groups_affect_disposition",
    "authoritative",
})


def redact_string(text: str) -> str:
    """fail-closed 凭据掩码；仅替换敏感查询参数的值，不重编码整个 query（保护 identity_key）。"""
    result = CREDENTIAL_TEXT_PATTERN.sub("***", text)
    if "?" in result and ("://" in result or result.startswith("/")):
        def _mask_query(match: re.Match[str]) -> str:
            sep, key, eq, value = match.group(1), match.group(2), match.group(3), match.group(4)
            if SENSITIVE_KEY_PATTERN.search(key):
                return f"{sep}{key}{eq}***"
            return match.group(0)
        result = re.sub(r"([?&])([^=&?#]+)(=)([^&#]*)", _mask_query, result)
    return result


def redact_deep(value: Any) -> Any:
    """fail-closed 递归脱敏：敏感键全量打码，字符串掩码凭据模式；保留主键与统计计数。"""
    if isinstance(value, str):
        stripped = value.strip()
        if (stripped.startswith("{") and stripped.endswith("}")) or (stripped.startswith("[") and stripped.endswith("]")):
            try:
                return json.dumps(redact_deep(json.loads(stripped)), ensure_ascii=False)
            except (ValueError, TypeError):
                return redact_string(value)
        return redact_string(value)
    if isinstance(value, list):
        return [redact_deep(item) for item in value]
    if isinstance(value, dict):
        # 纯数值统计表（如 verdict_counts / error_kind_counts）：键名是分类名而非凭据，原样保留
        if value and all(is_number(item) for item in value.values()):
            return dict(value)
        output: dict[Any, Any] = {}
        for key, item in value.items():
            k = str(key)
            if k in STRUCTURAL_KEY_WHITELIST or NON_SENSITIVE_KEY_PATTERN.match(k):
                output[key] = redact_deep(item)
            elif SENSITIVE_KEY_PATTERN.search(k):
                output[key] = "***"
            else:
                output[key] = redact_deep(item)
        return output
    return value


def redact_url(url: str) -> str:
    if not url:
        return ""
    try:
        from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode
        parts = urlsplit(url)
        netloc = parts.netloc
        if parts.username or parts.password:
            host = parts.hostname or ""
            if parts.port:
                host = f"{host}:{parts.port}"
            netloc = f"***:***@{host}"
        pairs = [(k, "***" if SENSITIVE_KEY_PATTERN.search(k) else v) for k, v in parse_qsl(parts.query, keep_blank_values=True)]
        return redact_string(urlunsplit((parts.scheme, netloc, parts.path, urlencode(pairs), parts.fragment)))
    except ValueError:
        return redact_string(url)


def assert_no_plaintext_secrets(text: str) -> bool:
    """无状态出口断言（Python re 无 lastIndex 语义）。"""
    return CREDENTIAL_TEXT_PATTERN.search(text) is None


def digest_text(text: str, max_len: int = 200) -> str:
    safe = redact_string(str(text or ""))
    return safe[:max_len] + "…" if len(safe) > max_len else safe


def safe_headers(source: dict[str, Any]) -> dict[str, str]:
    raw = source.get("header")
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {
        str(key): redact_string(str(value))
        for key, value in parsed.items()
        if any(name.lower() == str(key).lower() for name in HEADER_WHITELIST) and isinstance(value, str)
    }


def strip_rule_comment(value: str) -> str:
    return re.sub(r"\s+#[^#]*$", "", value).strip()


def rules_hash(source: dict[str, Any]) -> str:
    """与前端 rulesHash 对齐的规范化规则指纹。"""
    normalized: dict[str, Any] = {
        "searchUrl": strip_rule_comment(source.get("searchUrl")) if isinstance(source.get("searchUrl"), str) else "",
        "jsLib": strip_rule_comment(source.get("jsLib")) if isinstance(source.get("jsLib"), str) else "",
        "header_whitelist": safe_headers(source),
    }
    for group in RULE_OBJECTS:
        raw = source.get(group)
        if isinstance(raw, dict):
            normalized[group] = {
                str(key): strip_rule_comment(val) if isinstance(val, str) else ""
                for key, val in raw.items()
            }
        else:
            normalized[group] = {}
    return "sha256:" + sha256_hex(canonical_json(normalized))[:16]


def prior_tags(source: dict[str, Any]) -> list[str]:
    tags: list[str] = []
    for field_name in ("_excludeReason",):
        text = source.get(field_name)
        if isinstance(text, str):
            for word in STATUS_TAG_WORDS:
                if word in text and word not in tags:
                    tags.append(word)
    group = source.get("bookSourceGroup")
    if isinstance(group, str):
        parts = [part.strip() for part in re.split(r"[,，]", group)]
        for word in STATUS_TAG_WORDS:
            if word in parts and word not in tags:
                tags.append(word)
    comment = source.get("bookSourceComment")
    if isinstance(comment, str):
        match = re.search(r"\[原校验状态\]\s*([^\]]+)\]", comment)
        if match:
            for word in STATUS_TAG_WORDS:
                if word in match.group(1) and word not in tags:
                    tags.append(word)
    return tags


def is_adult_or_tool(source: dict[str, Any]) -> bool:
    if isinstance(source.get("_adultOrTool"), bool):
        return source["_adultOrTool"]
    haystack = " ".join(str(source.get(key) or "") for key in ("bookSourceName", "bookSourceGroup", "bookSourceUrl"))
    return bool(re.search(r"(成人|色情|18\+|xxx|porn|adult|ao3|archiveofourown|工具|导航)", haystack, re.IGNORECASE))


def parse_concurrent_rate(value: Any) -> int:
    """解析 Legado concurrentRate（如 "1/1000"）为毫秒间隔，下限 1000ms。"""
    if not isinstance(value, str) or "/" not in value:
        return 1000
    try:
        _, ms = value.split("/", 1)
        return max(1000, int(float(ms.strip())))
    except (ValueError, TypeError):
        return 1000


def is_soft_failure(verdict: str) -> bool:
    return verdict in SOFT_VERDICTS


def kuyue_invalid_group_names(groups: list[str]) -> list[str]:
    """复刻 BookSource.getInvalidGroupNames()：含「失效」或 == 「校验超时」；纯诊断，不参与启停。"""
    return [group for group in groups if ("失效" in group or group == GROUP_TIMEOUT)]


def decide_disposition(verdict: str) -> str:
    if verdict == "valid":
        return "ENABLE"
    if verdict in HARD_VERDICTS:
        return "QUARANTINE"
    return "REVIEW"


def ttl_days(verdict: str) -> int:
    return TTL_DAYS.get(verdict, SOFT_TTL_DAYS)


def explain_verdict(verdict: str, disposition: str) -> str:
    prefix = (
        "未禁用，建议待复核。" if disposition == "REVIEW"
        else "仅产出隔离建议，是否禁用由你确认。" if disposition == "QUARANTINE"
        else "可以导入使用。"
    )
    explanations = {
        "valid": "证据充分，规则在实测中命中。",
        "timeout": "超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。",
        "unreachable": "站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。",
        "auth_required": "站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。",
        "rule_mismatch": "站点能打开，但声明式规则明确 0 命中，可能是站点改版。",
        "invalid": "书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。",
        "needs_client_test": "这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。",
        "unknown": "尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。",
    }
    return explanations.get(verdict, "证据不足，建议待复核。") + prefix


@dataclass
class KuyueSettings:
    """酷阅 CheckSourceSettings 镜像；仅作设置快照与诊断，不写回源对象。"""
    timeout_ms: int = DEFAULT_TIMEOUT_MILLIS
    thread_count: int = DEFAULT_THREAD_COUNT
    write_source_comment: bool = False  # 工具恒关，不写回源
    quick_mode: bool = False
    check_domain: bool = False
    check_search: bool = True
    check_discovery: bool = True
    check_info: bool = True
    check_category: bool = True
    check_content: bool = True

    def normalized(self, max_timeout_ms: int | None = None, max_threads: int | None = None) -> "KuyueSettings":
        upper_ms = min(MAX_TIMEOUT_MILLIS, max_timeout_ms) if max_timeout_ms is not None else MAX_TIMEOUT_MILLIS
        upper_threads = min(MAX_THREAD_COUNT, max_threads) if max_threads is not None else MAX_THREAD_COUNT
        timeout = max(MIN_TIMEOUT_MILLIS, min(int(self.timeout_ms), max(MIN_TIMEOUT_MILLIS, upper_ms)))
        threads = max(MIN_THREAD_COUNT, min(int(self.thread_count), max(MIN_THREAD_COUNT, upper_threads)))
        return KuyueSettings(
            timeout_ms=timeout,
            thread_count=threads,
            write_source_comment=False,
            quick_mode=self.quick_mode,
            check_domain=self.check_domain,
            check_search=self.check_search or not self.check_discovery,
            check_discovery=self.check_discovery,
            check_info=self.check_info,
            check_category=self.check_category,
            check_content=self.check_content,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "timeout_ms": self.timeout_ms,
            "thread_count": self.thread_count,
            "write_source_comment": self.write_source_comment,
            "quick_mode": self.quick_mode,
            "check_domain": self.check_domain,
            "check_search": self.check_search,
            "check_discovery": self.check_discovery,
            "check_info": self.check_info,
            "check_category": self.check_category,
            "check_content": self.check_content,
            "min_timeout_millis": MIN_TIMEOUT_MILLIS,
            "max_timeout_millis": MAX_TIMEOUT_MILLIS,
            "default_timeout_millis": DEFAULT_TIMEOUT_MILLIS,
            "min_thread_count": MIN_THREAD_COUNT,
            "max_thread_count": MAX_THREAD_COUNT,
            "default_thread_count": DEFAULT_THREAD_COUNT,
        }


@dataclass
class StageCell:
    status: str = "skipped"  # passed | failed | skipped | needs_client_test | not_applicable
    error_kind: str | None = None
    kuyue_groups: list[str] = field(default_factory=list)
    latency_ms: int = 0
    evidence_stage: str | None = None
    reason: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "error_kind": self.error_kind,
            "kuyue_groups": list(self.kuyue_groups),
            "latency_ms": int(self.latency_ms),
            "evidence_stage": self.evidence_stage,
            "reason": digest_text(self.reason, 200),
        }


@dataclass
class StageMatrix:
    search: StageCell = field(default_factory=StageCell)
    discovery: StageCell = field(default_factory=StageCell)
    info: StageCell = field(default_factory=StageCell)
    toc: StageCell = field(default_factory=StageCell)
    content: StageCell = field(default_factory=StageCell)
    entry_branch: str | None = None
    all_four_pass: bool = False
    all_four_pass_reason: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "search": self.search.to_dict(),
            "discovery": self.discovery.to_dict(),
            "info": self.info.to_dict(),
            "toc": self.toc.to_dict(),
            "content": self.content.to_dict(),
            "entry_branch": self.entry_branch,
            "all_four_pass": self.all_four_pass,
            "all_four_pass_reason": self.all_four_pass_reason,
        }


@dataclass
class KuyueOutcome:
    matrix: StageMatrix = field(default_factory=StageMatrix)
    kuyue_groups: list[str] = field(default_factory=list)
    kuyue_respond_time_ms: int | None = None
    cancelled: bool = False
    evidence: list[Evidence] = field(default_factory=list)
    diagnostic_only: bool = True


@dataclass
class ProbePolicy:
    workers: int = 6
    timeout: int = 10
    max_retries: int = 2
    min_host_interval_ms: int = 1000
    max_requests: int = 200
    sample: float = 0.05
    exclude_adult: bool = False
    refresh: bool = False
    fail_on_soft: bool = False
    include_manual_disabled: bool = False
    mode: str = "probe"
    four_stage: bool = False
    kuyue_settings: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "workers": self.workers,
            "timeout": self.timeout,
            "max_retries": self.max_retries,
            "min_host_interval_ms": self.min_host_interval_ms,
            "max_requests": self.max_requests,
            "sample": self.sample,
            "exclude_adult": self.exclude_adult,
            "refresh": self.refresh,
            "fail_on_soft": self.fail_on_soft,
            "include_manual_disabled": self.include_manual_disabled,
            "mode": self.mode,
            "four_stage": self.four_stage,
            "kuyue_settings": self.kuyue_settings,
        }


@dataclass
class Evidence:
    stage: str
    checked_at: str = field(default_factory=iso_z)
    latency_ms: int = 0
    http_status: int | None = None
    url: str = ""
    final_url: str = ""
    content_type: str = ""
    body_len: int = 0
    matched_tokens: dict[str, int] = field(default_factory=dict)
    error_kind: str | None = None
    message_digest: str = ""
    raw_excerpt: str = ""

    def to_dict(self) -> dict[str, Any]:
        payload = {
            "stage": self.stage,
            "checked_at": self.checked_at,
            "latency_ms": int(self.latency_ms),
            "http_status": self.http_status,
            "url": redact_url(self.url),
            "final_url": redact_url(self.final_url),
            "content_type": digest_text(self.content_type, 100),
            "body_len": int(self.body_len),
            "matched_tokens": {str(k): int(v) for k, v in self.matched_tokens.items()},
            "error_kind": self.error_kind,
            "message_digest": digest_text(self.message_digest, 200),
            "raw_excerpt": digest_text(self.raw_excerpt, 200),
        }
        assert assert_no_plaintext_secrets(json.dumps(payload, ensure_ascii=False)), "证据脱敏断言失败"
        return payload


@dataclass
class StageResult:
    stage: str
    passed: bool
    verdict: str
    error_kind: str | None = None
    evidence: Evidence | None = None
    duration_ms: int = 0
    skipped: bool = False
    skip_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "stage": self.stage,
            "passed": self.passed,
            "verdict": self.verdict,
            "error_kind": self.error_kind,
            "evidence": self.evidence.to_dict() if self.evidence else None,
            "duration_ms": int(self.duration_ms),
            "skipped": self.skipped,
            "skip_reason": self.skip_reason,
        }


@dataclass
class ValidationRecord:
    source_id: str
    identity_key: str
    root_key: str
    book_source_name: str
    book_source_type: Any
    rules_hash: str
    checked_at: str
    expires_at: str
    latency_ms: int
    http_status: int | None
    verdict: str
    error_kind: str | None
    retry_count: int
    confidence: float
    prior_tags: list[str]
    disposition: str
    stage_results: list[StageResult] = field(default_factory=list)
    evidence: list[Evidence] = field(default_factory=list)
    authoritative: bool = True
    cache_hit: bool = False
    source_origin: str = ""
    human_explanation: str = ""
    suggestion: str = ""
    # 酷阅诊断字段：仅附加，绝不参与 decide_disposition / forbiddenSoftDisable
    stage_matrix: dict[str, Any] | None = None
    kuyue_groups: list[str] = field(default_factory=list)
    kuyue_invalid_group_names: list[str] = field(default_factory=list)
    kuyue_respond_time_ms: int | None = None
    kuyue_diagnostic_only: bool = True

    def to_dict(self) -> dict[str, Any]:
        payload = {
            "source_id": self.source_id,
            "identity_key": self.identity_key,
            "root_key": self.root_key,
            "book_source_name": digest_text(self.book_source_name, 200),
            "book_source_type": self.book_source_type,
            "rules_hash": self.rules_hash,
            "checked_at": self.checked_at,
            "expires_at": self.expires_at,
            "latency_ms": int(self.latency_ms),
            "http_status": self.http_status,
            "verdict": self.verdict,
            "error_kind": self.error_kind,
            "retry_count": int(self.retry_count),
            "confidence": round(float(self.confidence), 2),
            "prior_tags": self.prior_tags,
            "disposition": self.disposition,
            "authoritative": self.authoritative,
            "cache_hit": self.cache_hit,
            "source_origin": self.source_origin,
            "human_explanation": self.human_explanation,
            "suggestion": self.suggestion,
            "stage_results": [stage.to_dict() for stage in self.stage_results],
            "evidence": [item.to_dict() for item in self.evidence],
        }
        if self.stage_matrix is not None:
            payload["stage_matrix"] = self.stage_matrix
            payload["kuyue_groups"] = list(self.kuyue_groups)
            payload["kuyue_invalid_group_names"] = list(self.kuyue_invalid_group_names)
            payload["kuyue_respond_time_ms"] = self.kuyue_respond_time_ms
            payload["kuyue_diagnostic_only"] = self.kuyue_diagnostic_only
        assert assert_no_plaintext_secrets(json.dumps(payload, ensure_ascii=False)), "输出脱敏断言失败"
        return payload
