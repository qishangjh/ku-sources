# Python 权威校验引擎模板/发现 URL 解析修复说明

- 任务编号：`TASK-2026-12-28-02`
- 分支：`fix/validator-template-parsing`（基线 `main@e181cdf`）
- 规则语义基准：`HapeLee/legado-with-MD3@0fa3bcb`；酷阅（`qishangjh/CalibreMD3`）快照仅作对照，与上游逐字节一致，校验基准以上游为准。
- 涉及模块：`scripts/validation/templates.py`、`scripts/validation/kuyue.py`、`scripts/validation/probe.py`

## 1. `searchUrl` 选项块与模板语义

Legado 允许在搜索地址尾部附加 `,{...}` JSON 选项块，例如「三八小说2」：

```json
"/search.html,{\n  \"body\": \"searchtype=all&searchkey={{key}}\",\n  \"method\": \"POST\"\n}"
```

`split_trailing_options` 从右向左定位尾部 `,{`（排除分页括号 `<,{{page}}.html>` 与 `{{` 模板），按引号/转义/嵌套深度校验对象配平。解析顺序：

1. 首选 `json.loads`（支持多行、嵌套 `headers`、字符串内 `{{key}}`）；
2. 非严格 JSON（单引号、无引号键、扁平键值）由 `parse_loose_options` 做**受限安全解析**——仅字符串/数字/布尔/null，禁止代码执行、函数调用与嵌套对象；不使用 `eval`/`exec`；
3. 无法安全解析时返回 `blocking_reason`，且 `url` 字段经 `safe_url_field` 剥离 `,{...}`、换行、`<`/`>` 与未解析模板，绝不把选项块拼进请求 URL。

`method` / `body` / `headers` 按原语义应用，`headers` 仍只保留 `HEADER_WHITELIST` 白名单头并做 `redact_string` 脱敏。

### 占位符与分页括号

- `expand_page_brackets(expr, page)`：`<a,b,c>` 按 **1-based** 取第 `page` 项，超界取最后一项（对齐 Node `expandPageBrackets`）；`<,{{page}}.html>` 在第 1 页为空串；同时归一化 `<{{page}}>` / `<1>` 这类模板包裹尖括号。
- `substitute_templates`：替换 `{{key}}`（`urllib.parse.quote(keyword, safe="")`）、`{{encodeURIComponent(key)}}`、`{{encodeURI(key)}}`、`{{page}}`、`{{page-1}}` 及 `eval_page_expression` 支持的 `page` 四则算术表达式；无 `eval`。
- `validate_request_url`：解析结果必须是 `http/https` 且主机合法，不含控制字符/空白/`<`/`>`/`{{`/`}}`；否则返回 `blocking_reason`，不进入请求层。
- `@js:` / `@webjs:` / `<js>` 搜索模板继续拒绝执行，返回脚本类 `blocking_reason`。

## 2. `exploreUrl` 三种格式

`parse_explore_urls(expr, base_url)` 返回 `(urls, error)` 签名不变：

| 格式 | 示例 | 处理 |
|---|---|---|
| JSON 数组 | `[{"title":"玄幻","url":"/XuanHuan/<,{{page}}.html>"}]` | 逐项取 `url` 或字符串项；截断/非法 JSON 用 `"url"` 字段正则回退提取，无结果返回 `JS_UNOBSERVABLE` |
| `title::url` 多行 | `最近更新::http://.../{{page}}.html` | 按行 `partition("::")`，跳过空项与 `-` |
| 纯 URL | `/rank.html` | 单项按 `bookSourceUrl` `urljoin` |

每项展开 `<a,b,c>`（page=1）、替换 `{{page}}`/`{{page-1}}`、剥离尾部 `,{...}` 选项块（发现分支仅 GET 取首屏），再 `urljoin` 与 `validate_request_url`；含 `@js:` / `{{java.` 等脚本表达式返回 `JS_UNOBSERVABLE`，含无法解析占位符/非法 URL 的项跳过。发现分支 `_branch_request` 使用修复后的 `urls[0]`，不再请求含 `<`/`{{`/换行的 URL。

## 3. `INVALID_URL` 与 `INTERNAL_ERROR` 边界

`http_get` 在消耗请求预算/等待限速之前先做 `validate_request_url` 预检；命中直接返回 `ProbeResponse(ok=False, error_kind="INVALID_URL", verdict="unknown")`。异常捕获新增 `http.client.InvalidURL` 与 `UnicodeError`，同样归类 `INVALID_URL`，不再冒泡到 `validate_sources.py` 的兜底 `except Exception` 变成 `INTERNAL_ERROR`。

`INTERNAL_ERROR` 仅保留给真正未预期的内部异常；解析类软失败进入既有 `TEMPLATE_UNRESOLVABLE` / `JS_RUNTIME_REQUIRED` / `INVALID_URL` 分类与 `REVIEW` / `QUARANTINE` 判定，不放宽判定矩阵。

## 4. 已知限制与跨引擎差异（状态更新：TASK-2026-12-28-03 已完成 Node 对齐）

- **已对齐**：Node `tools/mvp/src/templateParser.js` 已实现等价 `splitTrailingOptions` / `parseLooseOptions` / `expandPageBrackets` / `substituteTemplates` / `validateRequestUrl` / `safeUrlField`；非法选项块不再静默回退 GET，改为 `TEMPLATE_UNRESOLVABLE` 结构化诊断；`fillTemplate` 已支持 `encodeURIComponent(key)`、`encodeURI(key)` 与 page 算术表达式；`parseExploreUrls` 三种格式与请求前预检已对齐。详见 `docs/rules-engine/NODE-TEMPLATE-ALIGNMENT.md`。
- **仍存差异（不改 Python）**：Node `scriptProbe` 对 `@js:` 提供独立低权限进程实测分支，Python 直接返回脚本类 `blocking_reason`；Node `new URL()` 对非 ASCII 路径/查询值做百分号编码并保留空查询串 `?`，请求语义等价；Python 对含 JS 表达式字符串的发现项可能保留字面量 URL，Node 统一跳过或归类 `JS_UNOBSERVABLE`（更保守）。
- **共同限制**：不执行书源 JS；`@js:`、`<js>`、`@webjs:`、`{{java.` 与复杂 JS 表达式仍归类 `JS_RUNTIME_REQUIRED` / `JS_UNOBSERVABLE`，需客户端实测；受限选项解析仅覆盖扁平键值，嵌套对象且含单引号/无引号键的非法 JSON 返回 `blocking_reason`。
