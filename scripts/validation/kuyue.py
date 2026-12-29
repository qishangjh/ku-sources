"""
酷阅（CalibreMD3）声明式链路模拟器（诊断标签，绝不参与启停判决）。

严格复用既有 S0–S5 的 HTTP 礼貌层与规则匹配能力；不执行 @js:/<js>/@webjs:/jsLib，
不写回 bookSourceGroup / bookSourceComment / respondTime。
"""
from __future__ import annotations

import json
import re
import socket
import time
from typing import Any
from urllib.parse import urljoin, urlsplit

from .templates import expand_page_brackets, split_trailing_options, substitute_templates, validate_request_url
from .models import (
    GROUP_DOMAIN_INVALID,
    GROUP_DISCOVERY_INVALID,
    GROUP_DISCOVERY_URL_EMPTY,
    GROUP_JS_INVALID,
    GROUP_SEARCH_INVALID,
    GROUP_SEARCH_URL_EMPTY,
    GROUP_SITE_INVALID,
    GROUP_TIMEOUT,
    TYPE_DISCOVERY,
    TYPE_SEARCH,
    Evidence,
    KuyueOutcome,
    KuyueSettings,
    ProbePolicy,
    StageCell,
    StageMatrix,
    digest_text,
    kuyue_invalid_group_names,
    safe_headers,
)
from .probe import (
    RequestBudget,
    RootThrottle,
    ProbeResponse,
    check_rule_match,
    css_tokens_count_typed,
    attr_token_count,
    css_tokens_typed,
    extract_anchor_href_by_token,
    extract_elements_by_token,
    http_get,
    make_evidence,
    resolve_json_path,
    root_of,
)
from .templates import is_script_rule, parse_search_url


def check_failure_group(error_kind: str | None, verdict: str = "unknown", cancelled: bool = False) -> str | None:
    """酷阅 checkFailureGroup 诊断映射；静态不可判定的 JS 不伪判 js失效。"""
    if cancelled:
        return None
    if error_kind in ("KUYUE_TIMEOUT", "CONN_TIMEOUT", "READ_TIMEOUT") or verdict == "timeout":
        return GROUP_TIMEOUT
    if error_kind == "DOMAIN_UNREACHABLE":
        return GROUP_DOMAIN_INVALID
    if error_kind in ("JS_RUNTIME_REQUIRED", "JS_UNOBSERVABLE"):
        return GROUP_JS_INVALID
    if error_kind in ("CONN_ERROR", "HTTP_5XX", "INTERNAL_ERROR") or verdict in ("unreachable", "unknown"):
        return GROUP_SITE_INVALID
    return None


def book_failure_group(prefix: str, error_kind: str | None) -> str | None:
    """酷阅 bookFailureGroup：目录空 / 正文空。"""
    if error_kind == "TOC_EMPTY":
        return f"{prefix}目录失效"
    if error_kind == "CONTENT_EMPTY":
        return f"{prefix}正文失效"
    return None


def resolve_probe_port(scheme: str | None, port: int) -> int:
    """酷阅 resolveProbePort：显式端口优先，否则 https→443 / http→80。"""
    if port > 0:
        return port
    return 443 if (scheme or "").lower() == "https" else 80


def parse_explore_urls(expr: str, base_url: str) -> tuple[list[str], str]:
    """解析上游 exploreKinds()：JSON 数组 / `title::url` 多行 / 纯 URL；展开分页括号与占位符。"""
    raw = (expr or "").strip()
    if not raw or raw == "-":
        return [], "DISCOVERY_RULE_EMPTY"
    base = base_url if str(base_url).startswith("http") else "https://example.com/"

    def resolve_item(item: str) -> str | None:
        text = str(item or "").strip()
        if not text or text == "-":
            return None
        if re.search(r"@js:|@webjs:|<js>|{{java\.", text, re.IGNORECASE):
            return "__JS_UNOBSERVABLE__"
        # Legado 允许发现 URL 尾部附带 ,{...} 选项块；发现分支仅用 GET 取首屏，剥离选项后再请求
        text, _, _ = split_trailing_options(text)
        expanded, unresolved = substitute_templates(expand_page_brackets(text, 1), "abc123", 1)
        if unresolved or re.search(r"\{\{|\}\}|<|>|[\r\n]", expanded):
            return None
        try:
            resolved = urljoin(base, expanded)
        except ValueError:
            return None
        return None if validate_request_url(resolved) else resolved

    candidates: list[str] = []
    if raw.startswith("["):
        try:
            parsed = json.loads(raw)
            if not isinstance(parsed, list):
                return [], "JS_UNOBSERVABLE"
            for item in parsed:
                if isinstance(item, dict) and isinstance(item.get("url"), str):
                    candidates.append(item["url"])
                elif isinstance(item, str):
                    candidates.append(item)
        except (ValueError, TypeError):
            # 截断/非法 JSON 数组：参考 Node 用 "url" 字段回退提取，不抛异常
            candidates = re.findall(r'"url"\s*:\s*"([^"]+)"', raw)
            if not candidates:
                return [], "JS_UNOBSERVABLE"
    elif "::" in raw:
        for line in raw.splitlines():
            _, sep, url_part = line.partition("::")
            if sep:
                candidates.append(url_part.strip())
    else:
        candidates.append(raw)

    urls: list[str] = []
    seen: set[str] = set()
    for candidate in candidates:
        resolved = resolve_item(candidate)
        if resolved == "__JS_UNOBSERVABLE__":
            return [], "JS_UNOBSERVABLE"
        if resolved and resolved not in seen:
            seen.add(resolved)
            urls.append(resolved)
    return urls, "" if urls else "DISCOVERY_RULE_EMPTY"


