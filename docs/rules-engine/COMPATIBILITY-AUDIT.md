# ku-sources 现有规则引擎兼容性审计

- 审计基线：`origin/main` 提交 `2379e14`（`rules-engine-poc` 分支从此基线创建）
- 审计对象：`tools/mvp/src/` 现有 Node.js + Cheerio + `node:vm` 规则引擎及校验入口
- 证据来源：
  - 源码审计：`tools/mvp/src/{rules,jsonPath,jsRuntimeCore,jsSandbox,sandboxProcess,sandboxWorker,scriptHttpWorker,check,fetch,urlGuard}.js`
  - 实测对照：`poc/rules-engine/run-tests.js`（12/12 通过，`results/test-results.json`）
  - 真实语料编译统计：`poc/rules-engine/run-corpus.js`（`results/corpus-results.json`）
  - 性能基准：`poc/rules-engine/bench.js`（`results/benchmark-results.json`）
- 状态定义：
  - **已支持**：源码实现且 POC 有实测证据（或明确标注仅源码审计）
  - **部分支持**：有实现但存在子集限制、缺陷或仅覆盖部分调用路径
  - **不支持**：源码无实现或明确拒绝
  - **未验证**：没有实测证据，不做推断

> 重要边界：本审计只读生产源码，未修改任何生产默认执行路径；统计“真实语料”为编译期语法统计，不是运行时兼容率。
> 上游语义基准（2026-12-28 切换）：`HapeLee/legado-with-MD3@0fa3bcb`；酷阅（`qishangjh/CalibreMD3`）当前 `main` 快照与上游逐字节一致，校验基准以上游为准。

## 1. 总体结论摘要

| 能力域 | 结论 |
|---|---|
| CSS/声明式选择器 | 覆盖常见上游 `HapeLee/legado-with-MD3@0fa3bcb`（Legado/酷阅）子集，Cheerio 实测支持 `:contains/:first/:eq/:lt` 等；`!n` 排除存在实现缺陷 |
| JSONPath | 仅手写子集（键、索引、通配、递归、多键）；不支持过滤表达式、切片、函数、比较运算 |
| JS 脚本执行 | 支持 `@js:` 前缀/内联、`<js>` 块及声明式前缀；默认只读路径与 `scriptProbe` 路径语义不同；`@webjs:` 只识别不执行 |
| JS 语法 | Node 22 支持现代 ES 语法（class/for-of/async 等），但 `scriptProbe` 路径存在“含 `return` 的函数声明返回空串”缺陷 |
| `jsLib` | **已支持**（2026-12-28，见 `NODE-ENGINE-UPGRADE.md` §2）：同上下文加载、支持 `this.java`、2MiB payload / 256MB 堆、分阶段错误诊断 |
| Java binding | 仅实现常用子集；2026-12-28 第一轮已补齐 `timeFormat`/`t2s`/`getElements`/`getStringList`/`base64DecodeToByteArray`/`ajaxAll` 六个高频方法（返回类型见 `NODE-ENGINE-UPGRADE.md` §4）；其余未实现方法统一返回 `JAVA_API_UNSUPPORTED` 结构化诊断 |
| 多阶段/变量 | `scriptProbe` 下 `java.put/java.get` 经 `sharedVars` 可跨阶段传递；默认只读路径不含 `put/get` API |
| 网络与安全 | 统一走 `fetch.js + urlGuard.js`；默认 JS 在独立低权限进程；但 `checkSource(scriptProbe:true)` 注入 `syncHttp` 后实际走同进程 `sandbox_compat` 路径 |
| 高级 Legado 字段 | `loginUrl/loginCheckJs/bookSourceHeader/sourceRegex/replaceRegex/preUpdateJs/callBackJs/webJs/nextTocUrl/nextContentUrl/jsLib` 在核心引擎均未实现 |

## 2. 声明式规则（CSS / Legado 子集）

### 2.1 已支持 / 部分支持 / 不支持清单

