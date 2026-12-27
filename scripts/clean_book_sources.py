#!/usr/bin/env python3
"""Clean, validate, categorize, optimize and deduplicate Legado/KUreader book sources.

Reads a JSON array of book sources, normalizes field types against the
BookSource.kt contract, strips status tags from ``bookSourceGroup`` into
``bookSourceComment``, preserves user-defined category tags, scrubs personal
credentials, performs two-level deduplication (root key + same-domain rule
fingerprint), and writes seven deliverables plus a Chinese audit report.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

NUMERIC_FIELDS = ("weight", "lastUpdateTime", "respondTime", "customOrder")
BOOLEAN_FIELDS = ("enabled", "enabledExplore", "enabledCookieJar", "eventListener", "customButton")
RULE_FIELDS = ("ruleSearch", "ruleBookInfo", "ruleToc", "ruleContent", "ruleExplore")
STRING_FIELDS = ("bookSourceName", "bookSourceUrl", "bookSourceGroup", "bookSourceComment")
REQUIRED_RULE_KEYS = {"ruleSearch": "bookList", "ruleToc": "chapterList", "ruleContent": "content"}

STATUS_TAGS = frozenset({
    "校验超时", "搜索失效", "待验证", "发现失效", "搜索目录失效", "发现目录失效",
    "搜索正文失效", "发现正文失效", "发现规则为空", "已禁用", "目录失效", "正文失效",
    "不可用", "失效", "已失效", "搜索异常", "发现异常", "待校验",
})
STATUS_PATTERN = re.compile(r"失效|校验超时|待验证|已禁用|不可用|待校验|校验异常")
FAIL_PATTERN = re.compile(r"失效|校验超时|已禁用|不可用|校验异常")

# Multi-level public suffixes relevant for Chinese / Asian hosting providers.
MULTI_SUFFIXES = (
    ".com.cn", ".net.cn", ".org.cn", ".gov.cn", ".edu.cn", ".ac.cn", ".mil.cn", ".co.cn",
    ".com.hk", ".org.hk", ".net.hk", ".com.tw", ".org.tw", ".net.tw",
    ".co.jp", ".or.jp", ".ne.jp", ".ac.jp", ".go.jp",
    ".co.kr", ".or.kr", ".ne.kr", ".co.uk", ".org.uk", ".ac.uk", ".gov.uk", ".me.uk",
    ".com.au", ".net.au", ".org.au", ".edu.au", ".gov.au",
    ".com.sg", ".com.my", ".com.br", ".co.nz", ".co.in", ".co.id", ".co.th",
)
IP_PATTERN = re.compile(r"^\d{1,3}(?:\.\d{1,3}){3}$")

# High-confidence credential patterns. CSRF ``_token=`` params kept in rule
# URLs are not user credentials and are intentionally left intact.
SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str], str], ...] = (
    ("github_pat", re.compile(r"github_pat_[A-Za-z0-9_]{10,}"), "[REDACTED_TOKEN]"),
    ("gh_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "[REDACTED_TOKEN]"),
    ("api_key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}"), "[REDACTED_TOKEN]"),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"), "[REDACTED_TOKEN]"),
    ("bearer", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{10,}"), "Bearer [REDACTED_TOKEN]"),
    (
        "auth_kv",
        re.compile(r'(?i)\b(authorization|access[_-]?token|x-api-key|api[_-]?key)\s*(?::|=)\s*"?([A-Za-z0-9._~+/=-]{8,})"?'),
        lambda m: f"{m.group(1)}: [REDACTED_TOKEN]",
    ),
    (
        "token_kv",
        re.compile(r'(?i)"token"\s*:\s*"[A-Za-z0-9._~+/=-]{8,}"'),
        '"token": "[REDACTED_TOKEN]"',
    ),
)
SENSITIVE_HEADER_KEYS = frozenset({
    "authorization", "access-token", "access_token", "x-api-key", "api-key",
    "apikey", "token", "x-auth-token", "x-access-token", "x-session-token",
})
SENSITIVE_COOKIE_MARKERS = re.compile(
    r"token|bearer|session|device_id|uid=|user_|auth|password|passport|hm_lvt|hm_lpvt|%7c",
    re.I,
)
TRAILING_COOKIE_ID = re.compile(r"=[0-9a-fA-F]{16,}|=\d{8,}")


@dataclass
class Record:
    """A normalized source plus the metadata needed for categorization and dedupe."""

    source: dict[str, Any]
    category: str
    status: set[str] = field(default_factory=set)
    tags: list[str] = field(default_factory=list)
    inherited_tags: list[str] = field(default_factory=list)
    root_dropped: list[dict[str, str]] = field(default_factory=list)
    mirror_dropped: list[dict[str, str]] = field(default_factory=list)
    dropped_status: set[str] = field(default_factory=set)
    root_key: str = ""


@dataclass
class RedactionStats:
    """Aggregated credential-scrubbing statistics."""

    headers_modified: int = 0
    header_keys_removed: Counter[str] = field(default_factory=Counter)
    secret_hits: Counter[str] = field(default_factory=Counter)


def root_key(url: Any) -> str:
    """Return the canonical root key: strip ``#``/``?`` fragments, trailing slash, lowercase."""
    return re.split(r"[#?]", str(url or ""))[0].rstrip("/").lower()