def _script_error_kind(expressions: list[str]) -> str | None:
    for expr in expressions:
        if is_script_rule(str(expr or "")):
            return "JS_RUNTIME_REQUIRED"
    return None


def _cell_from_response(
    response: ProbeResponse,
    stage: str,
    error_kind_override: str | None = None,
    groups: list[str] | None = None,
) -> StageCell:
    if response.budget_exhausted:
        return StageCell("skipped", "BUDGET_EXHAUSTED", [], response.latency_ms, stage, "礼貌请求预算触顶，不判失效")
    if not response.ok:
        kind = error_kind_override or response.error_kind or "CONN_ERROR"
        group_list = list(groups or [])
        group = check_failure_group(kind, response.verdict)
        if group and group not in group_list:
            group_list.append(group)
        return StageCell("failed", kind, group_list, response.latency_ms, stage, digest_text(response.message_digest, 180))
    return StageCell("passed", None, list(groups or []), response.latency_ms, stage, digest_text(response.message_digest, 180))


_ANCHOR_TAG_RE = re.compile(r"""<a\b([^>]*)>""", re.IGNORECASE | re.DOTALL)
_ANCHOR_HREF_RE = re.compile(r"""\bhref\s*=\s*(["'])(.*?)\1""", re.IGNORECASE | re.DOTALL)
_NON_NAVIGABLE_HREF_RE = re.compile(r"^\s*(?:javascript|data|mailto|tel):|^#", re.IGNORECASE)


def _iter_navigable_hrefs(html: str):
    """按 DOM 顺序遍历可导航的 <a href>，跳过 javascript: 等伪链接。"""
    for match in _ANCHOR_TAG_RE.finditer(html or ""):
        attrs = match.group(1)
        found = _ANCHOR_HREF_RE.search(attrs)
        if not found:
            continue
        href = found.group(2).strip()
        if href and not _NON_NAVIGABLE_HREF_RE.match(href):
            yield attrs, href


_ANY_TAG_RE = re.compile(r"<([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>", re.IGNORECASE)
_COMBINATOR_RE = re.compile(r"[\s>]")


def _extract_first_href(html: str, selector: str, require_token_match: bool = False) -> str:
    tokens = css_tokens_typed(selector)
    head = re.sub(r"@[^@]*$", "", selector or "").strip()
    # 组合选择器（如 dt.read a@href）：先定位匹配 token 的祖先片段，再取其内首个可导航链接
    if tokens and _COMBINATOR_RE.search(head):
        for match in _ANY_TAG_RE.finditer(html or ""):
            if any(attr_token_count(match.group(2), kind, name) > 0 for kind, name in tokens):
                tag = match.group(1).lower()
                tail = re.search(r"</" + re.escape(tag) + r"\s*>", html[match.end():], re.IGNORECASE)
                end = match.end() + (tail.end() if tail else 2000)
                fragment = html[match.start():min(end, match.start() + 20000)]
                for _, href in _iter_navigable_hrefs(fragment):
                    return href
    for attrs, href in _iter_navigable_hrefs(html):
        if any(attr_token_count(attrs, kind, name) > 0 for kind, name in tokens):
            return href
    if require_token_match:
        return ""
    for _, href in _iter_navigable_hrefs(html):
        return href
    return ""


_LIST_ITEM_TAG_RE = re.compile(r"<(li|tr|div|article|section)\b([^>]*)>", re.IGNORECASE)


def _first_list_item_fragment(html: str, list_expr: str) -> str:
    """按 bookList 的 class/id token 粗定位首个列表项 HTML 片段。"""
    tokens = css_tokens_typed(list_expr)
    if not tokens:
        return ""
    for match in _LIST_ITEM_TAG_RE.finditer(html or ""):
        attrs = match.group(2)
        if all(attr_token_count(attrs, kind, name) > 0 for kind, name in tokens):
            tag = match.group(1).lower()
            tail = re.search(r"</" + re.escape(tag) + r"\s*>", html[match.end():], re.IGNORECASE)
            end = match.end() + (tail.end() if tail else 2000)
            return html[match.start():min(end, match.start() + 20000)]
    return ""