| 能力 | 状态 | 源码位置 | 审计与实测说明 |
|---|---|---|---|
| `@css:` 前缀 | 已支持 | `rules.js:255,293` | 解析前剥离；POC 声明式 16 条表达式中 15 条与 JVM 一致，1 条验证 Node `!n` 缺陷 |
| `class.` / `id.` / `tag.` / `-class.` | 已支持 | `rules.js:95-110` | 转成 CSS 选择器（`.x` / `#x` / `x` / `:not(.x)`）；POC 实测一致 |
| 标准 CSS 选择器与组合器 | 已支持 | `rules.js:11` Cheerio | 依赖 Cheerio/css-select；实测 `:contains/:first/:eq/:lt`、`div > a` 可用；完整 CSS4 伪类集合未逐一验证 |
| 链式 `@` 操作 | 已支持 | `rules.js:177-225` | `class.info@tag.h1@text` 等双端一致 |
| 末尾数字索引 / 负数索引 | 已支持 | `rules.js:120-124,160-163` | `tag.a.0`、`tag.a.-1` 双端一致 |
| `!n` 排除索引 | **已支持**（2026-12-28 修复） | `rules.js` `excludeByIndex` | 修正 Cheerio `.filter(fn)` 回调签名 `(index, element)` 与越界处理；POC 16 条声明式表达式与 JVM 100% 一致；另修复 `class.odd.0` / `id.x.-1` 末尾数字索引误判 |
| `text.关键词` 最小元素 | 已支持 | `rules.js:168-194` | 支持属性读取时上溯最近带属性祖先；POC 实测一致 |
| `&&` 合并 / `||` 回退 | 已支持 | `rules.js:56-72,275-305` | `splitTop` 不切分 `<js>` 内部；POC 实测 `||` 回退一致 |
| `##regex##replacement##` | 部分支持 | `rules.js:74-89` | 支持 `##re##` 删除与 `##re##rep##` 全局替换；正则 flags、Legado 更复杂的替换/引号/转义语义未完整验证；无匹配时返回原值 |
| `{{...}}` 变量占位 | 部分支持 | `rules.js:311-317`；`check.js:84,179-184` | 有 `fillTemplate`，但 `evaluateRule` 未统一处理；搜索 URL 支持 `{{key}}/{{page}}`，JSON 字段支持 `{{$.field}}`；通用规则后处理未验证 |
| 分页括号 `<a,b,c>` | 部分支持 | `check.js:94-101` | 仅在搜索/发现 URL 展开，按 1-based page 取项 |
| 属性/文本操作算子 | 已支持 | `rules.js:134-152` | `text/textNodes/html/outerHtml/all`、`href/src/rel/title/alt/value/style/data-src/data-*/name/id/class/content/type/role/attr(name)`；POC 实测 `text/html/textNodes/@data-id` 一致 |
| `@js:` 前缀、`<js>` 块、内联 `@js:` | 部分支持 | `rules.js:13-54,286-294`；`check.js` 多处 | 解析器只识别/切分，不执行；内联 `@js:` 通过 `extractInlineJs` 提取并交给调用方沙箱。混合声明式 + `<js>` 时仅取 `<js>` 前声明式前缀（`rules.js:255,293`）；`<js>` 中间位置/多个块/复杂拼接未验证 |
| `@webjs:` | **不支持执行** | `rules.js:41,44-46,48-54` | `isScriptRule` 会识别为脚本规则，但 `extractJs` 只处理 `@js:` 与 `<js>`，返回 `null`；无实际 `@webjs:` 执行路径 |
| 嵌套/完整 Legado 选择器语法 | 未验证 | — | 仅覆盖 POC 16 条与既有单元测试范围；未对 656 个真实源逐条与 Legado/KUreader 原始实现做运行时等价对照 |

### 2.2 源码审计关键点

- 解析入口：`evaluateRule`（`rules.js:267-309`）、`selectElements`（`rules.js:246-265`）。
- HTML 解析：`cheerio.load(html, { xml: { decodeEntities: false } })`（`rules.js:241-243`）。
- 多元素文本转字符串：`toText` 对集合按元素 `text().trim()` 后换行拼接（`rules.js:227-235`）；`text` 算子直接 `cur.text()` 为无分隔拼接（`rules.js:144`）。这导致双引擎对照需要精确对齐（见 POC 对比）。
- 行级 HTML 提取：`extractFirstBook` 对候选行 `$.html(el)` 后重新 `loadDoc` 再求值（`check.js:280-299`）。

## 3. JSONPath 与 JSON 规则

