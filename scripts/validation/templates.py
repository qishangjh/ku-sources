"""S0 契约校验、S2 规则静态分析与 11 行判定矩阵（对齐前端 src/lib/engine.ts）。"""
from __future__ import annotations

import json
import re
from datetime import timedelta
from typing import Any

from .models import (
    ADVISORY_RULE_KEYS,
    BOOLEAN_FIELDS,
    HEADER_WHITELIST,
    NUMERIC_FIELDS,
    REQUIRED_RULE_KEYS,
    RULE_OBJECTS,
    ProbePolicy,
    StageResult,
    ValidationRecord,
    identity_key,
    is_number,
    iso_z,
    kuyue_invalid_group_names,
    parse_concurrent_rate,
    prior_tags,
    redact_string,
    root_key,
    rules_hash,
    source_id,
    ttl_days,
    decide_disposition,
    explain_verdict,
)


def validate_s0(source: Any, expected_type: int | None = None) -> list[dict[str, str]]:
    """与 scripts/validate_json.py 完全对齐的 S0 契约校验（跳过 expected_type<=0）。"""
    issues: list[dict[str, str]] = []

    def add(path: str, code: str, message: str, why: str, fix: str) -> None:
        issues.append({"path": path, "code": code, "human_message": message, "why": why, "fix_suggestion": fix})

    if not isinstance(source, dict):
        add("$", "NOT_OBJECT", "这一条不是合法的书源对象", "每条书源必须是 JSON 对象。", "请检查是否粘贴了完整的单条 JSON。")
        return issues
    name = source.get("bookSourceName")
    if not isinstance(name, str) or not name.strip():
        add("bookSourceName", "REQUIRED_NAME", "书源名称没填或不是文字", "客户端导入时必须有名称。", "填一个好记的名字。")
    url = source.get("bookSourceUrl")
    if not isinstance(url, str) or not url.strip():
        add("bookSourceUrl", "REQUIRED_URL", "站点首页地址没填", "客户端需要知道去哪个网站找书。", "填写 http:// 或 https:// 开头的站点首页。")
    elif not url.startswith(("http://", "https://")):
        add("bookSourceUrl", "INVALID_URL", "站点地址必须以 http:// 或 https:// 开头", "客户端只认识完整网址。", "补全协议头。")
    source_type = source.get("bookSourceType")
    if not isinstance(source_type, int) or isinstance(source_type, bool):
        add("bookSourceType", "FIELD_TYPE", "书源类型必须是数字（0 文字 / 2 漫画 / 3 音频）", "客户端按数字区分小说、漫画与音频。", "点选正确类型。")
    elif expected_type is not None and expected_type > 0 and source_type != expected_type:
        add("bookSourceType", "TYPE_MISMATCH", f"书源类型是 {source_type}，期望 {expected_type}", "目标文件只收纳对应类型。", "改选正确类型或目标分类。")
    for field in NUMERIC_FIELDS:
        value = source.get(field)
        if value is None:
            if field == "weight":
                add(field, "REQUIRED_KEY", "缺少 weight（权重）数字字段", "客户端导入要求 weight 是数字。", "使用一键修复补为 0。")
            continue
        if not is_number(value):
            add(field, "FIELD_TYPE", f"「{field}」不是数字，会导致 Gson 反序列化报错", "字段类型不对会导致客户端导入失败；这不是站点失效。", "使用「数值/布尔类型修复」。")
    for field in BOOLEAN_FIELDS:
        value = source.get(field)
        if value is not None and not isinstance(value, bool):
            add(field, "FIELD_TYPE", f"「{field}」必须是布尔值", "客户端要求 true 或 false。", "使用「数值/布尔类型修复」。")
    for group in RULE_OBJECTS:
        rule = source.get(group)
        if rule is None:
            continue
        if not isinstance(rule, dict):
            add(group, "FIELD_TYPE", f"「{group}」必须是规则对象", "客户端按规则组读取抓取方式。", "使用模板补全该规则组。")
            continue
        for key in list(REQUIRED_RULE_KEYS.get(group, ())) + list(ADVISORY_RULE_KEYS.get(group, ())):
            sub = rule.get(key)
            if sub is not None and not isinstance(sub, str):
                add(f"{group}.{key}", "FIELD_TYPE", f"「{group}.{key}」必须是字符串", "规则表达式应为字符串。", "把该字段改为文字或重新用模板生成。")
    for group, keys in REQUIRED_RULE_KEYS.items():
        rule = source.get(group)
        if not isinstance(rule, dict):
            add(group, "REQUIRED_KEY", f"缺少必需规则组「{group}」", "没有这组规则客户端无法完成抓取。", "用制作向导模板补全该组规则。")
            continue
        for key in keys:
            sub = rule.get(key)
            if not isinstance(sub, str) or not sub.strip():
                add(f"{group}.{key}", "REQUIRED_KEY", f"缺少必需规则「{group}.{key}」", "客户端靠它定位搜索结果、章节列表或正文。", "用模板点选/填空补全。")
    for group, keys in ADVISORY_RULE_KEYS.items():
        rule = source.get(group)
        if not isinstance(rule, dict):
            add(group, "REQUIRED_KEY", f"缺少规则对象「{group}」", "客户端按规则组读取详情页信息。", "用模板点选补全该组规则。")
            continue
        for key in keys:
            sub = rule.get(key)
            if not isinstance(sub, str) or not sub.strip():
                add(f"{group}.{key}", "ADVISORY", f"建议补全「{group}.{key}」（详情页书名规则）", "没有它详情页书名可能显示不准。", "可在模板里补上详情页书名选择器。")
    return issues


