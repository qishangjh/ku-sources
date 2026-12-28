# Node 规则引擎模板解析与权威校验引擎对齐（第二轮）

- 任务编号：`TASK-2026-12-28-03`
- 分支：`node-template-parsing-alignment`（基线 `main@46b2f3d`，PR #5/#6 已合并）
- 规则语义基准：`HapeLee/legado-with-MD3@0fa3bcb`（酷阅 `qishangjh/CalibreMD3` 快照仅作对照，与上游逐字节一致，校验基准以上游为准）
- Python 语义参考：`scripts/validation/templates.py`、`scripts/validation/kuyue.py`（PR #6 定稿，本阶段未修改）

## 1. 变更与模块

| 文件 | 变更 |
|---|---|
| `tools/mvp/src/templateParser.js`（新增） | 纯函数模板解析：`splitTrailingOptions`、`parseLooseOptions`、`expandPageBrackets`、`substituteTemplates`、`fillTemplate`、`validateRequestUrl`、`safeUrlField`、`parseSearchUrl`、`parseExploreUrls` |
| `tools/mvp/src/rules.js` | `fillTemplate` 委托 `templateParser`，消除两套占位符语义漂移 |
| `tools/mvp/src/check.js` | `parseSearchUrl`/`parseExploreUrls`/`expandPageBrackets` 委托 `templateParser`；搜索/发现/详情/目录/正文分支全部经 `guardedHttpRequest`/`guardedHttpGet` 预检；非法选项块输出 `TEMPLATE_UNRESOLVABLE` 结构化诊断 |
| `tools/mvp/test/templateAlignment.test.js`（新增） | 8 项对齐回归 + 656 条全量静态扫描 + 12 条真实样本 + fetch 打桩断言生产路径不传脏 URL |

## 2. 对齐点

### 2.1 搜索选项块

`splitTrailingOptions` 从右向左定位尾部 `,{...}`（排除分页括号 `<,{{page}}.html>` 与 `{{`），按引号/转义/嵌套深度校验配平；截断块仅在呈现键值特征时剥离。解析顺序：① `JSON.parse`；② 受限安全解析单引号/无引号键的扁平对象字面量（仅字符串/数字/布尔/null，**禁止 `eval`/`new Function`/`vm` 动态执行**）；③ 失败时返回 `blocking_reason` + `error_kind: 'TEMPLATE_UNRESOLVABLE'` 并剥离 `,{...}`，**不再静默按 GET 继续**。`headers` 继续只允许 `User-Agent`/`Referer`/`Accept`/`Accept-Language` 白名单并脱敏。

### 2.2 占位符与分页括号

- `expandPageBrackets`：`<a,b,c>` 1-based、超界取最后一项；归一化 `<{{page}}>` / `<1>` 包裹尖括号。
- `fillTemplate` / `substituteTemplates`：`{{key}}`、`{{encodeURIComponent(key)}}`、`{{encodeURI(key)}}`、`{{page}}`、`{{page-1}}` 与 `evalPageExpression` 等价的 `page` 四则算术表达式；无 `eval`，不解析/执行 JS 表达式。对 `options.body` 与 `options.headers` 同样替换。
- `@js:` / `@webjs:` / `<js>` 搜索模板继续按既有脚本规则与沙箱策略处理，不新增脚本执行能力。

### 2.3 发现 URL 与请求前预检

`parseExploreUrls` 支持 JSON 数组（含截断回退提取 `"url"` 字段）、`title::url` 多行、纯 URL；统一 `resolveItem`（剥离尾部选项、展开分页括号与占位符、跳过非法项与未解析占位符、去重），含 `{{java.` / `@js:` 保持既有 `JS_UNOBSERVABLE` / `needs_client_test` 语义。

`validateRequestUrl` 要求 `http/https` 且主机合法，不含控制字符/空白/`<`/`>`/`{{`/`}}`；在 `urlGuard` 与网络请求之前执行，命中则返回 `INVALID_URL` / `TEMPLATE_UNRESOLVABLE` 结构化日志，不消耗网络预算。`checkSource` 所有分支（搜索/发现/详情/目录/正文）均经 `guardedHttpRequest`/`guardedHttpGet` 预检；阻断场景的 `url` 展示字段经 `safeUrlField` 剥离 `,{...}`、换行、尖括号与模板并脱敏。

### 2.4 真实语料修复前后对照（656 条）

按 `fillTemplate(expandPageBrackets(...))` 后处理口径统计（keyword=「我的」，发现取前 3 候选）：

| 指标 | 修复前 | 修复后 |
|---|---:|---:|
| 含 `<`/`>`/`{{`/`}}`/`,{` 的搜索 URL | 21 | **0** |
| 含脏字符的发现 URL | 53 | **0** |
| 受影响书源数 | 38 | **0** |
| 结构化 `blocking_reason` | 0 | 51 |

代表样本：`三八小说2`（多行 POST + `{{key}}` → `POST`、`searchtype=all&searchkey=%E6%88%91%E7%9A%84`；18 条发现 URL 含 `<,{{page}}.html>` 正确展开）、`笔趣阁7`（`{'webView': true}` 受限解析为 GET，不再把选项块拼进 URL）、`自制书源【永久有效】`（`page=<{{page}}>` 归一化为 `page=1`）、`笔趣阁124`（`{{encodeURIComponent(key)}}` 替换）。

## 3. 仍然存在的跨引擎差异（P2-6 记录，不改 Python）

1. **Node 脚本实测分支**：Node `parseSearchUrl` 对 `@js:` 返回 `{ script }` 供 `scriptProbe` 在独立低权限进程执行；Python 直接返回脚本类 `blocking_reason` → `needs_client_test`。均不执行不可信脚本，语义边界一致。
2. **URL 编码差异**：Node `new URL()` 会对非 ASCII 路径/查询值做百分号编码（如 `cat=华语` → `cat=%E5%8D%8E%E8%AF%AD`），Python `urljoin` 保留 Unicode；请求等价。
3. **尾随 `?` 归一化**：Node `new URL()` 保留空查询串 `?`（如 `笔趣阁92` `s.php?`），Python `urljoin` 去掉；不影响请求目标。
4. **受限选项解析细节**：Python `parse_loose_options` 使用正则逐对匹配，Node 使用受限 tokenizer；覆盖范围相同（扁平字符串/数字/布尔/null），嵌套或含代码一律阻断。
5. **JS 片段发现项**：Python 对含 JS 表达式字符串的发现项可能保留字面量 URL，Node 统一跳过或归类 `JS_UNOBSERVABLE`；Node 更保守，不向网络层发送表达式片段。
6. **不执行范围**：`@js:` 联网、`{{java.*}}`、`@webjs:`、`<js>` 一律保持 `needs_client_test` / `JS_RUNTIME_REQUIRED`，不得借模板对齐扩大脚本执行能力。