def registrable_domain(url: Any) -> str:
    """Extract the registrable (eTLD+1) domain, handling multi-level suffixes and IPs."""
    host = re.sub(r"^https?://", "", root_key(url)).split("/")[0].split(":")[0].lower()
    if not host or host == "localhost" or IP_PATTERN.fullmatch(host):
        return host
    for suffix in MULTI_SUFFIXES:
        if host.endswith(suffix):
            prefix = host[: -len(suffix)].rstrip(".")
            parts = prefix.split(".")
            return (parts[-1] + suffix) if parts else host
    parts = host.split(".")
    return ".".join(parts[-2:]) if len(parts) > 1 else host


def parse_int(value: Any) -> int:
    """Coerce a numeric field to int; array values use the first element."""
    if isinstance(value, (list, tuple)):
        value = value[0] if value else 0
    if isinstance(value, bool):
        return int(value)
    try:
        return int(float(str(value).strip()))
    except (TypeError, ValueError):
        return 0


def parse_bool(value: Any, default: bool = False) -> bool:
    """Coerce a boolean field to bool, accepting common string representations."""
    if value is None:
        return default
    if isinstance(value, str):
        return value.strip().lower() in ("true", "1", "yes", "on", "y")
    if isinstance(value, (list, tuple)):
        return parse_bool(value[0], default) if value else default
    return bool(value)


def normalize(obj: Any) -> dict[str, Any]:
    """Normalize numeric, boolean, rule and string fields to the BookSource contract."""
    source: dict[str, Any] = dict(obj) if isinstance(obj, dict) else {}
    for key in NUMERIC_FIELDS:
        source[key] = parse_int(source.get(key))
    for key in BOOLEAN_FIELDS:
        default = key in ("enabled", "enabledExplore", "enabledCookieJar")
        source[key] = parse_bool(source.get(key), default)
    for key in RULE_FIELDS:
        value = source.get(key)
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except (ValueError, TypeError):
                value = {}
        source[key] = value if isinstance(value, dict) else {}
    for key in STRING_FIELDS:
        source[key] = str(source.get(key) or "").strip()
    return source


def validate(source: dict[str, Any]) -> list[str]:
    """Validate a normalized source strictly; return a list of human-readable errors."""
    errors: list[str] = []
    if not source.get("bookSourceName"):
        errors.append("bookSourceName 缺失")
    url = source.get("bookSourceUrl", "")
    if not isinstance(url, str) or not (
        url.startswith(("http://", "https://")) or url == "calibre://library"
    ):
        errors.append("bookSourceUrl 非法（须为 http(s) 或 calibre://library）")
    source_type = source.get("bookSourceType")
    if not isinstance(source_type, int) or isinstance(source_type, bool):
        errors.append("bookSourceType 非整数")
    for rule_field, required_key in REQUIRED_RULE_KEYS.items():
        rule = source.get(rule_field)
        if not isinstance(rule, dict):
            errors.append(f"{rule_field} 非 JSON 对象")
            continue
        if not str(rule.get(required_key) or "").strip():
            errors.append(f"缺少 {rule_field}.{required_key}")
    return errors


def is_status_tag(tag: str) -> bool:
    """Return True when a group tag represents a validation/status marker."""
    clean = tag.strip()
    return clean in STATUS_TAGS or bool(STATUS_PATTERN.search(clean))


def is_fail_status(tag: str) -> bool:
    """Return True when a status tag indicates an unusable / failed source."""
    return bool(FAIL_PATTERN.search(tag.strip())) or tag.strip() in {"已禁用", "不可用"}


