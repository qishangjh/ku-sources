"""礼貌在线探测 S3/S4/S5：单根域串行、退避重试、超时/401 软失败、CSS/JSON 命中与三段式抽检。"""
from __future__ import annotations

import http.client
import json
import random
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urljoin, urlsplit

from .models import (
    Evidence,
    ProbePolicy,
    StageResult,
    digest_text,
    iso_z,
    redact_url,
    safe_headers,
)
from .templates import is_script_rule, parse_search_url, validate_request_url


class BudgetExhausted(Exception):
    """全局礼貌请求预算触顶，剩余条目标 unknown。"""


@dataclass
class RequestBudget:
    max_requests: int
    used: int = 0
    lock: threading.Lock = field(default_factory=threading.Lock)

    def acquire(self) -> bool:
        with self.lock:
            if self.used >= self.max_requests:
                return False
            self.used += 1
            return True


class RootThrottle:
    """同根域恒为 1 并发 + 最小间隔（≥1000ms，尊重 concurrentRate）。"""

    def __init__(self, min_interval_ms: int = 1000) -> None:
        self.min_interval_ms = min_interval_ms
        self._locks: dict[str, threading.RLock] = {}
        self._last: dict[str, float] = {}
        self._guard = threading.Lock()

    def lock_for(self, root: str) -> threading.RLock:
        with self._guard:
            return self._locks.setdefault(root, threading.RLock())

    def wait(self, root: str, interval_ms: int) -> None:
        gap = max(self.min_interval_ms, interval_ms) / 1000.0
        with self.lock_for(root):
            now = time.monotonic()
            previous = self._last.get(root, 0.0)
            if now - previous < gap:
                time.sleep(gap - (now - previous))
            self._last[root] = time.monotonic()
        # 锁释放后仍是串行入口；实际请求在调用方持有同一把锁时发出


@dataclass
class ProbeResponse:
    ok: bool
    status: int | None = None
    body: str = ""
    content_type: str = ""
    url: str = ""
    final_url: str = ""
    latency_ms: int = 0
    retries: int = 0
    error_kind: str | None = None
    verdict: str = "unknown"
    message_digest: str = ""
    budget_exhausted: bool = False


def _classify_http_error(code: int, headers: Any) -> tuple[str, str, bool]:
    """返回 (verdict, error_kind, retryable)。"""
    if code in (401, 403):
        return "auth_required", f"HTTP_{code}", False
    if code == 429:
        return "unreachable", "HTTP_429", True
    if 500 <= code < 600:
        return "unreachable", "HTTP_5XX", True
    return "unreachable", f"HTTP_{code}", False


def _retry_after_seconds(headers: Any) -> float | None:
    if headers is None:
        return None
    try:
        raw = headers.get("Retry-After")
        return max(0.0, min(10.0, float(raw))) if raw else None
    except (ValueError, TypeError):
        return None