def classify_rule(expr: str) -> str:
    value = (expr or "").strip()
    if not value:
        return "CSS"
    has_js_inline = value.startswith("@js:")
    has_js_block = bool(re.search(r"<js>|@js:", value, re.IGNORECASE)) and not has_js_inline
    has_js_webview = value.startswith("@webjs:")
    js_count = sum(1 for flag in (has_js_inline, has_js_block, has_js_webview) if flag)
    is_jsonpath = value.startswith("$")
    is_xpath = value.startswith("/")
    is_css = not is_jsonpath and not is_xpath and not has_js_inline and not has_js_block and not has_js_webview
    declarative_count = sum(1 for flag in (is_jsonpath, is_xpath, is_css) if flag)
    if js_count > 0 and declarative_count > 0:
        return "COMPOSITE"
    if has_js_inline:
        return "JS_INLINE"
    if has_js_webview:
        return "JS_WEBVIEW"
    if has_js_block:
        return "JS_BLOCK"
    if is_jsonpath:
        return "JSONPATH"
    if is_xpath:
        return "XPATH"
    return "CSS"


def is_script_rule(expr: str) -> bool:
    return classify_rule(expr) in ("JS_INLINE", "JS_BLOCK", "JS_WEBVIEW", "COMPOSITE")


def extract_css_tokens(rule: str) -> list[str]:
    tokens: list[str] = []
    for match in re.finditer(r"(?:class|id)\.([A-Za-z0-9_-]+)|([.#][A-Za-z0-9_-]+)", rule or ""):
        token = match.group(1) or match.group(2) or ""
        if token and token not in tokens:
            tokens.append(token)
    return tokens