| 能力 | 状态 | 源码位置 | 说明 |
|---|---|---|---|
| `$` 根 / 无前缀字段路径 | 已支持 | `jsonPath.js:6-17` | 支持 `$.a.b`、`a.b`；`@json:` 前缀剥离 |
| `.key` / `.*` / 多级路径 | 已支持 | `jsonPath.js:19-33` | 数组节点对每个对象元素取 key（`jsonPath.js:47-50`） |
| `[i]` / `[i,j]` 索引 | 已支持 | `jsonPath.js:28-29` | 仅非负整数索引；不支持负索引/切片 |
| `[key,key2]` 键选择 | 已支持 | `jsonPath.js:30-31` | 去掉引号后按键取值 |
| `[*]` / `$.[*]` | 已支持 | `jsonPath.js:17,30` | 数组/对象值展开 |
| `..key` / `..*` 递归 | 已支持 | `jsonPath.js:19,24,54-63` | 深度优先遍历；未定义循环对象保护（JSON 输入天然无循环） |
| 过滤表达式 `[?(@.x)]`、切片、函数 `length()`、算术/比较 | **不支持** | `jsonPath.js:19-34` | 含过滤/切片的路径会在 token 解析失败返回 `{ok:false}` |
| JSON 规则中的脚本字段 | 部分支持 | `check.js:128-205` | `bookList` 与 `getField` 支持 `<js>`/`@js:` 时在 `scriptProbe` 下执行；未开启则记 `needs_client_test` |
| JSON 目录解析 | 部分支持 | `check.js:689-705` | JSON 目录只取 `chapterList` 首候选 `$` 路径，章节名按 `chapterName` 去符号后取属性，或回退 `chaptername/title/name`；章节 URL 等字段未完整解析 |

> 实测：POC 9 条 JSONPath 表达式双端结果一致；上述不支持项没有用真实语料逐条跑运行时（标记为“不支持/未验证”，不作为运行时通过率）。

## 4. JS 执行机制与 Java binding

### 4.1 执行路径与机制

| 机制 | 状态 | 源码位置 | 说明 |
|---|---|---|---|
| `@js:` 前缀脚本 | 已支持（部分 API） | `rules.js:48-54`；`jsRuntimeCore.js` | `extractJs` 返回函数体；`runJsAsync` 执行后取 `result`/输出变量 |
| 内联 `@js:` 后缀 | 已支持（部分 API） | `rules.js:18-40,286-294` | 声明式前缀结果作为 `result` 传入脚本；引号/括号内 `@js:` 不切分 |
| `<js>...</js>` | 部分支持 | `rules.js:42,48-54`；`check.js` | 只提取第一处块；声明式部分作为 `result` 的路径有限；多个串联块/嵌套未验证 |
| 表达式 vs 语句模式 | 部分支持 | `jsRuntimeCore.js:334-355` | 先尝试 `(function(){ return (${code}); })()`；失败后语句包装。`probe` 路径对含 `return` 的代码存在返回空串缺陷（见 §6） |
| `jsLib` 公共库 | **不支持（未接入）** | 全仓 grep：仅 `tools/web/public/js/formSchema.js:98` | `tools/mvp/src` 无加载/拼接逻辑；POC 实测 `wrap is not defined`；JVM POC 已验证“先执行 jsLib 再执行脚本”可工作 |
| `scriptProbe` 脚本实测开关 | 部分支持（默认关闭） | `check.js:352-367` | 默认只读路径不联网；开启后允许受控 `java.ajax`，但注入 `syncHttp` 后走同进程 `node:vm` `sandbox_compat` 路径 |
| 只读沙箱（`probe=false`） | 已支持 | `jsRuntimeCore.js:155-183`；`sandboxProcess.js` | 独立 nobody 子进程、最小 env、空 cwd、只读 Node 权限模型、ulimit、64MB 堆、禁 fetch/字符串生成代码/冻结内置原型；`java` 只有 `getElement/getAllElement/getString/getHtml/getUrl/log/toast` |
| 脚本实测沙箱（`probe=true`） | 部分支持 | `jsRuntimeCore.js:185-361`；`jsSandbox.js:35-58` | 独立子进程运行时可调用 `java.ajax/post/put/get/...`；但父进程 `checkSource` 直接注入 `syncHttp` 时退化为同进程 `vm`，并记录 `sandbox_compat` 事件 |
| 超时 | 已支持 | `jsRuntimeCore.js:14-16`；`sandboxProcess.js:100-165` | 默认 3s / probe 默认 8s、上限 15s；Node 隔离进程超时会被杀；实测 `while(true){}` timeout=1000ms 返回约 955ms `JS_SANDBOX_TIMEOUT` |
| 请求上限 | 已支持 | `jsRuntimeCore.js:188,217-221` | 默认 8、上限 20；POC 实测 `maxRequests=2` 第 3 次调用报 `JS_PROBE_REQUEST_LIMIT`，JVM 桥接只发出 2 次请求 |
| 异常/错误归类 | 已支持 | `jsRuntimeCore.js` / `check.js` | `JS_SANDBOX_TIMEOUT`、`JS_PROBE_REQUEST_LIMIT`、`JS_SANDBOX_NETWORK_BLOCKED`、`JS_SANDBOX_ERROR`、`JS_PROBE_NETWORK_ERROR` 等；脚本日志/错误做脱敏 |