def http_get(
    url: str,
    policy: ProbePolicy,
    budget: RequestBudget,
    throttle: RootThrottle,
    interval_ms: int = 1000,
    method: str = "GET",
    body: str = "",
    extra_headers: dict[str, str] | None = None,
    source_headers: dict[str, str] | None = None,
    stage: str = "S3",
) -> ProbeResponse:
    """单次礼貌请求：仅白名单头、2MB 响应上限、有限退避重试。"""
    invalid_reason = validate_request_url(url)
    if invalid_reason:
        return ProbeResponse(
            ok=False, url=url, final_url=url, latency_ms=0, retries=0,
            error_kind="INVALID_URL", verdict="unknown",
            message_digest=f"INVALID_URL：{invalid_reason}",
        )
    root = root_of(url)
    lock = throttle.lock_for(root)
    started_all = time.monotonic()
    retries = 0
    max_attempts = 1 + max(0, min(3, policy.max_retries))
    connect_timeout = min(5, max(1, policy.timeout))
    read_timeout = min(30, max(1, policy.timeout))
    safe = safe_headers({"header": json.dumps(source_headers or {}, ensure_ascii=False)})
    headers = {
        "User-Agent": "booksource-wizard/1.0 (polite validation)",
        "Accept": "*/*",
        **safe,
        **(extra_headers or {}),
    }
    # 绝不注入 Cookie / Authorization / Token
    headers = {k: v for k, v in headers.items() if not re.search(r"(cookie|token|authorization|sessionid|sign)", k, re.IGNORECASE)}

    for attempt in range(max_attempts):
        if not budget.acquire():
            return ProbeResponse(ok=False, url=url, final_url=url, verdict="unknown", error_kind="BUDGET_EXHAUSTED", budget_exhausted=True, message_digest="礼貌请求预算触顶，剩余条目待续跑")
        with lock:
            throttle.wait(root, interval_ms)
            started = time.monotonic()
            try:
                request = urllib.request.Request(
                    url,
                    data=body.encode("utf-8") if body and method.upper() in ("POST", "PUT") else None,
                    headers=headers,
                    method=method.upper() or "GET",
                )
                with urllib.request.urlopen(request, timeout=min(connect_timeout, read_timeout)) as response:
                    raw = response.read(2 * 1024 * 1024 + 1)
                    elapsed = int((time.monotonic() - started) * 1000)
                    final_url = response.geturl() or url
                    content_type = response.headers.get("Content-Type", "")
                    status = response.status
                    truncated = len(raw) > 2 * 1024 * 1024
                    text = raw[: 2 * 1024 * 1024].decode("utf-8", errors="replace")
                    if status and 200 <= status < 400 and not text.strip():
                        return ProbeResponse(
                            ok=False, status=status, body="", content_type=content_type,
                            url=url, final_url=final_url, latency_ms=elapsed, retries=retries,
                            error_kind="EMPTY_RESPONSE", verdict="unreachable",
                            message_digest="响应为空（可能被限流或返回空页）",
                        )
                    return ProbeResponse(
                        ok=True, status=status, body=text, content_type=content_type,
                        url=url, final_url=final_url, latency_ms=elapsed, retries=retries,
                        message_digest=f"HTTP {status}，响应 {len(raw)} 字节{'（已截断 2MB）' if truncated else ''}",
                    )
            except urllib.error.HTTPError as exc:
                elapsed = int((time.monotonic() - started) * 1000)
                verdict, error_kind, retryable = _classify_http_error(exc.code, exc.headers)
                retries = attempt
                if retryable and attempt + 1 < max_attempts:
                    wait_s = _retry_after_seconds(exc.headers) or min(3.0, 1.0 * (2 ** attempt)) + random.uniform(0, 0.3)
                    time.sleep(wait_s)
                    continue
                return ProbeResponse(
                    ok=False, status=exc.code, url=url, final_url=url,
                    latency_ms=elapsed, retries=retries, error_kind=error_kind,
                    verdict=verdict, message_digest=f"HTTP {exc.code}（{error_kind}）",
                )
            except (socket.timeout, TimeoutError) as exc:
                elapsed = int((time.monotonic() - started) * 1000)
                retries = attempt
                if attempt + 1 < max_attempts:
                    time.sleep(min(3.0, 1.0 * (2 ** attempt)) + random.uniform(0, 0.3))
                    continue
                return ProbeResponse(
                    ok=False, url=url, final_url=url, latency_ms=elapsed, retries=retries,
                    error_kind=isinstance(exc, socket.timeout) and "READ_TIMEOUT" or "CONN_TIMEOUT",
                    verdict="timeout", message_digest="连接/读取超时，重试后仍未得到响应（超时不等于失效）",
                )
            except urllib.error.URLError as exc:
                elapsed = int((time.monotonic() - started) * 1000)
                reason = exc.reason
                if isinstance(reason, (socket.timeout, TimeoutError)):
                    retries = attempt
                    if attempt + 1 < max_attempts:
                        time.sleep(min(3.0, 1.0 * (2 ** attempt)) + random.uniform(0, 0.3))
                        continue
                    return ProbeResponse(ok=False, url=url, final_url=url, latency_ms=elapsed, retries=retries,
                                         error_kind="CONN_TIMEOUT", verdict="timeout", message_digest="连接超时（超时不等于失效）")
                error_kind = "DNS_FAILURE" if isinstance(reason, socket.gaierror) else "TLS_FAILURE" if isinstance(reason, ssl.SSLError) else "CONN_REFUSED" if isinstance(reason, ConnectionRefusedError) else "CONN_ERROR"
                return ProbeResponse(ok=False, url=url, final_url=url, latency_ms=elapsed, retries=retries,
                                     error_kind=error_kind, verdict="unreachable", message_digest=f"{error_kind}：{digest_text(str(reason), 100)}")
            except (http.client.InvalidURL, UnicodeError) as exc:
                elapsed = int((time.monotonic() - started) * 1000)
                return ProbeResponse(ok=False, url=url, final_url=url, latency_ms=elapsed, retries=retries,
                                     error_kind="INVALID_URL", verdict="unknown",
                                     message_digest=f"INVALID_URL：{digest_text(str(exc), 120)}")
            except (OSError, ValueError) as exc:
                elapsed = int((time.monotonic() - started) * 1000)
                return ProbeResponse(ok=False, url=url, final_url=url, latency_ms=elapsed, retries=retries,
                                     error_kind="CONN_ERROR", verdict="unreachable", message_digest=digest_text(str(exc), 120))
    return ProbeResponse(ok=False, url=url, final_url=url, latency_ms=int((time.monotonic() - started_all) * 1000),
                         retries=retries, error_kind="CONN_TIMEOUT", verdict="timeout", message_digest="重试耗尽")