def _extract_first_item(body: str, content_type: str, list_expr: str) -> Any:
    if "json" in content_type.lower() or body.lstrip().startswith(("{", "[")):
        try:
            parsed = json.loads(body)
        except (ValueError, TypeError):
            return None
        items = resolve_json_path(parsed, list_expr)
        if isinstance(items, list) and items:
            return items[0]
        if isinstance(items, dict):
            return items
        return None
    return None


_JSON_TEMPLATE_RE = re.compile(r"\{\{\s*(\$[^}]+?)\s*\}\}")


def _resolve_json_template(expr: str, item: Any) -> str:
    """展开 Legado JSON URL 模板中的 `{{$.path}}` 占位符。"""
    def replace(match: re.Match[str]) -> str:
        value = resolve_json_path(item, match.group(1))
        return "" if value is None else str(value)
    return _JSON_TEMPLATE_RE.sub(replace, expr)


def extract_first_book(
    body: str,
    content_type: str,
    rule_group: str,
    rules: dict[str, Any],
    base_url: str,
) -> dict[str, str] | None:
    """首条早停：从搜索/发现首条结果中解析 bookUrl 与 tocUrl。"""
    book_url_expr = str(rules.get("bookUrl") or "")
    toc_url_expr = str(rules.get("tocUrl") or "")
    list_expr = str(rules.get("bookList") or "")
    if is_script_rule(book_url_expr) or is_script_rule(toc_url_expr):
        return None
    if "json" in content_type.lower() or body.lstrip().startswith(("{", "[")):
        item = _extract_first_item(body, content_type, list_expr)
        if item is None:
            return None
        if isinstance(item, dict):
            # Legado JSON 规则允许在 URL 模板中插值 `{{$.id}}`（如 api.17k.com/book/{{$.id}}.html）
            book = _resolve_json_template(book_url_expr, item) if "{{" in book_url_expr else str(resolve_json_path(item, book_url_expr) or item.get("url") or "")
            toc = _resolve_json_template(toc_url_expr, item) if "{{" in toc_url_expr else str(resolve_json_path(item, toc_url_expr) or item.get("tocUrl") or "")
        else:
            book, toc = str(item), ""
        if not book:
            return None
        return {"bookUrl": urljoin(base_url, book), "tocUrl": urljoin(base_url, toc) if toc else ""}
    href = _extract_first_href(body, book_url_expr)
    # Legado 允许 bookUrl 用「祖先 class + 子 a」形式（如 class.book-head a@href）。
    # 若规则 token 未直接落在 <a> 自身上，整页回退会误取站点导航链接；
    # 此时改从 bookList 命中的首个列表项片段内取首个可导航链接。
    if not _extract_first_href(body, book_url_expr, require_token_match=True):
        fragment = _first_list_item_fragment(body, list_expr)
        if fragment:
            frag_href = _extract_first_href(fragment, book_url_expr, require_token_match=True) or _extract_first_href(fragment, "")
            if frag_href:
                href = frag_href
    if not href:
        return None
    return {"bookUrl": urljoin(base_url, href), "tocUrl": ""}


_REPLACE_REGEX_RE = re.compile(r"##(.*?)##(.*?)?##$", re.DOTALL)


def _apply_replace_regex(value: str, expr: str) -> str:
    """应用 Legado 声明式 `##正则##替换##` 后缀（无第三组时表示删除命中）。"""
    m = _REPLACE_REGEX_RE.search(expr or "")
    if not m or not value:
        return value
    try:
        return re.sub(m.group(1), m.group(2) or "", value)
    except re.error:
        return value