> 上表为审计基线 `2379e14` 状态；2026-12-28 第一轮生产升级后，堆上限由 64MB 提高至 256MB、payload 上限提高至 2MiB，`jsLib` 已接入，生产路径不再有 `sandbox_compat` 降级；最新口径以 `NODE-ENGINE-UPGRADE.md` 为准。并发最坏内存按 `并发数 × 256MB` 估算。

### 4.2 Java binding 对比（Node 现有 vs Legado/真实语料静态统计）

真实语料 `sources/full-670-normalized.json` 的规则与 jsLib 文本中共出现 **1801 次 `java.*()` 调用、54 个不同方法名**（静态文本统计，不等于运行成功次数）。按调用次数排序，前 15 为：

| 方法 | 调用次数 | Node probe 现有实现 | JVM POC |
|---|---:|---|---|
| `java.get` | 266 | 已支持（URL 时 GET 请求 / 否则读变量） | 已支持（变量） |
| `java.put` | 260 | 已支持 | 已支持 |
| `java.ajax` | 240 | 已支持（统一走安全网络层） | 已支持（Node 桥接） |
| `java.getString` | 226 | 已支持（选择器/JSONPath 子集） | 已支持（选择器/JSONPath 子集） |
| `java.log` | 173 | 已支持 | 已支持（事件记录） |
| `java.md5Encode` | 85 | 已支持 | 已支持 |
| `java.toast` | 62 | 已支持（转 log） | 已支持（事件记录） |
| `java.timeFormat` | 50 | **已支持**（`yyyy/MM/dd HH:mm` + 自定义格式/UTC） | 占位返回入参（非真实格式化） |
| `java.base64Decode` | 38 | 已支持 | 已支持 |
| `java.refreshExplore` | 35 | **未实现** | **未实现** |
| `java.t2s` | 32 | **已支持**（OpenCC Apache-2.0 映射，无台湾用词排除表） | 占位返回入参（非真实简繁转换） |
| `java.longToast` | 25 | **未实现** | 已支持（事件记录） |
| `java.getElements` | 24 | **已支持**（返回元素对象数组） | **未实现** |
| `java.setContent` | 20 | **未实现** | **未实现** |
| `java.ajaxAll` | 20 | **已支持**（经受控 `syncHttp`，请求上限内） | **未实现** |
| `java.createSymmetricCrypto` | 20 | **未实现** | **未实现** |

- 现有 Node probe 已提供的方法名覆盖 1801 次调用中的 **1411 次（78.3%）**，其余 **390 次、41 个方法**未实现（包括 `aesBase64DecodeToString`、`toNumChapter`、`getStringList`、`base64DecodeToByteArray`、`startBrowser/startBrowserAwait/webView` 等加密与浏览器/刷新 API）。
- 源码证据：`jsRuntimeCore.js:117-153`（基础 `java`）、`jsRuntimeCore.js:256-287`（probe 扩展）、`jsRuntimeCore.js:296-306`（cookie/cache）、`jsRuntimeCore.js:307-321`（`org.jsoup.Jsoup` 最小伪绑定）。
- **注意：78.3% 是“方法名被现有实现覆盖”的静态比例，不是脚本运行成功率；** 真实运行成功率未在全部书源上实测（未验证）。另外 jsLib 中的调用若依赖公共库，当前 Node 因未加载 jsLib 仍会直接失败。

### 4.3 变量传递、登录态、请求头