def root_of(url: str) -> str:
    try:
        parts = urlsplit(url)
        return f"{parts.scheme}://{parts.netloc}".lower()
    except ValueError:
        return url.lower()


def make_evidence(stage: str, response: ProbeResponse, matched_tokens: dict[str, int] | None = None) -> Evidence:
    return Evidence(
        stage=stage,
        checked_at=iso_z(),
        latency_ms=response.latency_ms,
        http_status=response.status,
        url=response.url,
        final_url=response.final_url,
        content_type=response.content_type,
        body_len=len(response.body),
        matched_tokens=matched_tokens or {},
        error_kind=response.error_kind,
        message_digest=digest_text(response.message_digest, 200),
        raw_excerpt="",
    )


def css_tokens_typed(rule: str) -> list[tuple[str, str]]:
    """提取带类型前缀的 CSS token：(id|class, name)。"""
    tokens: list[tuple[str, str]] = []
    for match in re.finditer(r"(?:class|id)\.([A-Za-z0-9_-]+)|([.#])([A-Za-z0-9_-]+)", rule or ""):
        if match.group(1):
            kind = "id" if rule[match.start():match.start() + 2].lower() == "id" else "class"
            name = match.group(1)
        else:
            kind = "id" if match.group(2) == "#" else "class"
            name = match.group(3)
        if (kind, name) not in tokens:
            tokens.append((kind, name))
    return tokens


_CLASS_ATTR_RE = re.compile(r"""\bclass\s*=\s*(["'])(.*?)\1""", re.IGNORECASE | re.DOTALL)
_ID_ATTR_RE = re.compile(r"""\bid\s*=\s*(["'])(.*?)\1""", re.IGNORECASE | re.DOTALL)
_ANCHOR_RE = re.compile(r"""<a\b([^>]*)>""", re.IGNORECASE | re.DOTALL)
_HREF_RE = re.compile(r"""\bhref\s*=\s*(["'])(.*?)\1""", re.IGNORECASE | re.DOTALL)
_ELEMENT_RE = re.compile(r"""<(li|div|p|a)\b([^>]*)>(.*?)</\1>""", re.IGNORECASE | re.DOTALL)