def extract_chapter_items(
    body: str,
    content_type: str,
    rules: dict[str, Any],
    base_url: str,
) -> list[dict[str, Any]]:
    """解析章节列表，过滤卷标题（酷阅 F3），返回前 2 章。"""
    list_expr = str(rules.get("chapterList") or "")
    name_expr = str(rules.get("chapterName") or "")
    url_expr = str(rules.get("chapterUrl") or "")
    is_volume_expr = str(rules.get("isVolume") or "")
    chapters: list[dict[str, Any]] = []
    if "json" in content_type.lower() or body.lstrip().startswith(("{", "[")):
        try:
            parsed = json.loads(body)
        except (ValueError, TypeError):
            return []
        items = resolve_json_path(parsed, list_expr)
        if not isinstance(items, list):
            return []
        for item in items:
            if not isinstance(item, dict):
                continue
            title = str(resolve_json_path(item, name_expr) or item.get("name") or item.get("title") or "")
            href = str(resolve_json_path(item, url_expr) or item.get("url") or item.get("chapterUrl") or "")
            if not href:
                continue
            chapters.append({"title": title, "url": urljoin(base_url, href), "is_volume": bool(is_volume_expr and is_script_rule(is_volume_expr) is False and title)})
    else:
        # 按列表 CSS token 定位元素块；无 token 时退化为全页 <a href>
        tokens = css_tokens_typed(list_expr)
        blocks: list[str] = []
        for kind, name in tokens:
            blocks.extend(extract_elements_by_token(body, kind, name))
        if not blocks and tokens:
            # probe.extract_elements_by_token 仅覆盖 li/div/p/a；dl/dt/dd 等容器按 token 再定位一次
            for kind, name in tokens:
                for match in _ANY_TAG_RE.finditer(body or ""):
                    if attr_token_count(match.group(2), kind, name) > 0:
                        tag = match.group(1).lower()
                        tail = re.search(r"</" + re.escape(tag) + r"\s*>", body[match.end():], re.IGNORECASE)
                        end = match.end() + (tail.end() if tail else 20000)
                        blocks.append(body[match.start():min(end, match.start() + 200000)])
        if not blocks:
            blocks = re.findall(r"""<a\b[^>]*\bhref\s*=\s*["'][^"']+["'][^>]*>.*?</a>""", body, re.IGNORECASE | re.DOTALL)
        for block in blocks:
            for anchor in re.finditer(r"""<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>(.*?)</a>""", block, re.IGNORECASE | re.DOTALL):
                href = _apply_replace_regex(anchor.group(1), url_expr)
                if not href or _NON_NAVIGABLE_HREF_RE.match(href):
                    continue
                title = _apply_replace_regex(re.sub(r"<[^>]+>", "", anchor.group(2)).strip(), name_expr)
                if not href.startswith(("http://", "https://")):
                    href = urljoin(base_url, href)
                volume_token = is_volume_expr.strip()
                is_volume = bool(volume_token and css_tokens_count_typed(block, volume_token)) or bool(re.search(r"(卷|Volume|番外)", title, re.IGNORECASE) and href.startswith(title))
                chapters.append({"title": title, "url": href, "is_volume": is_volume})
                break
    # 酷阅 F3：过滤 isVolume && url.startsWith(title)
    filtered = [ch for ch in chapters if not (ch["is_volume"] and ch["url"].startswith(ch["title"]))]
    return filtered[:2]


def extract_content_items(body: str, content_type: str, content_expr: str, source_type: Any) -> list[str]:
    """正文/漫画图片存在性检查（只判存在，不落盘正文）。"""
    if source_type == 2:
        images = re.findall(r"""<img\b[^>]*\b(?:src|data-src|data-original)\s*=\s*["']([^"']+)["']""", body, re.IGNORECASE)
        if images:
            return images
        if "json" in content_type.lower() or body.lstrip().startswith("{"):
            try:
                parsed = json.loads(body)
            except (ValueError, TypeError):
                return []
            value = resolve_json_path(parsed, content_expr)
            if isinstance(value, list):
                return [str(item) for item in value if str(item).strip()]
            return [str(value)] if value else []
        return []
    if "json" in content_type.lower() or body.lstrip().startswith("{"):
        try:
            parsed = json.loads(body)
        except (ValueError, TypeError):
            return []
        value = resolve_json_path(parsed, content_expr)
        return [str(value)] if value not in (None, "", [], {}) else []
    matched = css_tokens_count_typed(body, content_expr)
    if matched:
        return [f"{k}:{v}" for k, v in matched.items()]
    # 简单 text 规则（如 id.content@text）已由 token 命中；空正文返回 []
    return []