| 能力 | 状态 | 证据 |
|---|---|---|
| 跨阶段变量 `java.put/java.get` | 已支持（仅 `scriptProbe` 路径） | `check.js:355` `sharedVars` + `jsRuntimeCore.js:193,268`；POC 实测 Node `sharedVars` 与 JVM `vars` 均得到 `我的-second`；POC 复杂 JS 源正文得到 `JS[我的]:...` |
| `key` / `page` / `source` / `cookie` / `cache` 注入 | 部分支持 | probe 路径注入；`cookie` 为单次调用内 Map，不跨请求持久化；`cache` 为单次调用内 Map（`jsRuntimeCore.js:194-195,296-306`） |
| 搜索/URL 请求选项 JSON（method/body/headers） | 部分支持 | `check.js:77-91,428-435` 解析 URL 后 `,{...}` 选项；不读取 `bookSourceHeader` |
| `loginUrl` / `loginCheckJs` / Cookie 持久登录 | **不支持** | `tools/mvp/src` grep 无实现；仅前端 schema/数据字段可能存在 |
| `bookSourceHeader` / 统一请求头 | **不支持** | 核心校验引擎无引用；仅在 `check.js:434` 透传单次 options.headers |
| `sourceRegex` / `replaceRegex` / `preUpdateJs` / `callBackJs` / `webJs` | **不支持** | `tools/mvp/src` grep 均无引用；前端 schema 有字段不代表引擎执行 |
| `nextTocUrl` / `nextContentUrl` / `tocUrlReplace` | **不支持** | `tools/mvp/src` grep 无引用；POC 仅验证真实片段中的 JS 生成本身可运行 |

## 5. 网络与安全沙箱（Node 现有）

| 机制 | 状态 | 源码位置 | 说明 |
|---|---|---|---|
| 统一网络出口 | 已支持 | `fetch.js:183-260`；`check.js` 全部 HTTP 经 `httpRequest/httpGet` | 不直接使用裸 `fetch`/`http` |
| 协议白名单、私网/回环/元数据拒绝 | 已支持 | `urlGuard.js:20-156,163-207` | 云元数据地址即使 `allowPrivate=true` 也拒绝；POC 实测 JVM `java.ajax` 请求元数据被 Node 拒绝并返回“拒绝访问云元数据地址: 169.254.169.254” |
| DNS 预解析 + pinning | 已支持 | `urlGuard.js:209-257`；`fetch.js:125-181,222` | `makePinnedLookup` 防 DNS Rebinding；POC 没有绕过该层 |
| 逐跳重定向校验、跨源剥离凭据 | 已支持 | `fetch.js:217-247` | 每次 3xx 重新 `resolvePinnedUrl`；跨源剥离 Authorization/Cookie/Proxy-Authorization（详见 P0 安全报告） |
| 响应体流式 2 MiB 上限 | 已支持 | `fetch.js:17,46-123,166` | 不信任 Content-Length，压缩前后限制；POC 3 MiB mock 响应经 Node 与 JVM 桥接均截断到 2,097,152 字节 |
| 独立低权限 JS 沙箱 | 已支持（默认路径） | `sandboxProcess.js:14-206` | nobody(65534) 降权、最小 env、空 cwd、`--experimental-permission` 只读白名单 `tools/mvp`、ulimit、`--max-old-space-size=64`、`--no-experimental-fetch`、`--frozen-intrinsics`、`--disallow-code-generation-from-strings`、`--allow-child-process` |
| `scriptProbe` 路径隔离 | **已支持隔离**（2026-12-28） | `jsSandbox.js` / `check.js` / `sandboxWorker.js` | 函数型 `syncHttp` 默认 fail-closed（`JS_SANDBOX_COMPAT_FORBIDDEN`），仅测试 Symbol 开关可达；`checkSource` 仅传可序列化策略参数，探针网络仍经 `scriptHttpWorker` → `fetch/urlGuard` |
| 安全残余风险 | 已有记录 | `sandboxProcess.js:1-13`；`docs/security/P0-SECURITY-AUDIT.md` | 未使用 seccomp/网络 namespace；`--allow-child-process` 为 `scriptHttpWorker` 所需；完整威胁模型以安全报告为准，POC 不改变该边界 |

## 6. 本次审计发现的 Node 现有缺陷与缺口（有实测复现）

1. ~~**`!n` 排除索引不生效**~~（已于 2026-12-28 修复，见 `NODE-ENGINE-UPGRADE.md`）
   - 源码：`rules.js:156-158`（`next.filter((_, i) => i !== idx)`；Cheerio 回调签名为 `(index, el)`，`i` 实际是元素）。
   - 实测：`id.chapters@tag.a!0@text` 期望“第二章 修习”，Node 返回“第一章 陨落的天才\n第二章 修习”；JVM POC 正确。
   - 影响：依赖 `!n` 排除表头/首项的目录或列表规则会多出/错选行。