def attr_token_count(fragment: str, kind: str, name: str) -> int:
    """按 HTML 属性解析并精确匹配类名/ID；避免 '-' 等非单词字符导致的 \b 误判。"""
    pattern = _ID_ATTR_RE if kind == "id" else _CLASS_ATTR_RE
    target = (name or "").lower()
    if not target:
        return 0
    count = 0
    for match in pattern.finditer(fragment or ""):
        values = [match.group(2).strip()] if kind == "id" else match.group(2).split()
        count += sum(1 for value in values if value.lower() == target)
    return count


def extract_anchor_href_by_token(html: str, kind: str, name: str) -> str:
    """按精确 class/id token 提取首个 <a href>。"""
    for match in _ANCHOR_RE.finditer(html or ""):
        attrs = match.group(1)
        if attr_token_count(attrs, kind, name) > 0:
            href = _HREF_RE.search(attrs)
            if href and href.group(2).strip():
                return href.group(2).strip()
    return ""


def extract_elements_by_token(html: str, kind: str, name: str) -> list[str]:
    """按精确 class/id token 提取 li/div/p/a 元素块。"""
    return [match.group(0) for match in _ELEMENT_RE.finditer(html or "") if attr_token_count(match.group(2), kind, name) > 0]


def css_token_count(html: str, token: str) -> int:
    """统计 CSS token 在 HTML 中的实际属性命中次数（精确类名/ID 边界）。"""
    if token.startswith("id.") or token.startswith("#"):
        return attr_token_count(html, "id", token[3:] if token.startswith("id.") else token[1:])
    name = token[6:] if token.startswith("class.") else (token[1:] if token.startswith(".") else token)
    return attr_token_count(html, "class", name)


def css_tokens_count_typed(html: str, rule: str) -> dict[str, int]:
    matched: dict[str, int] = {}
    for kind, name in css_tokens_typed(rule):
        count = attr_token_count(html, kind, name)
        if count > 0:
            matched[f"{kind}.{name}"] = count
    return matched


def resolve_json_path(data: Any, path: str) -> Any:
    """极简 JSONPath 路径解析：$.data.list / $['data'][0].name。

    支持 Legado 语义的 ``||`` 备选路径（按顺序尝试，返回首个非空结果），
    例如 ``$.data.result||$.data.data``。
    """
    expr = (path or "").strip()
    if "||" in expr:
        last: Any = None
        for part in (p.strip() for p in expr.split("||") if p.strip()):
            value = resolve_json_path(data, part)
            last = value
            if value not in (None, [], ""):
                return value
        return last
    if not expr.startswith("$"):
        return None
    current = data
    for segment in re.findall(r"\['([^']+)'\]|\[(\d+)\]|\.([A-Za-z0-9_*-]+)", expr[1:]):
        key = segment[0] or segment[2]
        index = segment[1]
        if index:
            if isinstance(current, list) and int(index) < len(current):
                current = current[int(index)]
            else:
                return None
        elif key == "*" and isinstance(current, list):
            current = current[0] if current else None
        elif isinstance(current, dict):
            current = current.get(key)
            if current is None:
                return None
        else:
            return None
    return current