def eval_page_expression(expr: str, page: int = 1) -> float | None:
    """仅支持数字、page、+ - * / 与括号的安全求值，无 eval。"""
    cleaned = re.sub(r"\bpage\b", str(page), expr.strip(), flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", "", cleaned)
    if not cleaned or not re.fullmatch(r"[0-9+\-*/().]+", cleaned):
        return None
    tokens = re.findall(r"[0-9.]+|[+\-*/()]", cleaned)
    pos = 0

    def parse_number() -> float | None:
        nonlocal pos
        if pos >= len(tokens) or not re.fullmatch(r"[0-9.]+", tokens[pos]):
            return None
        value = tokens[pos]
        pos += 1
        try:
            return float(value)
        except ValueError:
            return None

    def parse_factor() -> float | None:
        nonlocal pos
        if pos < len(tokens) and tokens[pos] == "(":
            pos += 1
            inner = parse_expr()
            if inner is None or pos >= len(tokens) or tokens[pos] != ")":
                return None
            pos += 1
            return inner
        return parse_number()

    def parse_term() -> float | None:
        nonlocal pos
        left = parse_factor()
        if left is None:
            return None
        while pos < len(tokens) and tokens[pos] in ("*", "/"):
            op = tokens[pos]
            pos += 1
            right = parse_factor()
            if right is None:
                return None
            if op == "/" and right == 0:
                return None
            left = left * right if op == "*" else left / right
        return left

    def parse_expr() -> float | None:
        nonlocal pos
        left = parse_term()
        if left is None:
            return None
        while pos < len(tokens) and tokens[pos] in ("+", "-"):
            op = tokens[pos]
            pos += 1
            right = parse_term()
            if right is None:
                return None
            left = left + right if op == "+" else left - right
        return left

    result = parse_expr()
    return result if pos == len(tokens) and result is not None else None


def parse_search_url(expr: str, base_url: str, keyword: str = "abc123", page: int = 1) -> dict[str, Any]:
    """解析 searchUrl 模板，返回 RequestTemplate（绝不执行脚本）。"""
    fallback = {
        "url": "", "method": "GET", "body": "", "headers": {},
        "placeholders": [], "blocking_reason": "", "interval_ms": 1000,
    }
    raw = (expr or "").strip()
    if not raw:
        return {**fallback, "blocking_reason": "还没有填写搜索地址模板"}
    if re.search(r"@js:|@webjs:|<js>", raw, re.IGNORECASE):
        return {**fallback, "blocking_reason": "搜索地址使用脚本式规则，工具不能代跑，请在客户端实测"}
    url_part = raw
    method = "GET"
    body = ""
    headers: dict[str, str] = {}
    option_match = re.search(r",\s*(\{[^{}]*\})\s*$", raw)
    if option_match:
        try:
            options = json.loads(option_match.group(1))
            if not isinstance(options, dict):
                raise ValueError("options not dict")
            url_part = raw[:option_match.start()].strip()
            if isinstance(options.get("method"), str):
                method = options["method"].upper()
            if isinstance(options.get("body"), str):
                body = options["body"]
            raw_headers = options.get("headers")
            if isinstance(raw_headers, dict):
                for key, value in raw_headers.items():
                    if any(name.lower() == str(key).lower() for name in HEADER_WHITELIST) and isinstance(value, str):
                        headers[str(key)] = redact_string(value)
        except (ValueError, TypeError):
            return {**fallback, "blocking_reason": "搜索地址尾部选项块不是合法 JSON"}
    placeholders = [match.strip() for match in re.findall(r"\{\{([^}]+)\}\}", url_part)]
    if "key" not in placeholders:
        return {
            **fallback, "url": redact_string(url_part), "method": method, "placeholders": placeholders,
            "blocking_reason": "搜索地址缺少 {{key}} 占位符，客户端无法把书名填进网址",
        }
    unresolved: list[str] = []

    def substitute(text: str) -> str:
        def repl(match: re.Match[str]) -> str:
            raw_expr = match.group(1).strip()
            low = raw_expr.lower()
            if low == "key":
                from urllib.parse import quote
                return quote(keyword, safe="")
            if low == "page":
                return str(page)
            if low == "page-1":
                return str(page - 1)
            value = eval_page_expression(raw_expr, page)
            if value is not None:
                return str(int(value)) if value.is_integer() else str(value)
            unresolved.append(raw_expr)
            return "***"
        return re.sub(r"\{\{([^}]+)\}\}", repl, text)

    substituted_url = substitute(url_part)
    substituted_body = substitute(body)
    if unresolved:
        return {
            **fallback, "url": redact_string(substituted_url), "method": method,
            "body": substituted_body, "headers": headers, "placeholders": placeholders,
            "blocking_reason": f"搜索地址含无法解析的占位符 {{{{'、'.join(unresolved)}}}}，工具不执行脚本，请在客户端实测",
        }
    try:
        from urllib.parse import urljoin
        base = base_url if base_url.startswith("http") else "https://example.com/"
        resolved = urljoin(base, substituted_url)
    except ValueError:
        return {
            **fallback, "url": redact_string(substituted_url), "method": method,
            "body": substituted_body, "headers": headers, "placeholders": placeholders,
            "blocking_reason": "搜索地址不是合法 URL",
        }
    return {
        "url": resolved, "method": method, "body": substituted_body,
        "headers": headers, "placeholders": placeholders, "blocking_reason": "",
        "interval_ms": 1000,
    }


def analyze_s2(source: dict[str, Any]) -> dict[str, Any]:
    """S2 规则静态分析：分类、模板解析、指纹、先验标签、needs_client_test。"""
    rule_kinds: dict[str, str] = {}
    syntax_issues: list[str] = []
    needs_client_test = False
    for group in RULE_OBJECTS:
        raw = source.get(group)
        if not isinstance(raw, dict):
            continue
        for key, value in raw.items():
            expr = value if isinstance(value, str) else ""
            kind = classify_rule(expr)
            rule_kinds[f"{group}.{key}"] = kind
            if is_script_rule(expr):
                needs_client_test = True
    if str(source.get("jsLib") or "").strip() or str(source.get("loginUrl") or "").strip():
        needs_client_test = True
    template = parse_search_url(str(source.get("searchUrl") or ""), str(source.get("bookSourceUrl") or ""))
    if template["blocking_reason"]:
        syntax_issues.append(template["blocking_reason"])
        if re.search(r"脚本|客户端实测|@js:", template["blocking_reason"]):
            needs_client_test = True
    header = source.get("header")
    if isinstance(header, str) and header.strip():
        try:
            parsed = json.loads(header)
            if not isinstance(parsed, dict):
                syntax_issues.append("请求头内容不是合法的键值表")
        except (ValueError, TypeError):
            syntax_issues.append("请求头 JSON 语法有误（常见为尾逗号、引号不匹配）")
    s0_errors = [issue for issue in validate_s0(source) if issue["code"] != "ADVISORY"]
    required_keys_ok = not any(issue["code"] in ("REQUIRED_KEY", "FIELD_TYPE") for issue in s0_errors)
    for issue in s0_errors:
        if issue["human_message"] not in syntax_issues:
            syntax_issues.append(issue["human_message"])
    return {
        "rule_kinds": rule_kinds,
        "template": template,
        "required_keys_ok": required_keys_ok,
        "syntax_issues": syntax_issues,
        "rules_hash": rules_hash(source),
        "needs_client_test": needs_client_test,
        "prior_tags": prior_tags(source),
        "s0_errors": s0_errors,
        "interval_ms": parse_concurrent_rate(source.get("concurrentRate")),
    }


def evaluate_matrix(
    source: dict[str, Any],
    analysis: dict[str, Any],
    stages: list[StageResult],
    policy: ProbePolicy,
    checked_at: str | None = None,
    cache_hit: bool = False,
    source_origin: str = "",
    retry_count: int = 0,
    latency_ms: int = 0,
    http_status: int | None = None,
    kuyue_outcome: Any = None,
) -> ValidationRecord:
    """11 行判定矩阵纯函数；skipped 阶段绝不参与硬失败判定。"""
    checked_at = checked_at or iso_z()
    executed = [stage for stage in stages if not stage.skipped]
    by_name = {stage.stage: stage for stage in executed}
    s0, s1, s2 = by_name.get("S0"), by_name.get("S1"), by_name.get("S2")
    s3, s4, s5 = by_name.get("S3"), by_name.get("S4"), by_name.get("S5")

    verdict = "unknown"
    error_kind: str | None = None
    if s0 and not s0.passed:                                     # #1
        verdict, error_kind = "invalid", s0.error_kind or "FIELD_TYPE"
    elif s1 and not s1.passed:                                   # #2
        verdict, error_kind = "invalid", s1.error_kind or "GSON_INCOMPAT"
    elif s2 and not s2.passed:                                   # #3 / #8
        if analysis["needs_client_test"]:
            verdict, error_kind = "needs_client_test", "JS_RUNTIME_REQUIRED"
        else:
            verdict, error_kind = "invalid", s2.error_kind or "TEMPLATE_UNRESOLVABLE"
    elif s3 and not s3.passed:                                   # #4 / #5 / #6 / #8
        verdict, error_kind = s3.verdict, s3.error_kind
    elif s4 and not s4.passed:                                   # #9 / #8
        verdict, error_kind = s4.verdict, s4.error_kind
    elif s5 and not s5.passed:                                   # #10
        verdict, error_kind = s5.verdict, s5.error_kind
    elif (
        s0 and s0.passed and s2 and s2.passed
        and s3 and s3.passed and s4 and s4.passed
        and (s1 is None or s1.passed)
        and (s5 is None or s5.passed)
    ):                                                           # #7
        verdict, error_kind = "valid", None
    else:                                                        # #8 / #11
        verdict = "needs_client_test" if analysis["needs_client_test"] else "unknown"
        error_kind = "JS_RUNTIME_REQUIRED" if analysis["needs_client_test"] else None

    disposition = decide_disposition(verdict)
    expires_at = iso_z(
        __import__("datetime").datetime.fromisoformat(checked_at.replace("Z", "+00:00"))
        + timedelta(days=ttl_days(verdict))
    )
    skipped_count = sum(1 for stage in stages if stage.skipped)
    coverage = (len(stages) - skipped_count) / max(6, len(stages)) if stages else 0
    base_confidence = 0.9 if (verdict == "valid" and s5 and s5.passed) else 0.85 if verdict == "valid" else 0.1 if verdict == "unknown" else 0.5
    confidence = round(min(1.0, max(0.05, base_confidence * (0.4 + 0.6 * coverage))), 2)
    evidence = [stage.evidence for stage in stages if stage.evidence is not None]
    if kuyue_outcome is not None:
        evidence.extend(kuyue_outcome.evidence)
    key = identity_key(source)
    return ValidationRecord(
        source_id=source_id(key),
        identity_key=key,
        root_key=root_key(str(source.get("bookSourceUrl") or "")),
        book_source_name=str(source.get("bookSourceName") or ""),
        book_source_type=source.get("bookSourceType"),
        rules_hash=analysis["rules_hash"],
        checked_at=checked_at,
        expires_at=expires_at,
        latency_ms=latency_ms,
        http_status=http_status,
        verdict=verdict,
        error_kind=error_kind,
        retry_count=retry_count,
        confidence=confidence,
        prior_tags=analysis["prior_tags"],
        disposition=disposition,
        stage_results=stages,
        evidence=evidence,
        cache_hit=cache_hit,
        source_origin=source_origin,
        human_explanation=explain_verdict(verdict, disposition),
        stage_matrix=kuyue_outcome.matrix.to_dict() if kuyue_outcome is not None else None,
        kuyue_groups=list(kuyue_outcome.kuyue_groups) if kuyue_outcome is not None else [],
        kuyue_invalid_group_names=kuyue_invalid_group_names(kuyue_outcome.kuyue_groups) if kuyue_outcome is not None else [],
        kuyue_respond_time_ms=kuyue_outcome.kuyue_respond_time_ms if kuyue_outcome is not None else None,
        kuyue_diagnostic_only=True,
        suggestion=(
            "可导出新文件，或加入启用清单。" if verdict == "valid"
            else "按字段级提示修复，或复制求助消息给 Agent。" if verdict in ("invalid", "rule_mismatch")
            else "在 KUreader 中导入实测并手动登记证据。" if verdict == "needs_client_test"
            else "保持启用，稍后重测；软失败绝不自动禁用。" if verdict in ("timeout", "unreachable", "auth_required", "unknown")
            else "未禁用，建议待复核。"
        ),
    )