2. ~~**`scriptProbe` 路径含 `return` 的函数声明返回空字符串**~~（已修复）
   - 源码：`jsRuntimeCore.js:327,349-350`，`captureSrc` 以 `;` 开头（`:327`），拼入 `return ${captureSrc}` 得到 `return ;({...})`，ASI 使函数提前返回 `undefined`，`pickOutput` 无有效值后返回空串。
   - 实测：`function f(a){ return a*2; } result = f(3);` 在 `scriptProbe` 下 `ok=true, value=''`；非 probe 路径返回 `'6'`；JVM 返回 `'6'`。
   - 影响：真实书源大量使用函数声明/类方法内含 `return`（例如先定义工具函数再计算规则结果），会造成静默空结果而不是报错。
3. ~~**`jsLib` 未加载**~~（已修复）
   - 证据：`tools/mvp/src` 无任何 `jsLib` 引用；只有前端 `formSchema.js:98` 字段。
   - 实测：用例 `js_lib_function` Node 报 `wrap is not defined`；即使测试工具手动把 jsLib 拼到代码前，也受缺陷 2 影响得到空值；JVM POC 正确得到 `[公共库]`。
   - 影响：38 个真实书源含 jsLib（corpus 统计），其脚本依赖公共库函数，当前 Node 校验/运行会直接失败或结果错误。
4. ~~**`checkSource` 脚本实测未走独立沙箱**~~（已修复，fail-closed）
   - 证据：`check.js:354` 始终创建/注入 `syncHttp`；`jsSandbox.js:55-58` 检测到函数型 `syncHttp` 即调用 `compatResult`（同进程 `node:vm`）并附 `sandbox_compat`。
   - 实测：POC 中 JS 样例源 `checkSource({scriptProbe:true})` 产生 `sandbox_compat` 事件，无独立进程隔离；而默认 `runJsAsync` 不注入 `syncHttp` 时返回 `isolated:true, degraded:false`。
   - 影响：校验高不可信脚本时隔离强度与默认路径不一致；必须显式审计和后续收敛。
5. **`@webjs:` 只识别不执行** → 改为显式 `JS_WEBJS_UNSUPPORTED` 诊断（2026-12-28）
   - 证据：`rules.js:41-54`；`extractJs` 仅处理 `@js:` 与 `<js>`，对 `@webjs:` 返回 `null`。
   - 影响：包含 `@webjs:`（网页版脚本规则）的书源不会被正确执行，可能被当作空脚本处理。

## 7. 真实语料 JS 片段编译统计（口径与结果）

**口径**：从 `sources/full-670-normalized.json` 按 `bookSourceUrl + bookSourceName` 去重得到 656 个源；抽取 `jsLib` 整体、`searchUrl`/`exploreUrl` 以及 5 组规则对象字段中的 `<js>...</js>` 与 `@js:` 片段；按内容 SHA-256 去重；Node 侧使用现有 `normalizeScriptSyntax` 后以 `node:vm` 尝试原始/括号/函数体包装编译，Rhino 1.9.3 侧通过 `parseBatch` 试原始及函数体包装编译。**仅编译（parse/compile），未执行，不能当作运行时兼容率。**

| 指标 | 数值 |
|---|---:|
| 去重后书源总数 | 656 |
| 含脚本（`<js>`/`@js:`/jsLib）书源 | 392 |
| 含 jsLib 源 / 去重后 jsLib 片段 | 38 / 35 |
| 去重 JS 片段总数 | 1041 |
| Node 编译通过 / 失败 | 988 / 53（94.9%） |
| Rhino 1.9.3 编译通过 / 失败 | 987 / 54（94.8%） |
| 双端均通过片段 | 986 |
| 仅 Node 通过 | 2 |
| 仅 Rhino 通过 | 1 |
| 双端均失败片段（多为抽取噪声） | 52 |
| 至少一个片段全通过的源：Node / Rhino / 双端 | 349 / 345 / 344（共 392 含脚本源） |
| 受影响源：Node / Rhino / 双端 / 仅 Node 失败 / 仅 Rhino 失败 | 43 / 47 / 42 / 1 / 5 |