def check_rule_match(body: str, content_type: str, rule_expr: str, rule_kinds: dict[str, str], rule_group: str) -> tuple[bool, str, dict[str, int], str]:
    """S4/S5 声明式规则命中检查；脚本式一律 needs_client_test，绝不执行。"""
    if is_script_rule(rule_expr):
        return False, "needs_client_test", {}, "JS_RUNTIME_REQUIRED"
    kind = rule_kinds.get(f"{rule_group}.bookList") or rule_kinds.get(f"{rule_group}.content") or ""
    if kind == "JSONPATH" or (rule_expr.strip().startswith("$") and "json" in content_type.lower()):
        try:
            parsed = json.loads(body)
        except (ValueError, TypeError):
            return False, "unknown", {}, "JSON_PARSE_ERROR"
        value = resolve_json_path(parsed, rule_expr)
        matched = {"jsonpath:bookList": 1} if value not in (None, [], "") else {}
        if matched:
            return True, "valid", matched, ""
        return False, "rule_mismatch", {}, "JSON_PATH_MISS"
    branches = [b.strip() for b in re.split(r"\|\|", rule_expr) if b.strip()]
    if len(branches) > 1:
        # Legado `||` 为「任一分支命中即可」，不能把各分支的 class/id token 求交集
        for branch in branches:
            branch_tokens = css_tokens_typed(branch)
            if not branch_tokens:
                tag = re.match(r"^(?:tag\.)?([a-z][\w-]*)", branch, re.IGNORECASE)
                if tag and re.search(rf"<{tag.group(1)}\b", body, re.IGNORECASE):
                    return True, "valid", {f"tag.{tag.group(1)}": 1}, ""
                continue
            matched = css_tokens_count_typed(body, branch)
            if matched:
                return True, "valid", matched, ""
        return False, "rule_mismatch", {}, "CSS_TOKEN_MISS"
    tokens = css_tokens_typed(rule_expr)
    if not tokens:
        # 非 CSS/JSONPath 且非脚本的未知语法：保守标待客户端实测，不误判失效
        return False, "needs_client_test", {}, "RULE_UNSUPPORTED"
    matched = css_tokens_count_typed(body, rule_expr)
    if matched:
        return True, "valid", matched, ""
    return False, "rule_mismatch", {}, "CSS_TOKEN_MISS"


def run_s3(
    source: dict[str, Any],
    analysis: dict[str, Any],
    policy: ProbePolicy,
    budget: RequestBudget,
    throttle: RootThrottle,
    keyword: str = "abc123",
) -> tuple[StageResult, ProbeResponse | None]:
    """S3 在线连通性：根域 + 搜索端点；keyword 支持换词复核以对齐 Node 双分支口径。"""
    template = analysis["template"] if keyword == "abc123" else parse_search_url(
        str(source.get("searchUrl") or ""), str(source.get("bookSourceUrl") or ""), keyword, 1
    )
    interval_ms = max(analysis["interval_ms"], policy.min_host_interval_ms)
    if template["blocking_reason"]:
        if analysis["needs_client_test"]:
            return StageResult("S3", False, "needs_client_test", "JS_RUNTIME_REQUIRED", None, 0, False, "搜索地址为脚本式规则，不执行"), None
        return StageResult("S3", False, "unknown", "TEMPLATE_UNRESOLVABLE", None, 0, True, template["blocking_reason"]), None
    started = time.monotonic()
    target = template["url"]
    root = root_of(str(source.get("bookSourceUrl") or ""))
    if root and root != root_of(target):
        root_resp = http_get(f"{root}/", policy, budget, throttle, interval_ms, stage="S3")
        if root_resp.budget_exhausted:
            return StageResult("S3", False, "unknown", "BUDGET_EXHAUSTED", make_evidence("S3", root_resp), 0, False, "预算触顶"), None
        if not root_resp.ok and root_resp.verdict in ("timeout", "auth_required"):
            return StageResult("S3", False, root_resp.verdict, root_resp.error_kind, make_evidence("S3", root_resp), root_resp.latency_ms), root_resp
    response = http_get(
        target, policy, budget, throttle, interval_ms,
        method=template["method"], body=template["body"],
        extra_headers=template["headers"],
        source_headers=safe_headers(source),
        stage="S3",
    )
    evidence = make_evidence("S3", response)
    duration = int((time.monotonic() - started) * 1000)
    if response.budget_exhausted:
        return StageResult("S3", False, "unknown", "BUDGET_EXHAUSTED", evidence, duration), None
    if response.ok:
        return StageResult("S3", True, "valid", None, evidence, duration), response
    return StageResult("S3", False, response.verdict, response.error_kind, evidence, duration), response