class KuyueChainSimulator:
    """酷阅声明式链路模拟器：双分支首条早停 → 详情 → 目录（前 2 章）→ 正文。"""

    def __init__(
        self,
        policy: ProbePolicy,
        budget: RequestBudget,
        throttle: RootThrottle,
        settings: KuyueSettings | None = None,
    ) -> None:
        self.policy = policy
        self.budget = budget
        self.throttle = throttle
        if settings is not None:
            raw = settings
        else:
            allowed = {k: v for k, v in (policy.kuyue_settings or {}).items() if k in KuyueSettings.__dataclass_fields__}
            raw = KuyueSettings(**allowed)
        self.settings = raw.normalized(max_timeout_ms=policy.timeout * 1000, max_threads=min(16, policy.workers))
        self.started = time.monotonic()
        self.deadline = self.started + min(self.settings.timeout_ms / 1000.0, float(policy.timeout))
        self.cancelled = False

    def remaining_ms(self) -> int:
        return max(0, int((self.deadline - time.monotonic()) * 1000))

    def _request(
        self,
        url: str,
        source: dict[str, Any],
        stage: str,
        interval_ms: int,
        method: str = "GET",
        body: str = "",
        extra_headers: dict[str, str] | None = None,
    ) -> ProbeResponse | None:
        if self.remaining_ms() <= 0:
            self.cancelled = True
            return None
        return http_get(
            url, self.policy, self.budget, self.throttle, interval_ms,
            method=method, body=body, extra_headers=extra_headers,
            source_headers=safe_headers(source), stage=stage,
        )

    def check_domain_reachable(self, source: dict[str, Any]) -> tuple[bool, bool, str]:
        """返回 (reachable, cancelled, reason)；Socket 1600ms / 总 2000ms。"""
        url = str(source.get("bookSourceUrl") or "")
        if not url.lower().startswith("http"):
            return False, False, "源地址不是 http 链接"
        parts = urlsplit(url.split("#")[0])
        if not parts.hostname:
            return False, False, "无法解析主机名"
        port = resolve_probe_port(parts.scheme, parts.port)
        connect_timeout = min(1.6, max(0.1, self.policy.timeout / 2.0))
        deadline = time.monotonic() + min(2.0, float(self.policy.timeout))
        try:
            with socket.create_connection((parts.hostname, port), timeout=connect_timeout) as _:
                return True, False, "域名 TCP 可达"
        except (socket.timeout, TimeoutError):
            if time.monotonic() >= deadline:
                return False, True, "域名探测超时（取消，不判失效）"
            return False, True, "域名探测超时（移除，不判失效）"
        except (socket.gaierror, OSError) as exc:
            if time.monotonic() >= deadline:
                return False, True, "域名探测取消"
            return False, False, f"域名 TCP 不可达：{type(exc).__name__}"

    def _branch_request(
        self,
        source: dict[str, Any],
        analysis: dict[str, Any],
        branch: str,
    ) -> tuple[StageCell, dict[str, str] | None, Evidence | None]:
        stage = "KUYUE_SEARCH" if branch == TYPE_SEARCH else "KUYUE_DISCOVERY"
        group_entry = GROUP_SEARCH_INVALID if branch == TYPE_SEARCH else GROUP_DISCOVERY_INVALID
        rules = source.get("ruleSearch") if branch == TYPE_SEARCH else source.get("ruleExplore")
        rules = rules if isinstance(rules, dict) else {}
        interval_ms = max(analysis["interval_ms"], self.policy.min_host_interval_ms)
        base_url = str(source.get("bookSourceUrl") or "")

        script_kind = _script_error_kind([
            source.get("searchUrl") if branch == TYPE_SEARCH else source.get("exploreUrl"),
            rules.get("bookList"), rules.get("bookUrl"), rules.get("tocUrl"),
        ])
        if script_kind:
            return StageCell("needs_client_test", script_kind, [], 0, None,
                             "JS_UNOBSERVABLE: 酷阅 js失效 属客户端运行时异常，本工具不执行 JS，不可判定"), None, None

        if branch == TYPE_SEARCH:
            search_url = str(source.get("searchUrl") or "").strip()
            if not search_url:
                return StageCell("failed", "SEARCH_URL_EMPTY", [GROUP_SEARCH_URL_EMPTY], 0, None, "searchUrl 为空"), None, None
            template = parse_search_url(search_url, base_url, str(rules.get("checkKeyWord") or "abc123"), 1)
            if template["blocking_reason"]:
                return StageCell("failed", "TEMPLATE_UNRESOLVABLE", [group_entry], 0, None, template["blocking_reason"]), None, None
            url, method, body, headers = template["url"], template["method"], template["body"], template["headers"]
        else:
            urls, err = parse_explore_urls(str(source.get("exploreUrl") or ""), base_url)
            if err == "DISCOVERY_RULE_EMPTY":
                return StageCell("failed", "DISCOVERY_RULE_EMPTY", [GROUP_DISCOVERY_URL_EMPTY], 0, None, "exploreUrl 非空但无可用发现 URL"), None, None
            if err == "JS_UNOBSERVABLE":
                return StageCell("needs_client_test", "JS_UNOBSERVABLE", [], 0, None, "发现页表达式静态不可求值，不执行 JS"), None, None
            url, method, body, headers = urls[0], "GET", "", {}

        response = self._request(url, source, stage, interval_ms, method, body, headers)
        if response is None:
            self.cancelled = True
            return StageCell("skipped", "BUDGET_EXHAUSTED", [], 0, None, "链路总预算耗尽，未判失效"), None, None
        evidence = make_evidence(stage, response)
        if not response.ok:
            return _cell_from_response(response, stage), None, evidence
        ok, _, matched, error_kind = check_rule_match(response.body, response.content_type, str(rules.get("bookList") or ""), analysis["rule_kinds"], branch)
        if not ok:
            if error_kind == "JS_RUNTIME_REQUIRED":
                return StageCell("needs_client_test", error_kind, [], response.latency_ms, stage, "JS_UNOBSERVABLE: 不执行脚本"), None, evidence
            if error_kind == "RULE_UNSUPPORTED":
                return StageCell("needs_client_test", error_kind, [], response.latency_ms, stage, "声明式规则不可静态判定，需客户端实测"), None, evidence
            evidence.matched_tokens = matched
            return StageCell("failed", "SEARCH_EMPTY" if branch == TYPE_SEARCH else "DISCOVERY_EMPTY", [group_entry], response.latency_ms, stage, "声明式规则明确 0 命中"), None, evidence
        book = extract_first_book(response.body, response.content_type, branch, rules, response.final_url or url)
        if not book:
            evidence.matched_tokens = matched
            return StageCell("failed", "SEARCH_EMPTY" if branch == TYPE_SEARCH else "DISCOVERY_EMPTY", [group_entry], response.latency_ms, stage, "命中列表但无法解析首条 bookUrl"), None, evidence
        evidence.matched_tokens = matched
        return StageCell("passed", None, [], response.latency_ms, stage, "首条早停命中"), book, evidence

    def _check_book(
        self,
        source: dict[str, Any],
        analysis: dict[str, Any],
        book: dict[str, str],
        prefix: str,
    ) -> tuple[StageCell, StageCell, StageCell, list[Evidence]]:
        """详情 → 目录 → 正文；返回三个 StageCell 与证据列表。"""
        settings = self.settings
        evidences: list[Evidence] = []
        interval_ms = max(analysis["interval_ms"], self.policy.min_host_interval_ms)
        info_rules = source.get("ruleBookInfo") if isinstance(source.get("ruleBookInfo"), dict) else {}
        toc_rules = source.get("ruleToc") if isinstance(source.get("ruleToc"), dict) else {}
        content_rules = source.get("ruleContent") if isinstance(source.get("ruleContent"), dict) else {}
        source_type = source.get("bookSourceType")
        prefix_group = lambda suffix: f"{prefix}{suffix}"

        # 1. 详情（仅 tocUrl 空时请求）
        if not settings.check_info:
            info = StageCell("skipped", None, [], 0, None, "checkInfo=false")
        elif book.get("tocUrl"):
            info = StageCell("passed", None, [], 0, None, "搜索/发现已提供 tocUrl，pass-through 零请求")
        elif _script_error_kind([info_rules.get("init"), info_rules.get("tocUrl"), info_rules.get("name")]):
            info = StageCell("needs_client_test", "JS_RUNTIME_REQUIRED", [], 0, None, "JS_UNOBSERVABLE: ruleBookInfo 涉脚本，不请求详情页")
        else:
            response = self._request(book["bookUrl"], source, "KUYUE_INFO", interval_ms)
            if response is None:
                self.cancelled = True
                info = StageCell("skipped", "BUDGET_EXHAUSTED", [], 0, None, "预算耗尽，未判失效")
            elif not response.ok:
                info = _cell_from_response(response, "KUYUE_INFO")
                evidences.append(make_evidence("KUYUE_INFO", response))
            else:
                toc_expr = str(info_rules.get("tocUrl") or "")
                toc_href = _extract_first_href(response.body, toc_expr) if toc_expr else ""
                item = _extract_first_item(response.body, response.content_type, str(info_rules.get("name") or ""))
                toc_json = str((item.get("tocUrl") or "") if isinstance(item, dict) else "")
                # Legado 语义：ruleBookInfo.tocUrl 为空时以详情页(bookUrl)作为目录入口，
                # 不把页面首个 <a>（常见为 javascript: 返回按钮）误当作目录地址。
                detail_url = response.final_url or book["bookUrl"]
                book["tocUrl"] = urljoin(detail_url, toc_href or toc_json or detail_url)
                if book["tocUrl"]:
                    info = StageCell("passed", None, [], response.latency_ms, "KUYUE_INFO", "详情页解析出目录地址")
                else:
                    info = StageCell("failed", "TOC_EMPTY", [GROUP_SITE_INVALID], response.latency_ms, "KUYUE_INFO", "详情页未能解析目录地址")
                evidences.append(make_evidence("KUYUE_INFO", response))

        # 2. 目录（bookSourceType==3(file) 跳过）
        if source_type == 3:
            toc = StageCell("not_applicable", None, [], 0, None, "文件型书源跳过目录与正文")
        elif not settings.check_info or not settings.check_category:
            toc = StageCell("skipped", None, [], 0, None, "checkInfo/checkCategory 关闭")
        elif not book.get("tocUrl"):
            toc = StageCell("skipped", info.error_kind, [], 0, None, "无 tocUrl，跳过目录")
        elif _script_error_kind([toc_rules.get("chapterList"), toc_rules.get("chapterUrl"), toc_rules.get("chapterName"), toc_rules.get("isVolume")]):
            toc = StageCell("needs_client_test", "JS_RUNTIME_REQUIRED", [], 0, None, "JS_UNOBSERVABLE: ruleToc 涉脚本，不请求目录页")
        else:
            response = self._request(book["tocUrl"], source, "KUYUE_TOC", interval_ms)
            if response is None:
                self.cancelled = True
                toc = StageCell("skipped", "BUDGET_EXHAUSTED", [], 0, None, "预算耗尽，未判失效")
            elif not response.ok:
                toc = _cell_from_response(response, "KUYUE_TOC", "TOC_EMPTY")
                if toc.status == "failed" and GROUP_SITE_INVALID not in toc.kuyue_groups:
                    group = book_failure_group(prefix, toc.error_kind) or check_failure_group(toc.error_kind, response.verdict)
                    if group:
                        toc.kuyue_groups.append(group)
                evidences.append(make_evidence("KUYUE_TOC", response))
            else:
                chapters = extract_chapter_items(response.body, response.content_type, toc_rules, response.final_url or book["tocUrl"])
                if chapters:
                    book["nextUrl"] = chapters[1]["url"] if len(chapters) >= 2 else chapters[0]["url"]
                    book["firstChapterUrl"] = chapters[0]["url"]
                    toc = StageCell("passed", None, [], response.latency_ms, "KUYUE_TOC", f"目录命中 {len(chapters)} 章（卷标题已过滤）")
                else:
                    toc = StageCell("failed", "TOC_EMPTY", [prefix_group("目录失效")], response.latency_ms, "KUYUE_TOC", "声明式规则 0 章（对应 TocEmptyException）")
                evidences.append(make_evidence("KUYUE_TOC", response))

        # 3. 正文（漫画型取图片列表）
        if source_type == 3:
            content = StageCell("not_applicable", None, [], 0, None, "文件型书源跳过目录与正文")
        elif not settings.check_category or not settings.check_content:
            content = StageCell("skipped", None, [], 0, None, "checkCategory/checkContent 关闭")
        elif not book.get("firstChapterUrl"):
            content = StageCell("skipped", toc.error_kind, [], 0, None, "无首章 URL，跳过正文")
        elif _script_error_kind([content_rules.get("content"), content_rules.get("replaceRegex")]) or str(source.get("jsLib") or "").strip() or str(source.get("loginUrl") or "").strip():
            content = StageCell("needs_client_test", "JS_RUNTIME_REQUIRED", [], 0, None, "JS_UNOBSERVABLE: 正文/图片依赖脚本或解密，不请求正文页")
        else:
            response = self._request(book["firstChapterUrl"], source, "KUYUE_CONTENT", interval_ms)
            if response is None:
                self.cancelled = True
                content = StageCell("skipped", "BUDGET_EXHAUSTED", [], 0, None, "预算耗尽，未判失效")
            elif not response.ok:
                content = _cell_from_response(response, "KUYUE_CONTENT", "CONTENT_EMPTY")
                if content.status == "failed" and GROUP_SITE_INVALID not in content.kuyue_groups:
                    group = book_failure_group(prefix, content.error_kind) or check_failure_group(content.error_kind, response.verdict)
                    if group:
                        content.kuyue_groups.append(group)
                evidences.append(make_evidence("KUYUE_CONTENT", response))
            else:
                items = extract_content_items(response.body, response.content_type, str(content_rules.get("content") or ""), source_type)
                if items:
                    content = StageCell("passed", None, [], response.latency_ms, "KUYUE_CONTENT", f"正文/图片命中 {len(items)} 项")
                else:
                    content = StageCell("failed", "CONTENT_EMPTY", [prefix_group("正文失效")], response.latency_ms, "KUYUE_CONTENT", "正文/图片 0 命中（对应 ContentEmptyException）")
                evidences.append(make_evidence("KUYUE_CONTENT", response))
        return info, toc, content, evidences

    def run(self, source: dict[str, Any], analysis: dict[str, Any], s0_passed: bool = True) -> KuyueOutcome:
        """执行酷阅链路模拟；返回诊断 outcome，绝不修改 verdict/disposition。"""
        matrix = StageMatrix()
        evidences: list[Evidence] = []
        settings = self.settings
        # 静态模式或未通过门禁：只产出静态推导，绝不伪造 passed/failed
        if not s0_passed or self.policy.mode == "static":
            return KuyueOutcome(matrix, [], None, False, [], True)
        # 离线仅推导 needs_client_test / not_applicable / skipped，绝不伪造 passed/failed
        script_search = _script_error_kind([source.get("searchUrl"), source.get("ruleSearch", {}).get("bookList") if isinstance(source.get("ruleSearch"), dict) else ""])
        script_discovery = _script_error_kind([source.get("exploreUrl"), source.get("ruleExplore", {}).get("bookList") if isinstance(source.get("ruleExplore"), dict) else ""])
        has_explore = bool(str(source.get("exploreUrl") or "").strip()) or bool(source.get("ruleExplore"))
        matrix.search = StageCell("needs_client_test" if script_search else "skipped", script_search, [], 0, None, "静态模式不发起链路请求")
        matrix.discovery = StageCell("needs_client_test" if script_discovery else ("not_applicable" if not has_explore else "skipped"), script_discovery, [], 0, None, "静态模式不发起链路请求")
        matrix.info = StageCell("skipped", None, [], 0, None, "静态模式不发起链路请求")
        matrix.toc = StageCell("not_applicable" if source.get("bookSourceType") == 3 else "skipped", None, [], 0, None, "静态模式不发起链路请求")
        matrix.content = StageCell("not_applicable" if source.get("bookSourceType") == 3 else "skipped", None, [], 0, None, "静态模式不发起链路请求")
        return KuyueOutcome(matrix, [], None, False, [], True)

    def run_online(self, source: dict[str, Any], analysis: dict[str, Any]) -> KuyueOutcome:
        """在 probe/full 模式下在线执行声明式链路。"""
        matrix = StageMatrix()
        evidences: list[Evidence] = []
        settings = self.settings

        # 可选域名预检
        if settings.check_domain:
            reachable, cancelled, reason = self.check_domain_reachable(source)
            evidences.append(Evidence(stage="KUYUE_DOMAIN", message_digest=reason, error_kind=None if reachable else "DOMAIN_UNREACHABLE"))
            if cancelled:
                matrix.search = StageCell("skipped", None, [], 0, "KUYUE_DOMAIN", reason)
                matrix.discovery = StageCell("skipped", None, [], 0, "KUYUE_DOMAIN", reason)
            elif not reachable:
                cell = StageCell("failed", "DOMAIN_UNREACHABLE", [GROUP_DOMAIN_INVALID], 0, "KUYUE_DOMAIN", reason)
                matrix.search = cell
                matrix.discovery = StageCell("failed", "DOMAIN_UNREACHABLE", [GROUP_DOMAIN_INVALID], 0, "KUYUE_DOMAIN", reason)
                groups = [GROUP_DOMAIN_INVALID]
                elapsed = int((time.monotonic() - self.started) * 1000)
                return KuyueOutcome(matrix, groups, settings.timeout_ms + elapsed, False, evidences, True)

        has_explore = bool(str(source.get("exploreUrl") or "").strip()) or bool(source.get("ruleExplore"))
        search_book: dict[str, str] | None = None
        discovery_book: dict[str, str] | None = None

        if settings.check_search:
            cell, book, ev = self._branch_request(source, analysis, TYPE_SEARCH)
            matrix.search = cell
            search_book = book
            if ev:
                evidences.append(ev)
        else:
            matrix.search = StageCell("skipped", None, [], 0, None, "checkSearch=false")

        if settings.check_discovery:
            if not has_explore:
                matrix.discovery = StageCell("not_applicable", None, [], 0, None, "无 exploreUrl/ruleExplore，不要求发现分支")
            elif settings.quick_mode and matrix.search.status == "failed":
                matrix.discovery = StageCell("skipped", None, [], 0, None, "quickMode=true：搜索分支失败即停")
            else:
                cell, book, ev = self._branch_request(source, analysis, TYPE_DISCOVERY)
                matrix.discovery = cell
                discovery_book = book
                if ev:
                    evidences.append(ev)
        else:
            matrix.discovery = StageCell("skipped", None, [], 0, None, "checkDiscovery=false")

        branches = []
        if search_book:
            branches.append((TYPE_SEARCH, search_book))
        if discovery_book:
            branches.append((TYPE_DISCOVERY, discovery_book))
        if branches:
            first_key = "search" if branches[0][0] == TYPE_SEARCH else "discovery"
            entry_branch = "both" if len(branches) == 2 else first_key
            # 顺序模式先搜索后发现；矩阵 info/toc/content 记录首个通过分支的链路结果
            for prefix, book in branches:
                info, toc, content, chain_ev = self._check_book(source, analysis, book, prefix)
                evidences.extend(chain_ev)
                if prefix == branches[0][0]:
                    matrix.info, matrix.toc, matrix.content = info, toc, content
        else:
            entry_branch = None
            matrix.info = StageCell("skipped", None, [], 0, None, "无首条书，跳过详情")
            matrix.toc = StageCell("skipped", None, [], 0, None, "无首条书，跳过目录")
            matrix.content = StageCell("skipped", None, [], 0, None, "无首条书，跳过正文")
        matrix.entry_branch = entry_branch

        groups: list[str] = []
        for cell in (matrix.search, matrix.discovery, matrix.info, matrix.toc, matrix.content):
            for group in cell.kuyue_groups:
                if group not in groups:
                    groups.append(group)

        source_type = source.get("bookSourceType")
        primary_ok = matrix.search.status == "passed" or matrix.discovery.status == "passed"
        if source_type == 3:
            chain_ok = matrix.info.status == "passed"
            applicable_ok = chain_ok
        else:
            chain_ok = (matrix.info.status == "passed" and matrix.toc.status == "passed" and matrix.content.status == "passed")
            applicable_ok = chain_ok
        matrix.all_four_pass = bool(primary_ok and applicable_ok)
        if matrix.all_four_pass:
            matrix.all_four_pass_reason = "搜索或发现入口通过，详情/目录/正文全部通过" + ("（文件型跳过目录/正文）" if source_type == 3 else "")
        else:
            parts = [f"{name}={cell.status}" for name, cell in (
                ("search", matrix.search), ("discovery", matrix.discovery),
                ("info", matrix.info), ("toc", matrix.toc), ("content", matrix.content),
            ) if cell.status in ("failed", "needs_client_test", "skipped") or name in ("info", "toc", "content")]
            matrix.all_four_pass_reason = "未达四端全通：" + "，".join(parts) + ("；文件型书源跳过目录/正文" if source_type == 3 else "")

        elapsed = int((time.monotonic() - self.started) * 1000)
        respond_time = elapsed if matrix.all_four_pass else settings.timeout_ms + elapsed
        return KuyueOutcome(matrix, groups, respond_time, self.cancelled, evidences, True)