**失败口径说明（避免误读）**：
- Node 失败 53 个片段中，按特征归因含 `{{...}}` 模板占位 25 次、`##...##` 替换后缀 15 次（同一片段可多标签），以及 `let/const` 11、`template-literal` 11、`arrow` 7 等；例如 `##regex##replacement`、带 `{{$.x}}` 的 URL 不是合法 JS 程序，属于抽取噪声。
- Rhino 失败 54 个片段里 52 个 Node 也无法编译；Top Rhino 错误为 `invalid property id` 18、`illegal character: #` 15、`syntax error` 6 等，同样大量来自 `<js>##替换##</js>` 等非 JS 内容。
- 双方真正语法差异很小：Rhino 不支持的 ES 语法（`class`、`for...of`、`async/await`）在真实语料片段中未构成明显编译差距；Node 支持的现代语法并不自动意味着运行时语义/Java binding 可用。
- **未验证**：这 1041 个片段在真实运行时的成功率、在执行时需要哪些 Java API、在两种运行时下行为是否一致；本统计只回答“能否被对应解析器当作 JS 程序编译”。

## 8. 三分类清单（汇总）

### 已支持
- `@css:`、常见 CSS 选择器/组合器、`class./id./tag./-class.`、链式 `@`、正负索引、`text.关键词`、`&&`/`||`、常见 `##` 替换、`text/textNodes/html/outerHtml/属性/all` 抽取。
- JSONPath 子集：`$`/无前缀路径、键、`[*]`、`[i]`、`[i,j]`、`[keys]`、`..key`、`..*`。
- `@js:` 前缀/内联、`<js>` 块识别与执行；表达式/语句模式；常见 Java API（`get/put/ajax/getString/log/toast/md5Encode/base64Decode/base64Encode/encodeURI/decodeURI/getElement/getAllElement/getHtml/getUrl` 等）；`java.put/get` 跨阶段变量（`scriptProbe`）。
- 统一安全网络层（urlGuard、pinning、重定向、2MiB 流控）；默认独立低权限 JS 沙箱、超时与请求上限。

### 部分支持
- `!n` 排除索引（实现有 bug）；`##` 正则 flags/复杂替换；`{{...}}` 通用模板；分页 `<a,b,c>` 仅 URL；JSON/脚本字段/JSON 目录解析子集。
- `scriptProbe` 沙箱隔离（注入 `syncHttp` 后退化同进程 `compat`）；`probe` 语句模式含 `return` 返回空；cookie/cache 为单次调用内存态。
- 搜索 URL `,{options}` 的 headers/body；未覆盖完整 Legado 选择器/JSONPath 全集；Node 端 `java.get` 双语义（URL/变量）与 Legado 细节未完全对照。

### 不支持
- `jsLib` 加载与执行（2026-12-28 已支持；JSON 对象引用外部 URL 需 probe 且经受控网络层）。
- `@webjs:` 实际执行（显式 `JS_WEBJS_UNSUPPORTED`，需客户端 WebView）。
- `loginUrl` / `loginCheckJs` / `bookSourceHeader` / `sourceRegex` / `replaceRegex` / `preUpdateJs` / `callBackJs` / `webJs` / `nextTocUrl` / `nextContentUrl` / `tocUrlReplace`。
- 加密/浏览器/刷新/内容处理等其余 35 个真实语料 `java.*` 方法（`createSymmetricCrypto`、`aesBase64DecodeToString`、`startBrowser*`/`webView`、`androidId`、`refreshExplore` 等）；`timeFormat`/`t2s`/`getElements`/`getStringList`/`base64DecodeToByteArray`/`ajaxAll` 已于 2026-12-28 补齐，未实现方法均返回 `JAVA_API_UNSUPPORTED` 结构化诊断。
- JSONPath 过滤表达式、切片、函数、运算；`@webjs:`；完整 Legado Java/KUreader API。

### 未验证
- 656 个真实书源在现有 Node 引擎与 JVM POC 上的**运行时**逐源通过率（只做了编译统计、mock 站点、3 条真实片段）。
- 完整 Legado/酷阅语法全集（嵌套规则、复杂选择器、全部 JSONPath 写法）的双端等价性。
- `@webjs:`、登录态、请求头/来源校验、反爬页、图片/正文后处理等高级字段在真实站点上的行为。
- JVM POC 的长时间稳定性、高并发内存曲线、恶意输入模糊测试、JVM/Rhino CVE 面与容器级隔离。
- 两种运行时在真实生产数据规模下的端到端性能与资源上限。