def run_s4(
    source: dict[str, Any],
    analysis: dict[str, Any],
    response: ProbeResponse,
    branch: str = "ruleSearch",
) -> StageResult:
    """S4 规则命中验证；branch 支持 ruleSearch / ruleExplore（发现分支兜底）。"""
    rule_expr = str(((source.get(branch) or {}).get("bookList")) or "")
    ok, verdict, matched, error_kind = check_rule_match(response.body, response.content_type, rule_expr, analysis["rule_kinds"], branch)
    evidence = make_evidence("S4", response, matched)
    return StageResult("S4", ok, verdict, error_kind or None, evidence, 0)


def run_explore_fallback(
    source: dict[str, Any],
    analysis: dict[str, Any],
    policy: ProbePolicy,
    budget: RequestBudget,
    throttle: RootThrottle,
) -> tuple[StageResult | None, ProbeResponse | None]:
    """搜索分支 S4 未命中时，用发现分支（exploreUrl + ruleExplore.bookList）兜底。

    仅在发现 URL 与 bookList 均可离线声明式求值时执行；不执行脚本、不绕过真实失败。
    返回 (S4 结果, 命中的发现响应)；不适用或发现分支同样失败时返回 (None, None)。
    """
    explore_rule = str(((source.get("ruleExplore") or {}).get("bookList")) or "")
    if not explore_rule.strip() or is_script_rule(explore_rule):
        return None, None
    from .kuyue import parse_explore_urls  # 延迟导入，避免模块级循环依赖
    urls, err = parse_explore_urls(str(source.get("exploreUrl") or ""), str(source.get("bookSourceUrl") or ""))
    if err or not urls:
        return None, None
    interval_ms = max(analysis["interval_ms"], policy.min_host_interval_ms)
    response = http_get(
        urls[0], policy, budget, throttle, interval_ms,
        source_headers=safe_headers(source), stage="S4",
    )
    if response.budget_exhausted:
        return StageResult("S4", False, "unknown", "BUDGET_EXHAUSTED", make_evidence("S4", response), 0), None
    if not response.ok:
        return None, None
    s4 = run_s4(source, analysis, response, branch="ruleExplore")
    if s4.passed:
        s4.skip_reason = "搜索分支未命中，已由发现分支兜底验证通过"
    return s4, response


def _extract_href(html: str, selector: str, fallback_first: bool = True) -> str:
    """按 CSS token 提取首个匹配链接；支持纯标签链（如 `dl dt a@href`），不执行 JS。"""
    sel = str(selector or "").strip()
    for kind, name in css_tokens_typed(sel):
        href = extract_anchor_href_by_token(html, kind, name)
        if href:
            return href
    chain = re.match(r"^([A-Za-z][\w-]*(?:\s+[A-Za-z][\w-]*)*)\s+a\s*@?href\s*$", sel, re.IGNORECASE)
    if chain:
        blocks = [html]
        for tag in chain.group(1).split():
            pattern = re.compile(rf"<{tag}\b[^>]*>(.*?)</{tag}>", re.IGNORECASE | re.DOTALL)
            blocks = [m.group(1) for block in blocks for m in pattern.finditer(block)]
        for block in blocks:
            found = _HREF_RE.search(block)
            if found and found.group(2).strip():
                return found.group(2).strip()
    if fallback_first:
        found = re.search(r"""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']""", html, re.IGNORECASE)
        return found.group(1) if found else ""
    return ""


_TAG_OPEN_RE = re.compile(r"<([A-Za-z][\w-]*)\b([^>]*)>", re.IGNORECASE | re.DOTALL)