def categorize(source: dict[str, Any], tags: list[str]) -> str:
    """Assign one primary category from URL, name, comments, type and non-status tags."""
    url = source["bookSourceUrl"].lower()
    name = source["bookSourceName"].lower()
    comment = source["bookSourceComment"].lower()
    if url == "calibre://library" or source.get("bookSourceType") == 8:
        return "内置工具"
    if "成人向" in tags or any(
        word in (name + url + comment)
        for word in ("po18", "rouwen", "rousewu", "成人", "18禁", "情色", "🔞")
    ):
        return "成人向"
    if source.get("bookSourceType") == 2 or any(word in (name + url) for word in ("漫画", "manhua", "comic")):
        return "漫画"
    if source.get("bookSourceType") == 1 or any(
        word in (name + url) for word in ("听书", "有声", "广播剧", "fm")
    ):
        return "有声音频"
    if "正版书城" in tags or any(
        word in url
        for word in ("reader.qq.com", "qidian.com", "zongheng.com", "fanqienovel.com",
                     "jjwxc", "sfacg", "tadu.com", "zhangyue.com", "yuewen.com")
    ):
        return "正版书城"
    if "笔趣阁" in tags or name.startswith("笔趣阁"):
        return "笔趣阁镜像"
    if source.get("bookSourceType") in (3, 4):
        return "文件/视频"
    if any(
        word in url
        for word in ("dict.cn", "pan.baidu.com", "afdian.com", "52pojie.cn",
                     "image.baidu.com", "wiki.biligame.com")
    ):
        return "非书源工具"
    return "综合小说"