def _balanced_element_blocks(html: str, kind: str, name: str) -> list[str]:
    """按 id/class token 提取嵌套安全的元素块（解决简单正则在嵌套 div 上截断）。"""
    blocks: list[str] = []
    for match in _TAG_OPEN_RE.finditer(html or ""):
        if attr_token_count(match.group(2), kind, name) <= 0:
            continue
        tag = match.group(1).lower()
        depth = 1
        pos = match.end()
        token_re = re.compile(rf"</{tag}\s*>|<{tag}\b[^>]*>", re.IGNORECASE)
        while pos < len(html) and depth > 0:
            close = token_re.search(html, pos)
            if not close:
                break
            depth += -1 if close.group(0).startswith("</") else 1
            pos = close.end()
        if depth == 0:
            blocks.append(html[match.start():pos])
    return blocks


def _tag_chain_blocks(html: str, expr: str) -> list[str]:
    """按 Legado `tag.dl@tag.dd` 标签链逐层定位内容块。"""
    tags: list[str] = []
    for part in re.split(r"@|\s+", str(expr or "")):
        m = re.match(r"^(?:tag\.)?([a-z][\w-]*)", part.strip(), re.IGNORECASE)
        if m and m.group(1).lower() not in ("href", "text", "textnodes", "html"):
            tags.append(m.group(1).lower())
    blocks = [html]
    for tag in tags:
        pattern = re.compile(rf"<{tag}\b[^>]*>(.*?)</{tag}>", re.IGNORECASE | re.DOTALL)
        blocks = [m.group(1) for block in blocks for m in pattern.finditer(block)]
        if not blocks:
            break
    return blocks


def _first_anchor_href(blocks: list[str]) -> str:
    for block in blocks:
        for anchor in _ANCHOR_RE.finditer(block):
            href = _HREF_RE.search(anchor.group(1))
            if href and href.group(2).strip():
                return href.group(2).strip()
    return ""


def _extract_chapter_href(html: str, chapter_list_expr: str) -> str:
    """按 chapterList 容器 token / 标签链定位首个章节 <a href>，不执行 JS。"""
    for kind, name in css_tokens_typed(chapter_list_expr):
        href = _first_anchor_href(_balanced_element_blocks(html, kind, name))
        if href:
            return href
    return _first_anchor_href(_tag_chain_blocks(html, chapter_list_expr))


def _extract_list_first_href(html: str, list_expr: str) -> str:
    """按 bookList 分支定位首条书元素块，再提取其中首个 <a href>（用于 a.0@href 等无 token 规则）。"""
    for branch in [b.strip() for b in re.split(r"\|\|", list_expr or "") if b.strip()]:
        clean = re.sub(r"\.(?:-?\d+)\b", "", branch)
        tokens = css_tokens_typed(clean)
        blocks: list[str] = []
        if tokens:
            for kind, name in tokens:
                blocks = _balanced_element_blocks(html, kind, name)
                if blocks:
                    break
        else:
            tag = re.match(r"^(?:tag\.)?([a-z][\w-]*)", clean, re.IGNORECASE)
            if tag:
                name = tag.group(1)
                pattern = re.compile(rf"<{name}\b[^>]*>(.*?)</{name}>", re.IGNORECASE | re.DOTALL)
                blocks = [m.group(0) for m in pattern.finditer(html)]
                if "!0" in clean and blocks:
                    blocks = blocks[1:]
        for block in blocks:
            for anchor in _ANCHOR_RE.finditer(block):
                href = _HREF_RE.search(anchor.group(1))
                if href and href.group(2).strip():
                    return href.group(2).strip()
    return ""