def rule_fingerprint(source: dict[str, Any]) -> str:
    """SHA256 of the normalized search URL and search/toc/content rules."""
    blob = json.dumps(
        [source.get("searchUrl"), source.get("ruleSearch"), source.get("ruleToc"), source.get("ruleContent")],
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def quality_score(source: dict[str, Any], status: set[str]) -> tuple[Any, ...]:
    """Preference order: non-failed > enabled > rules > freshness > comment > clean URL > weight."""
    return (
        not any(is_fail_status(tag) for tag in status),
        source["enabled"],
        sum(1 for key in RULE_FIELDS if source[key]),
        source["lastUpdateTime"],
        len(source["bookSourceComment"]),
        "#" not in str(source["bookSourceUrl"]),
        source["weight"],
    )


def redact_text(text: str, stats: RedactionStats | None = None) -> str:
    """Replace high-confidence credential tokens in an arbitrary string."""
    result = text
    for label, pattern, replacement in SECRET_PATTERNS:
        matches = pattern.findall(result)
        if not matches:
            continue
        if stats is not None:
            stats.secret_hits[label] += len(matches)
        result = pattern.sub(replacement, result)
    return result


def sanitize_header(header: Any, stats: RedactionStats) -> str | None:
    """Remove personal credentials from a JSON header or a JS header snippet."""
    if not isinstance(header, str) or not header.strip():
        return None
    original = header
    try:
        parsed = json.loads(header)
    except (ValueError, TypeError):
        parsed = None
    if isinstance(parsed, dict):
        modified = False
        for key in list(parsed):
            key_lower = str(key).strip().lower()
            value = str(parsed[key])
            is_sensitive_key = key_lower in SENSITIVE_HEADER_KEYS
            is_sensitive_cookie = key_lower == "cookie" and bool(
                SENSITIVE_COOKIE_MARKERS.search(value) or TRAILING_COOKIE_ID.search(value)
            )
            if is_sensitive_key or is_sensitive_cookie:
                del parsed[key]
                stats.header_keys_removed[key] += 1
                modified = True
        if modified:
            stats.headers_modified += 1
            if not parsed:
                return None
            return json.dumps(parsed, ensure_ascii=False)
        cleaned = redact_text(original, stats)
        if cleaned != original:
            stats.headers_modified += 1
        return cleaned
    cleaned = redact_text(original, stats)
    if cleaned != original:
        stats.headers_modified += 1
    return cleaned


def scrub_source(source: dict[str, Any], stats: RedactionStats) -> dict[str, Any]:
    """Scrub ``header`` and recursively redact credential tokens in all string fields."""
    if "header" in source:
        cleaned_header = sanitize_header(source["header"], stats)
        if cleaned_header is None:
            source.pop("header", None)
        else:
            source["header"] = cleaned_header

    def walk(value: Any) -> Any:
        if isinstance(value, dict):
            return {key: walk(val) for key, val in value.items()}
        if isinstance(value, list):
            return [walk(item) for item in value]
        if isinstance(value, str):
            return redact_text(value, stats)
        return value

    return {key: walk(val) for key, val in source.items()}


def optimize(record: Record, stats: RedactionStats) -> dict[str, Any]:
    """Finalize URL, group, comment, enabled flags and credential scrubbing."""
    source = dict(record.source)
    source["bookSourceUrl"] = re.split(r"[#?]", str(source["bookSourceUrl"]))[0].rstrip("/")
    preserved = []
    candidates = [tag for tag in re.split(r"[,，]", source["bookSourceGroup"]) if tag.strip()]
    candidates += record.inherited_tags
    for tag in candidates:
        tag = tag.strip()
        if tag and not is_status_tag(tag) and tag not in preserved and tag != record.category:
            preserved.append(tag)
    source["bookSourceGroup"] = ",".join([record.category] + preserved)

    if not source.get("ruleExplore"):
        source.pop("ruleExplore", None)
        source["enabledExplore"] = False

    failed = [tag for tag in record.status if is_fail_status(tag)]
    source["enabled"] = bool(source["enabled"]) and not failed

    comments = source["bookSourceComment"]
    if record.status:
        comments = (comments + "\n" if comments else "") + "[原校验状态] " + ",".join(sorted(record.status))
    dropped_names = [item["name"] for item in record.root_dropped + record.mirror_dropped]
    if dropped_names:
        comments = (
            comments + "\n" if comments else ""
        ) + "[去重合并] " + " / ".join(sorted(set(dropped_names)))
    if record.dropped_status:
        comments = (
            comments + "\n" if comments else ""
        ) + "[合并来源状态] " + ",".join(sorted(record.dropped_status))
    source["bookSourceComment"] = comments

    return scrub_source(source, stats)


def write_json(path: Path, data: Any) -> None:
    """Write UTF-8 JSON with ``ensure_ascii=False``, indent=2 and a trailing newline."""
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def verify_output(
    paths: dict[str, Path],
    categories: dict[str, str],
    expected_counts: dict[str, int],
) -> list[str]:
    """Global cross-file consistency check; return a list of violations."""
    issues: list[str] = []
    cleaned: list[dict[str, Any]] = []
    for name in ("cleaned-all.json", "cleaned-curated.json", "manga-type2.json", "adult-archive.json"):
        path = paths[name]
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            issues.append(f"{name}: 读取/解析失败 {exc}")
            continue
        if not isinstance(data, list):
            issues.append(f"{name}: 顶层不是数组")
            continue
        if name == "cleaned-all.json":
            cleaned = data
        if len(data) != expected_counts[name]:
            issues.append(f"{name}: 数量 {len(data)} != 预期 {expected_counts[name]}")
        keys = [root_key(str(item.get("bookSourceUrl", ""))) for item in data]
        if len(keys) != len(set(keys)):
            issues.append(f"{name}: 存在重复根键")
        for item in data:
            src_name = item.get("bookSourceName", "<unknown>")
            errors = validate(item)
            if errors:
                issues.append(f"{name} / {src_name}: 校验失败 {errors}")
            for key in NUMERIC_FIELDS:
                if not isinstance(item.get(key), int) or isinstance(item.get(key), bool):
                    issues.append(f"{name} / {src_name}: {key} 非整数")
            for key in BOOLEAN_FIELDS:
                if not isinstance(item.get(key), bool):
                    issues.append(f"{name} / {src_name}: {key} 非布尔值")
            for key in RULE_FIELDS:
                if key in item and not isinstance(item[key], dict):
                    issues.append(f"{name} / {src_name}: {key} 非 JSON 对象")
            if "ruleExplore" not in item and item.get("enabledExplore"):
                issues.append(f"{name} / {src_name}: 空 ruleExplore 却启用了 enabledExplore")
            group_tags = [t.strip() for t in re.split(r"[,，]", str(item.get("bookSourceGroup", ""))) if t.strip()]
            if any(is_status_tag(tag) for tag in group_tags):
                issues.append(f"{name} / {src_name}: bookSourceGroup 残留状态标签")
            comment = str(item.get("bookSourceComment", ""))
            if "[原校验状态]" in comment:
                status_line = next(
                    (line for line in comment.splitlines() if line.startswith("[原校验状态]")), ""
                )
                tags = [t.strip() for t in status_line.replace("[原校验状态]", "").split(",") if t.strip()]
                if any(is_fail_status(tag) for tag in tags) and item.get("enabled"):
                    issues.append(f"{name} / {src_name}: 失效状态源未禁用")
            key = root_key(str(item.get("bookSourceUrl", "")))
            expected_cat = categories.get(key)
            if expected_cat and (not group_tags or group_tags[0] != expected_cat):
                issues.append(f"{name} / {src_name}: 主分类与记录不一致")

            def check_secrets(value: Any, loc: str) -> None:
                if isinstance(value, dict):
                    for k, v in value.items():
                        check_secrets(v, f"{loc}.{k}")
                elif isinstance(value, list):
                    for i, v in enumerate(value):
                        check_secrets(v, f"{loc}[{i}]")
                elif isinstance(value, str):
                    for label, pattern, _ in SECRET_PATTERNS:
                        if pattern.search(value):
                            issues.append(f"{name} / {src_name}: {loc} 残留敏感令牌 ({label})")

            check_secrets(item, "source")

    for item in json.loads(paths["manga-type2.json"].read_text(encoding="utf-8")):
        if item.get("bookSourceType") != 2:
            issues.append(f"manga-type2.json / {item.get('bookSourceName')}: bookSourceType != 2")
    for item in json.loads(paths["adult-archive.json"].read_text(encoding="utf-8")):
        cat = categories.get(root_key(str(item.get("bookSourceUrl", ""))))
        if cat != "成人向":
            issues.append(f"adult-archive.json / {item.get('bookSourceName')}: 非成人向分类")
    for item in json.loads(paths["cleaned-curated.json"].read_text(encoding="utf-8")):
        cat = categories.get(root_key(str(item.get("bookSourceUrl", ""))))
        if not item.get("enabled") or cat in ("成人向", "非书源工具"):
            issues.append(f"cleaned-curated.json / {item.get('bookSourceName')}: 不满足精选条件")

    quarantine = json.loads(paths["quarantine-invalid.json"].read_text(encoding="utf-8"))
    if len(quarantine) != expected_counts["quarantine-invalid.json"]:
        issues.append("quarantine-invalid.json: 数量不符")
    dedupe_map = json.loads(paths["dedupe-map.json"].read_text(encoding="utf-8"))
    if len(dedupe_map.get("quarantine", [])) != len(quarantine):
        issues.append("dedupe-map.json: quarantine 明细数量不符")
    if dedupe_map.get("summary", {}).get("cleaned") != len(cleaned):
        issues.append("dedupe-map.json: summary.cleaned 与 cleaned-all.json 不一致")
    return issues


def build_audit_report(
    total_input: int,
    cleaned: list[dict[str, Any]],
    curated: list[dict[str, Any]],
    manga: list[dict[str, Any]],
    adult: list[dict[str, Any]],
    quarantine: list[dict[str, Any]],
    errors: list[dict[str, Any]],
    raw_group_counter: Counter[str],
    raw_status_counter: Counter[str],
    category_counter: Counter[str],
    type_counter: Counter[int],
    root_merges: list[dict[str, Any]],
    mirror_merges: list[dict[str, Any]],
    stats: RedactionStats,
    disabled_by_status: int,
    verified: bool,
    issues: list[str],
) -> str:
    """Compose the Chinese audit report."""
    root_dropped_count = sum(len(item["dropped_names"]) for item in root_merges)
    lines: list[str] = [
        "# Legado/KUreader 书源整理审计报告",
        "",
        "## 一、输入与产出",
        "",
        f"- 输入文件：`/root/uploads/1798353635673770049-bookSource.json`（只读，共 {total_input} 条）",
        f"- `cleaned-all.json`：{len(cleaned)} 条（全部通过校验、完成去重与脱敏）",
        f"- `cleaned-curated.json`：{len(curated)} 条（enabled=true 且非成人向、非「非书源工具」）",
        f"- `manga-type2.json`：{len(manga)} 条（bookSourceType=2，对齐仓库默认校验器 `--expected-type 2`）",
        f"- `adult-archive.json`：{len(adult)} 条（成人向归档）",
        f"- `quarantine-invalid.json`：{len(quarantine)} 条（校验失败原始书源隔离）",
        f"- `dedupe-map.json`：合并与隔离明细",
        "",
        "数量核验：输入 = 清洗输出 + 去重合并删除 + 隔离；"
        f"{total_input} = {len(cleaned)} + {root_dropped_count + len(mirror_merges)} + {len(quarantine)}",
        "",
        "## 二、分类分布",
        "",
        "最终主分类（按数量降序）：",
        "",
        "| 主分类 | 数量 |",
        "| --- | ---: |",
    ]
    for cat, count in category_counter.most_common():
        lines.append(f"| {cat} | {count} |")
    lines += [
        "",
        "清洗后 `bookSourceType` 分布：" + "、".join(f"{k}={v}" for k, v in sorted(type_counter.items())),
        "",
        "原始分组标签分布（含状态污染标签）：" + "、".join(
            f"{k}({v})" for k, v in raw_group_counter.most_common()
        ),
        "",
        "## 三、失效状态标签剥离统计",
        "",
        f"- 共剥离状态标签 {sum(raw_status_counter.values())} 处，涉及 {sum(1 for s in cleaned if '[原校验状态]' in s['bookSourceComment'])} 条保留书源；"
        "原状态转记至 `bookSourceComment` 的 `[原校验状态]`，原有非状态分类标签全部保留并与主分类合并（主分类在前）。",
        f"- 因含失效/超时/禁用类状态被置 `enabled=false` 的书源：{disabled_by_status} 条（仍保留在 `cleaned-all.json` 供人工复核）。",
        "",
        "| 状态标签 | 剥离次数 |",
        "| --- | ---: |",
    ]
    for tag, count in raw_status_counter.most_common():
        lines.append(f"| {tag} | {count} |")
    lines += [
        "",
        "## 四、去重统计",
        "",
        f"- 根键去重（去 `#`/`?`、去尾斜杠、小写）：{len(root_merges)} 组重复，合并删除 {root_dropped_count} 条；按评分择优顺序"
        "（非失效状态 > enabled > 规则完整性 > lastUpdateTime > 评论长度 > URL 不含 `#` > weight）保留最优源，"
        "被合并源名称记入 `[去重合并]` 注释。",
        f"- 同注册域 + 规则指纹（searchUrl + ruleSearch + ruleToc + ruleContent 规范化 JSON SHA256）镜像合并：{len(mirror_merges)} 条。",
        "",
        "### 根键合并摘要（前 20 条）",
        "",
    ]
    for item in root_merges[:20]:
        lines.append(f"- `{item['root_key']}`：保留「{item['kept_name']}」 ← 合并 " + "、".join(item["dropped_names"]))
    if not root_merges:
        lines.append("- 无")
    lines += ["", "### 同域镜像合并摘要（前 20 条）", ""]
    for item in mirror_merges[:20]:
        lines.append(
            f"- `{item['registrable_domain']}`：保留「{item['kept_name']}」（{item['kept_url']}） ← 合并 "
            + item["dropped_name"]
        )
    if not mirror_merges:
        lines.append("- 无")
    lines += [
        "",
        "## 五、脱敏与规范化统计",
        "",
        f"- 清理含个人凭据的 `header`：{stats.headers_modified} 条；删除敏感头键 {sum(stats.header_keys_removed.values())} 个"
        + (
            "（" + "、".join(f"{k}×{v}" for k, v in stats.header_keys_removed.most_common()) + "）"
            if stats.header_keys_removed else ""
        ),
        f"- 全字段字符串令牌扫描脱敏：{sum(stats.secret_hits.values())} 处"
        + (
            "（" + "、".join(f"{k}×{v}" for k, v in stats.secret_hits.most_common()) + "）"
            if stats.secret_hits else ""
        ),
        "- 规范化：数值字段统一为 JSON int，布尔字段统一为 JSON bool，规则字段统一为 JSON 对象；"
        "空 `ruleExplore` 移除并置 `enabledExplore=false`；`bookSourceUrl` 去除 `#` 注解与尾斜杠。",
        "",
        "## 六、隔离明细摘要",
        "",
    ]
    if errors:
        for err in errors[:30]:
            lines.append(f"- #{err['index']} 「{err['name']}」（{err['url']}）：" + "；".join(err["errors"]))
    else:
        lines.append("- 无校验失败书源")
    lines += [
        "",
        "## 七、已知风险",
        "",
        "1. 失效状态标签仅依据原始 `bookSourceGroup` 判定，转记至 `[原校验状态]` 后未对书源发起在线复验；"
        "被禁用源需人工确认或使用 Legado 校验后决定是否重新启用。",
        "2. 规则 URL 中用于站点请求的 `_token=...` CSRF 参数属于书源运行所需公开参数，并非用户个人凭据，"
        "为避免破坏规则未做脱敏；`header` 中的 Authorization/token/Cookie 凭据已清理，部分依赖登录态的源可能需重新配置。",
        "3. 同域镜像合并要求规则指纹完全一致，仅域名相同但规则有差异的源保留，可能存在少量同质源。",
        "4. `bookSourceType` 未知的源按原值保留；漫画子集仅包含 `bookSourceType=2` 的书源。",
        "",
        "## 八、全局一致性审查",
        "",
        "检查项：输出根键唯一、无状态标签残留、必需规则键完整、数值/布尔/规则类型契约合规、"
        "失效状态源已禁用、`enabledExplore` 一致、无敏感令牌残留、子集与计数一致。",
        "",
        f"**IS_PASS: {'YES' if verified else 'NO'}**",
    ]
    if issues:
        lines += ["", "发现的问题：", ""] + [f"- {issue}" for issue in issues]
    return "\n".join(lines) + "\n"


def main() -> None:
    """Execute the full cleaning, deduplication, output and self-verification pipeline."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="Path to the raw book source JSON array")
    parser.add_argument("--out", required=True, help="Output directory for deliverables")
    args = parser.parse_args()

    raw = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    items: list[Any] = raw if isinstance(raw, list) else [raw]
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    errors: list[dict[str, Any]] = []
    records: dict[str, Record] = {}
    raw_group_counter: Counter[str] = Counter()
    raw_status_counter: Counter[str] = Counter()
    pre_dedupe_category: Counter[str] = Counter()

    for index, obj in enumerate(items, 1):
        normalized = normalize(obj)
        tags = [tag.strip() for tag in re.split(r"[,，]", normalized["bookSourceGroup"]) if tag.strip()]
        for tag in tags:
            raw_group_counter[tag] += 1
        status = {tag for tag in tags if is_status_tag(tag)}
        for tag in status:
            raw_status_counter[tag] += 1
        non_status_tags = [tag for tag in tags if tag not in status]
        category = categorize(normalized, non_status_tags)
        validation_errors = validate(normalized)
        if validation_errors:
            errors.append({
                "index": index,
                "name": normalized["bookSourceName"] or str(obj.get("bookSourceName") or ""),
                "url": normalized["bookSourceUrl"] or str(obj.get("bookSourceUrl") or ""),
                "errors": validation_errors,
            })
            continue
        pre_dedupe_category[category] += 1
        key = root_key(normalized["bookSourceUrl"])
        candidate = Record(source=normalized, category=category, status=status,
                           tags=non_status_tags, root_key=key)
        existing = records.get(key)
        if existing is None:
            records[key] = candidate
        else:
            if quality_score(candidate.source, candidate.status) > quality_score(existing.source, existing.status):
                candidate.root_dropped.extend(existing.root_dropped)
                candidate.root_dropped.append({"name": existing.source["bookSourceName"], "url": existing.source["bookSourceUrl"]})
                candidate.inherited_tags.extend(existing.tags + existing.inherited_tags)
                candidate.dropped_status.update(existing.status)
                records[key] = candidate
            else:
                existing.root_dropped.append({"name": candidate.source["bookSourceName"], "url": candidate.source["bookSourceUrl"]})
                existing.inherited_tags.extend(candidate.tags + candidate.inherited_tags)
                existing.dropped_status.update(candidate.status)

    # Level 2: identical registrable domain + identical rule fingerprint.
    by_domain: dict[str, list[str]] = defaultdict(list)
    for key, rec in records.items():
        by_domain[registrable_domain(rec.source["bookSourceUrl"])].append(key)

    mirror_merges: list[dict[str, Any]] = []
    for domain, keys in by_domain.items():
        if len(keys) < 2 or not domain:
            continue
        by_fingerprint: dict[str, list[str]] = defaultdict(list)
        for key in keys:
            by_fingerprint[rule_fingerprint(records[key].source)].append(key)
        for digest, group in by_fingerprint.items():
            if len(group) < 2:
                continue
            winner = max(group, key=lambda k: quality_score(records[k].source, records[k].status))
            for loser in group:
                if loser == winner:
                    continue
                loser_rec = records[loser]
                winner_rec = records[winner]
                mirror_merges.append({
                    "registrable_domain": domain,
                    "fingerprint": digest,
                    "kept_name": winner_rec.source["bookSourceName"],
                    "kept_url": winner_rec.source["bookSourceUrl"],
                    "dropped_name": loser_rec.source["bookSourceName"],
                    "dropped_url": loser_rec.source["bookSourceUrl"],
                })
                winner_rec.root_dropped.extend(loser_rec.root_dropped)
                winner_rec.mirror_dropped.append({
                    "name": loser_rec.source["bookSourceName"],
                    "url": loser_rec.source["bookSourceUrl"],
                })
                winner_rec.inherited_tags.extend(loser_rec.tags + loser_rec.inherited_tags)
                winner_rec.dropped_status.update(loser_rec.status)
                del records[loser]

    root_merges: list[dict[str, Any]] = [
        {
            "root_key": rec.root_key,
            "kept_name": rec.source["bookSourceName"],
            "kept_url": rec.source["bookSourceUrl"],
            "dropped_names": sorted({item["name"] for item in rec.root_dropped}),
            "dropped_urls": sorted({item["url"] for item in rec.root_dropped}),
            "dropped_status": sorted(rec.dropped_status),
        }
        for rec in records.values()
        if rec.root_dropped
    ]

    stats = RedactionStats()
    cleaned = [optimize(rec, stats) for rec in records.values()]
    cleaned.sort(key=lambda s: (s["bookSourceGroup"], -s["weight"], -s["lastUpdateTime"], s["bookSourceName"]))

    categories: dict[str, str] = {rec.root_key: rec.category for rec in records.values()}
    curated = [
        s for s in cleaned
        if s["enabled"] and categories.get(root_key(s["bookSourceUrl"])) not in ("成人向", "非书源工具")
    ]
    manga = [s for s in cleaned if s.get("bookSourceType") == 2]
    adult = [s for s in cleaned if categories.get(root_key(s["bookSourceUrl"])) == "成人向"]
    quarantine = [items[err["index"] - 1] for err in errors]

    category_counter = Counter(categories.get(root_key(s["bookSourceUrl"]), "未知") for s in cleaned)
    type_counter = Counter(s.get("bookSourceType") for s in cleaned)
    disabled_by_status = sum(
        1 for s in cleaned if "[原校验状态]" in s["bookSourceComment"] and not s["enabled"]
    )

    paths = {
        name: out / name
        for name in (
            "cleaned-all.json", "cleaned-curated.json", "manga-type2.json",
            "adult-archive.json", "quarantine-invalid.json", "dedupe-map.json", "audit-report.md",
        )
    }
    write_json(paths["cleaned-all.json"], cleaned)
    write_json(paths["cleaned-curated.json"], curated)
    write_json(paths["manga-type2.json"], manga)
    write_json(paths["adult-archive.json"], adult)
    write_json(paths["quarantine-invalid.json"], quarantine)
    write_json(paths["dedupe-map.json"], {
        "summary": {
            "input": len(items),
            "valid": len(items) - len(errors),
            "cleaned": len(cleaned),
            "curated": len(curated),
            "manga_type2": len(manga),
            "adult": len(adult),
            "quarantine": len(errors),
            "root_key_merge_groups": len(root_merges),
            "root_key_merges": sum(len(item["dropped_names"]) for item in root_merges),
            "mirror_merges": len(mirror_merges),
        },
        "root_key_merges": root_merges,
        "mirror_merges": mirror_merges,
        "quarantine": errors,
    })

    expected_counts = {
        "cleaned-all.json": len(cleaned),
        "cleaned-curated.json": len(curated),
        "manga-type2.json": len(manga),
        "adult-archive.json": len(adult),
        "quarantine-invalid.json": len(quarantine),
    }
    issues = verify_output(paths, categories, expected_counts)
    report = build_audit_report(
        total_input=len(items),
        cleaned=cleaned, curated=curated, manga=manga, adult=adult,
        quarantine=quarantine, errors=errors,
        raw_group_counter=raw_group_counter, raw_status_counter=raw_status_counter,
        category_counter=category_counter, type_counter=type_counter,
        root_merges=root_merges, mirror_merges=mirror_merges, stats=stats,
        disabled_by_status=disabled_by_status, verified=not issues, issues=issues,
    )
    paths["audit-report.md"].write_text(report, encoding="utf-8")

    print(f"输入={len(items)} 清洗={len(cleaned)} 精选={len(curated)} 漫画={len(manga)} "
          f"成人向={len(adult)} 隔离={len(errors)} 根键合并={len(root_merges)} 镜像合并={len(mirror_merges)}")
    print(f"脱敏: header={stats.headers_modified} 头键={sum(stats.header_keys_removed.values())} "
          f"令牌={sum(stats.secret_hits.values())}")
    print("IS_PASS: " + ("YES" if not issues else "NO"))
    for issue in issues[:20]:
        print("  ISSUE:", issue)
    if issues:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