def run_s5(
    source: dict[str, Any],
    analysis: dict[str, Any],
    search_response: ProbeResponse,
    policy: ProbePolicy,
    budget: RequestBudget,
    throttle: RootThrottle,
    branch: str = "ruleSearch",
) -> StageResult:
    """S5 三段式抽检：入口→详情→目录→正文，仅 URL 提取与可达/非空检查。"""
    interval_ms = max(analysis["interval_ms"], policy.min_host_interval_ms)
    headers = safe_headers(source)
    rules = {
        "search": str((source.get(branch) or {}).get("bookUrl") or ""),
        "toc": str((source.get("ruleBookInfo") or {}).get("tocUrl") or ""),
        "chapter": str((source.get("ruleToc") or {}).get("chapterUrl") or ""),
        "content": str((source.get("ruleContent") or {}).get("content") or ""),
    }
    if any(is_script_rule(expr) for expr in rules.values()):
        return StageResult("S5", False, "needs_client_test", "JS_RUNTIME_REQUIRED", None, 0, False, "链路规则依赖脚本，不执行")
    current_url = search_response.final_url or search_response.url
    current_body = search_response.body
    # 与 Node/KUreader 对齐：无 ruleBookInfo.tocUrl 时详情页即目录页，不重复套用入口 bookUrl
    hops = [(f"{'发现' if branch == 'ruleExplore' else '搜索'}→详情", rules["search"], branch)]
    if rules["toc"]:
        hops.append(("详情→目录", rules["toc"], "ruleBookInfo"))
    hops.append(("目录→正文", rules["chapter"], "ruleToc"))
    start = time.monotonic()
    last_response: ProbeResponse | None = search_response
    chapter_list_expr = str((source.get("ruleToc") or {}).get("chapterList") or "")
    for label, selector, group in hops:
        clean_selector = re.sub(r"\btag\.", "", re.sub(r"\.(?:-?\d+)\b", "", str(selector or "")))
        if label.endswith("→详情"):
            # 先按 bookList 容器定位首条书，避免行内相对规则（如 td.odd.0@tag.a@href）误取导航链接
            href = _extract_list_first_href(current_body, str((source.get(branch) or {}).get("bookList") or "")) or _extract_href(current_body, selector)
        # 裸 href/text 章节链接需先按 chapterList 容器定位，避免误取页面顶部导航链接
        elif label == "目录→正文" and not css_tokens_typed(clean_selector):
            href = _extract_chapter_href(current_body, chapter_list_expr)
        else:
            href = _extract_href(current_body, selector)
        if not href or href.startswith(("javascript:", "javascript:;", "#")):
            return StageResult("S5", False, "rule_mismatch", "CHAIN_BREAK", make_evidence("S5", last_response or search_response, {label: 0}), int((time.monotonic() - start) * 1000), False, f"{label} 未提取到链接")
        next_url = urljoin(current_url, href)
        if not next_url.startswith(("http://", "https://")):
            return StageResult("S5", False, "rule_mismatch", "CHAIN_BREAK", make_evidence("S5", last_response or search_response, {label: 0}), int((time.monotonic() - start) * 1000), False, f"{label} 链接非法")
        resp = http_get(next_url, policy, budget, throttle, interval_ms, source_headers=headers, stage="S5")
        last_response = resp
        if resp.budget_exhausted:
            return StageResult("S5", False, "unknown", "BUDGET_EXHAUSTED", make_evidence("S5", resp), int((time.monotonic() - start) * 1000), False, "预算触顶")
        if not resp.ok:
            return StageResult("S5", False, resp.verdict, resp.error_kind, make_evidence("S5", resp), int((time.monotonic() - start) * 1000), False, f"{label} {resp.verdict}")
        current_url, current_body = resp.final_url or next_url, resp.body
    content_expr = rules["content"]
    ok, verdict, matched, error_kind = check_rule_match(current_body, last_response.content_type, content_expr, analysis["rule_kinds"], "ruleContent")
    evidence = make_evidence("S5", last_response or search_response, {**matched, "chain_hops": len(hops)})
    return StageResult("S5", ok, verdict, error_kind or None, evidence, int((time.monotonic() - start) * 1000), False, None if ok else "正文规则未命中")
