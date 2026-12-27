# 书源傻瓜制作-校验-修改工具 · MVP 系统架构设计与任务分解

| 项 | 值 |
|---|---|
| 文档角色 | 系统架构设计 + 任务分解（Architect Deliverable，单一完整文档） |
| 架构师 | 高见远（Gao） |
| 团队 / 主理人 | `software-booksource` / 齐活林（Qi） |
| 上游输入 | `/workspace/studio/docs/mvp-prd.md`（许清楚，P0-01~P0-05、Q1–Q6）；`/workspace/studio/docs/kuyue-alignment-design.md`（上一轮酷阅对齐）；酷阅源码快照 `BookSourceCheckRepository.kt` / `BookSource.kt` / `CheckSourceSettingsGateway.kt`；`/workspace/processed/single-probe/jjwxc-free-log.md` 与 `source.json` / `free-body.html` |
| 现有实现基线 | `scripts/validate_sources.py`、`scripts/validation/{models,templates,probe,cache,report,kuyue}.py`、`server/app.py`、`src/lib/{engine,agent,api}.ts`、`src/components/AgentHelpPanel.tsx`、`src/pages/{Wizard,Report,Edit}.tsx`、`src/state/store.tsx`、`start.sh` |
| 产出路径 | `/workspace/studio/docs/system_design.md`、`/workspace/studio/docs/class-diagram.mermaid`、`/workspace/studio/docs/sequence-diagram.mermaid` |
| 范围边界 | **仅设计与任务分解**；不写实现代码、不访问 GitHub、不发起在线书源探测、不写入任何 PAT / Cookie / Token |

> **主理人对 Q1–Q6 的拍板已全部落定并贯穿本文**：
> - **Q1**：网页提取仅静态 HTML + Jsoup，不执行页面 JS 做提取；无法自动提取时给**可编辑草稿 + 中文原因**。
> - **Q2**：Rhino 沙箱 = `ClassShutter` 白名单（仅必要 JDK 基础类 + 我们的绑定对象）+ 单条脚本超时 ≤3s + **Rhino 内禁止任何出站 HTTP / 文件 / 进程访问**；所有网络请求由 Python 礼貌层完成，结果以 `result` / 上下文注入；`java.getElement` / `java.getString` 等酷阅绑定映射到 Jsoup 解析结果。
> - **Q3**：保留 `--mode kuyue` 声明式通道作降级/对照；`policy_fingerprint` 纳入 `engine=jvm|declarative` 区分两套口径缓存；**MVP 主通道为 JVM 引擎**。
> - **Q4**：U1 常量已核对：`MIN/MAX_TIMEOUT_MILLIS=1000/300000`、`DEFAULT=180000`、`MIN/MAX_THREAD_COUNT=1/64`、`DEFAULT=8`；`quickMode=false`，礼貌限频沿用单根域 1 并发 ≥1000ms。
> - **Q5**：酷阅分组展示为「按酷阅口径 xxx（诊断，不自动禁用）」，展示 `all_four_pass` 徽章。
> - **Q6**：AI prompt 默认含脱敏完整 JSON，并提供「仅规则字段」精简选项。

---

# Part A：系统设计

## 1. 实现方案

### 1.1 核心难点与总体决策

| # | 难点 | 决策 |
|---|---|---|
| D1 | 声明式 CSS 解析无法执行 `@css:` / `:lt(n)` / `@textNodes` / `@js:` / `java.getElement`，晋江案例整源落 `needs_client_test` | 引入 **Jsoup + Rhino JVM 规则引擎**作为 MVP 主通道（`engine=jvm`），逐环节真实执行规则；Python 只负责礼貌 HTTP 抓取与判定编排 |
| D2 | Rhino 内 `@js:` 可能出现 `org.jsoup.Jsoup.connect(...)`、`java.net.URL` 等出网代码（晋江 `ruleSearch.lastChapter` 即为此例） | **结构性隔离**：Java 进程不发起任何网络请求；Rhino `ClassShutter` 仅放行必要 JDK 基础类与 `JsoupBridge` 绑定；越权访问抛 `ScriptException` → 记 `js失效` 诊断 + `JS_RUNTIME_REQUIRED`（软失败），绝不自动禁用 |
| D3 | 如何在不执行网络的前提下支撑酷阅 `checkBook` 链式抓取（搜索→发现→详情→目录→正文） | **Python 驱动步骤 + 长驻 JVM 逐步骤求值**：Python 礼貌层抓一个页面 → stdin JSON 把 HTML/JSON 正文 + charset + baseUrl 交给 JVM → JVM 解析/求值/返回分项结果 → Python 决定下一步抓哪个 URL；单源单 JVM 进程复用（避免每步重启 JVM） |
| D4 | JVM 依赖缺失时不能伪造结论，也不能让工具整体不可用 | 主理人拍板 Q3 双口径：`--engine auto`（默认）缺依赖时**清晰降级**到既有 `--mode kuyue` 声明式通道并标 `engine_used=declarative` + `degraded=true` + 中文原因；显式 `--engine jvm` 缺依赖时返回 `50203` 拒绝出结论；`policy_fingerprint` 纳入 `engine` 与 `engine_version`，旧结论零复用 |
| D5 | 网页自动提取对 JS 动态渲染站点必然失败 | 仅静态 HTML + Jsoup 解析表单/列表/详情/目录/正文；任何失败均产出**符合 `BookSource.kt` 契约的可编辑草稿 + 中文人话原因**（如「搜索表单由 JS 动态渲染」），不空白、不堆栈；一键送入校验 |
| D6 | 酷阅分组含「校验超时」「js失效」，与「超时≠失效」铁律冲突 | 沿用上一轮双轨：`verdict`/`disposition`/`error_kind`（权威）与 `stage_matrix`/`kuyue_groups`/`all_four_pass`（诊断）共存；`decide_disposition()` 绝不读诊断字段；UI 措辞「按酷阅口径 xxx（诊断，不自动禁用）」 |
| D7 | prompt 需 0 手工挑字段但含完整书源 JSON 有隐私风险 | 默认勾选全部必要上下文（含脱敏完整 JSON），另提供「仅规则字段」精简开关（`json_scope=rules_only`）；脱敏提醒常驻不可关闭；前端 `assertNoPlaintextSecrets` + 后端 `assert_no_plaintext_secrets` 双重 fail-closed 出口断言 |

### 1.2 框架与运行时依赖获取（Maven Central，不入库）

| 依赖 | 版本 | Maven Central 坐标 / 路径 | 用途 | 备注 |
|---|---|---|---|---|
| `jsoup` | `1.17.2` | `https://repo1.maven.org/maven2/org/jsoup/jsoup/1.17.2/jsoup-1.17.2.jar` | CSS/Jsoup 选择器、`:lt(n)`/`:eq(n)`/`:contains()`、`@textNodes`、HTML 结构分析 | 仅调用 `Jsoup.parse(...)`，绝不调用 `Jsoup.connect(...)` |
| `rhino` | `1.7.14` | `https://repo1.maven.org/maven2/org/mozilla/rhino/1.7.14/rhino-1.7.14.jar` | `@js:` / `<js>` 沙箱求值、`ClassShutter`、超时中断 | 解释模式 (`optimizationLevel=-1`) 以启用指令计数中断 |
| `gson` | `2.11.0` | 已由 `start.sh` 准备于 `.runtime/lib/gson-2.11.0.jar` | ① S1 Gson LENIENT 兼容检查；② JVM 进程 stdin/stdout JSON 协议编解码 | 复用既有依赖，零新增 |

**`start.sh` 自动准备流程（增量，不改动原有启动语义，步骤号顺延）**：

1. 在现有 Gson 下载段之后新增「JVM 引擎依赖准备」段：
   - 检查 `java` / `javac` 是否存在（`command -v`）。
   - 对 `jsoup-1.17.2.jar`、`rhino-1.7.14.jar` 逐个检查 `.runtime/lib/`；缺失时 `curl -fsSL --max-time 60 <Maven Central URL> -o <jar>.tmp && mv <jar>.tmp <jar>`；可选核对同目录 `.sha256`；失败清理 `.tmp` 并打印中文提示「JVM 引擎依赖未就绪，将降级到声明式对照通道（不执行 JS，相关列标需客户端实测）」。
   - 导出 `JSOUP_JAR`、`RHINO_JAR`、`GSON_JAR`、`JVM_ENGINE_READY=1|0`。
   - 预编译 `scripts/jvm/*.java` 到 `.runtime/tmp/jvm-classes/`（仅当 class 不存在或源码更新时编译；`javac -encoding UTF-8 -cp "$GSON_JAR:$JSOUP_JAR:$RHINO_JAR" -d .runtime/tmp/jvm-classes scripts/jvm/*.java`），编译失败置 `JVM_ENGINE_READY=0`。
2. `.gitignore` 已包含 `.runtime/` 与 `*.jar`，**所有 jar 与 class 不入库**；不访问 GitHub。
3. `GET /api/health` 新增 `jvmEngine: "ready" | "missing"`、`engineDefault: "jvm" | "declarative"`、`engineVersion: "jvm-1.0.0/jsoup1.17.2+rhino1.7.14"`、`backendVersion: "1.2.0"`。
4. 降级契约（不伪造结论）：
   - `--engine auto`（默认，MVP 主通道）：`jvm_ready=true` → `engine_used=jvm`；否则 → `engine_used=declarative`、`degraded=true`、`fallback_reason="JVM 引擎依赖未就绪（具体原因），已降级为声明式对照通道；@js:/@css:/@textNodes 相关列标 needs_client_test，不执行脚本"`。
   - `--engine jvm`（显式）：`jvm_ready=false` → CLI 退出码 `2` 并输出中文原因；API 返回 `50203`（`{"code":50203,"data":null,"message":"JVM 引擎依赖未就绪，已停止校验，不伪造结论；请运行 ./start.sh 或改用声明式对照通道"}`）。
   - `--engine declarative`（或既有 `--mode kuyue`）→ 强制走既有 `scripts/validation/kuyue.py`，`engine_used=declarative`，用于对照与降级。

### 1.3 分层增量架构与引擎选择

```
前端 MVP 3 步向导（Wizard/Report/Edit + AgentHelpPanel + engine.ts/agent.ts）
   │  POST /api/extract                    POST /api/validate/probe
   ▼                                       ▼
server/app.py（CORS 白名单 / {code,data,message} / 脱敏 / 单条限制）
   │                                       │
   ├──► scripts/validation/extract.py ─────┤
   │        └─► JvmProcess(op=analyze_html)│
   │                                       ▼
   │                        scripts/validate_sources.py
   │                        ├─ S0 契约 / S1 Gson / S2 静态（不变）
   │                        ├─ engine=jvm ──► scripts/validation/jvm_runner.py
   │                        │       ├─ Python 礼貌层：http_get / RootThrottle / RequestBudget
   │                        │       │       （唯一网络出口，单根域并发1、≥1000ms）
   │                        │       └─ JvmProcess（stdin JSON → stdout JSON，长驻单进程）
   │                        │               ├─ RuleParser + JsoupBridge + RhinoSandbox
   │                        │               ├─ KuyueChain + GroupMapper
   │                        │               └─ HtmlAnalyzer（提取复用）
   │                        └─ engine=declarative ──► scripts/validation/kuyue.py（既有）
   │                                       │
   │                        evaluate_matrix()：verdict/disposition 权威不变
   │                        + stage_matrix / kuyue_groups / step_logs（诊断附加）
   ▼
校验日志（逐环节脱敏） + AI 求助 prompt（agent.ts，fail-closed） → 粘贴 AI JSON 回步骤 2
```

**缓存隔离（BUG-B 不回归）**：`scripts/validation/cache.py::policy_fingerprint()` 在 effective 字典中新增 `"engine": policy.engine`（`jvm` / `declarative`）、`"engine_version": policy.engine_version`（如 `jvm-1.0.0+jsoup1.17.2+rhino1.7.14` / `declarative-legacy`），并保留既有 `mode / timeout / max_retries / min_host_interval_ms / max_requests / sample / four_stage / kuyue_settings`。旧 `probe` 与 `--mode kuyue` 缓存绝不复用为 `engine=jvm` 结论；同一 `identity_key` + `rules_hash` 在两套口径下各存各的，`SCHEMA_VERSION` 升为 `3` 以彻底隔离历史行。

### 1.4 JVM 规则引擎详细设计（核心，工程师可直接实现）

#### 1.4.1 Java 类结构（`scripts/jvm/`，包 `com.booksource.jvm`）

| 文件 / 类 | 职责 | 关键方法 |
|---|---|---|
| `Main.java` | 进程入口；长驻 `BufferedReader(System.in)` / `BufferedWriter(System.out)` 逐行 JSON 协议分发；每请求独立 `ContextFactory`；stdout 只写协议 JSON，日志写 stderr | `main(String[])`, `dispatch(JsonObject req)`, `safeReply(JsonObject req, Throwable)` |
| `Protocol.java` | 请求/响应 DTO 与常量（`ENGINE_VERSION`, `MAX_BODY_BYTES=2*1024*1024`, `DEFAULT_SCRIPT_TIMEOUT_MS=3000`） | `ok(req, data)`, `err(req, code, message, kuyueGroup)` |
| `RuleParser.java` | Jsoup 解析器 + 酷阅/Legado 规则语法引擎（`@css:`、伪类、链式 `@`、索引、`||`/`&&`、`##regex##replacement##`、`{{...}}`、`-class` 排除、charset 声明） | `parseSearchUrl(expr, base, key, page)`, `selectElements(Document/Element, String expr)`, `evalField(Element, String expr, EvalContext)`, `evalList(...)`, `applyRegex(String, String)` |
| `JsoupBridge.java` | 将酷阅 `java.*` 绑定映射到**已解析的 Jsoup Document**；同时实现 `JsoupElement` 只读包装（`text()/html()/attr()/absUrl()/select()/toString()`） | `getElement(String expr)`, `getString(String expr)`, `getAllElement(String expr)`, `getHtml(String expr)`, `getUrl()`, `getBook()`, `getChapter()` |
| `RhinoSandbox.java` | Rhino 上下文、`ClassShutter` 白名单、`result`/`baseUrl`/`key`/`page`/`java`/`chapter`/`book` 绑定、单条脚本 ≤3000ms 超时中断、指令计数上限、沙箱事件采集 | `eval(String js, EvalContext ctx)`, `installBindings(Scriptable scope, EvalContext)`, `visibleToScripts(String)`, `interruptAfter(long ms)` |
| `KuyueChain.java` | 对齐 `BookSourceCheckRepository.kt` 的搜索/发现双分支 × `checkBook` 链路状态机；不持有网络客户端，仅消费 Python 传入的步骤数据 | `extractFirstBook(StepInput)`, `extractChapters(StepInput)`, `extractContent(StepInput)`, `filterVolumeThenTake2(List<Chapter>)`, `resolveNextUrl(List<Chapter>)` |
| `GroupMapper.java` | 酷阅分组常量与 `checkFailureGroup` / `bookFailureGroup` / `getInvalidGroupNames` 等价映射 | `checkFailureGroup(String errorKind)`, `bookFailureGroup(String branchPrefix, String errorKind)`, `invalidGroupNames(List<String>)` |
| `HtmlAnalyzer.java` | P0-01 静态 HTML 结构分析（搜索表单/接口、列表项、标题/链接/封面、目录/正文候选、`@css:`/`:lt(n)`/`@textNodes`/`@js:`/gbk 识别），输出草稿 + 中文原因 | `analyze(AnalyzeInput)`, `detectSearchForm(Document)`, `scoreListCandidates(Document)`, `detectCharsetHint(Document)` |

> 编译单元共 8 个 Java 文件，共享 `com.booksource.jvm` 包，无 Maven 项目文件（避免引入构建工具，直接 `javac` + `.runtime/lib/*.jar`）。

#### 1.4.2 `RuleParser` 语法规范（逐条可实现）

| 语法 | 语义 | 实现要点 | 晋江案例对应 |
|---|---|---|---|
| `@css:<selector>` | 强制按 Jsoup CSS 选择器解析整个表达式（含扩展伪类） | 去掉 `@css:` 前缀后调用 Jsoup `Selector.select`；支持 `:lt(n)`、`:eq(n)`、`:gt(n)`、`:first`、`:last`、`:even`、`:odd`、`:contains(text)`、`:not(...)`、`:has(...)`、`:nth-child(n)`。负索引先归一化：`:eq(-1)` → 第 `size-1` 个，`:lt(-1)` → 前 `size-1` 个 | `@css:tbody tr:lt(5)` → 5 行；`@css:tr[itemprop~=chapter]` → 章节行 |
| 链式 `@` 路径 | `tag.a.1@href`、`class.b module@tag.li.0`、`id.oneboolt@tag.tr.-2@tag.span.0@text` | 按 `@` 分段：每段 `tag.X` / `class.A[.B]` / `id.X`，可带 `.index`（0 起，负数为倒数）；末段取 `@text` / `@textNodes` / `@html` / `@href` / `@src` / `@rel` / `@attr(name)`；`@@` 表示「对当前元素自身重新应用规则表达式」 | `tag.a.1@href`、`tag.td.2@a@href` |
| `!n` 排除 | `tbody@tr!0`、`class.b module@tag.li!-1` | 选中集合后剔除第 `n` 项（负数按倒数计），再继续后续 `@` 段 | `ruleExplore.bookList` |
| `-class` 排除 | 路径中出现 `-class.<name>` 或 `!class.<name>` | 在候选元素集合中过滤 `element.hasClass(name)` 的元素（排除广告/隐藏块），再执行后续选择 | 通用静态页面去噪 |
| `\|\|` 联合 | `A||B`：先求 A，结果为空再求 B | 短路评估；若 A 命中直接返回，不计算 B | `tag.a.0@href\|\|tag.a.0@rel`、`tag.td.8@text\|\|tag.td.-1@text` |
| `&&` 拼接 | `A&&B`：多段结果拼接（默认空串连接，若表达式含 `##` 分隔符按分隔符连接） | 逐段求值后拼接并 `trim()` | `font@text&&tag.td.3@text&&tag.td.5@text` |
| `##regex##replacement##` | 对提取结果做正则替换；末尾 `###` 表示「不匹配时保留原文」 | `Pattern.compile(regex).matcher(s).replaceAll(replacement)`；`$1` 等捕获组透传；**正则执行步数上限**（防 ReDoS：输入 ≤2MB、超时 ≤500ms） | `##《(.*?)》##$1###`、`##(.*?)\[VIP\]##🔒$1` |
| `{{...}}` 占位符 | `{{key}}`、`{{page}}`、`{{page-1}}`、`{{(page-1)*10}}`、`{{@@rule}}` | Python `templates.parse_search_url()` 负责 URL 模板替换（单一真源）；Java 侧仅处理 `{{@@rule}}`（在已解析 Document 上求值）与不支持的 `{{java.xxx}}` → 标 `needs_client_test`，绝不执行 | `searchkeywords={{key}}&page={{page}}` |
| `@textNodes` | 提取元素下的**直接文本节点列表**（保留分段，不被子元素合并） | `element.textNodes()` → `List<String>`，逐个 `trim` 过滤空串，按 `&&`/换行拼接；返回命中节点数用于日志 | `class.b module@tag.li.0@textNodes` |
| `@js:` / `<js>...</js>` | 脚本规则（前缀式或内嵌块式） | 由 `RhinoSandbox.eval()` 执行；`result` 为前序声明式结果；`<js>` 块可用 `chapter.title` / `chapter.url` 只读上下文；任何 `ClassShutter` 拒绝或超时 → `ScriptException` → `js失效` 诊断 | `ruleExplore.name` / `author` / `bookUrl`、`ruleToc.chapterUrl` 的 `<js>` |
| `,{"charset":"gbk"}` | searchUrl 尾部酷阅选项块 | Python `templates.parse_search_url()` 解析出 `charset="gbk"`；Python 用 `gb18030`（gbk 超集）解码响应体，并传 `charset` 给 Java；Java 只接收已解码 UTF-8 字符串，**不再二次解码** | `searchUrl` 尾部 `,{"charset":"gbk"}` + 页面 `<meta charset=gb18030>` |

**安全解析约束**：`RuleParser` 仅解析纯字符串规则；CSS 选择器长度 ≤2000 字符、正则长度 ≤1000 字符、嵌套 `@` 段 ≤16 层、单次 `select` 结果缓存 ≤5000 元素；超限返回 `RULE_TOO_COMPLEX`（记中文原因，不抛未捕获异常）。

#### 1.4.3 `JsoupBridge` 与酷阅 `java.*` 绑定映射

Rhino scope 中 `java` 变量绑定 `JsoupBridge` 实例（类名 `com.booksource.jvm.JsoupBridge`，必须在 ClassShutter 白名单中），其方法全部**只读当前步骤已解析的 `Document`**：

| 酷阅调用 | 本引擎映射 | 返回值 |
|---|---|---|
| `java.getElement("@@tag.a.0")` | `RuleParser.selectFirst(doc, "tag.a.0")` | `JsoupElement`（只读包装，提供 `text()/html()/attr(name)/absUrl(name)/select(css)/toString()`） |
| `java.getString("@@class.smallreadbody!0@span@text&&...")` | `RuleParser.evalField(doc, expr)` | `String`（声明式规则求值结果） |
| `java.getAllElement("@@...")` | `RuleParser.selectElements(doc, expr)` | `List<JsoupElement>` |
| `java.getHtml("@@...")` | `RuleParser.evalField(doc, expr + "@html")` | `String` |
| `java.getUrl()` | `EvalContext.baseUrl` | `String`（Python 已完成占位符替换的请求 URL） |
| `java.getBook()` / `java.getChapter()` | `EvalContext.book` / `EvalContext.chapter` 只读 Map | `Map<String,String>`（字段级隔离，不含凭据） |

- `@@` 前缀按酷阅约定剥离后交给 `RuleParser`；`JsoupElement` **不暴露** `org.jsoup.Jsoup` 类或任何 `Connection`/`connect` 方法。
- 若 `java.getElement` 中的选择器含 `@js:` 嵌套 → 拒绝递归执行，返回空并记录 `sandbox_events`（防脚本递归放大）。

#### 1.4.4 `RhinoSandbox` 安全边界（Q2 拍板落地）

**`ClassShutter.visibleToScripts(String fullClassName)` 白名单（精确匹配；不允许通配危险包）**：

```text
允许：
  java.lang.Object, java.lang.String, java.lang.StringBuilder, java.lang.Boolean,
  java.lang.Character, java.lang.Number, java.lang.Integer, java.lang.Long,
  java.lang.Double, java.lang.Float, java.lang.Math, java.lang.Throwable,
  java.lang.Exception, java.lang.RuntimeException
  java.util.List, java.util.ArrayList, java.util.Map, java.util.HashMap, java.util.Arrays
  java.util.regex.Pattern, java.util.regex.Matcher
  com.booksource.jvm.JsoupBridge, com.booksource.jvm.JsoupElement
拒绝（全部其他类，显式重点拦截）：
  java.lang.System, java.lang.Class, java.lang.Runtime, java.lang.ProcessBuilder,
  java.lang.Thread, java.lang.ClassLoader, java.lang.reflect.*,
  java.io.*, java.nio.*, java.net.*, javax.net.*, javax.script.*,
  org.jsoup.*, org.mozilla.javascript.*, java.sql.*, javax.xml.*,
  Packages / JavaAdapter / importPackage / java.type 等非白名单入口
```

**超时与中断（硬约束）**：
- 单条 `@js:` / `<js>` 脚本执行 ≤ **3000ms**（Q2）；Rhino 使用 `Context.setOptimizationLevel(-1)` + `Context.setInstructionObserverThreshold(10000)` + `observeInstructionCount(...)` 检查 `deadline` 并调用 `cx.interrupt()`；同时启动**独立看门狗线程**在 `deadline` 到达时调用 `cx.interrupt()`，确保纯循环/正则也能被打断。`finally` 中必须关闭看门狗（`watchdog.interrupt()` + `join(100)`），**不留僵尸线程**。
- 单 step 的 JVM 协议调用 ≤ `5000ms`（含解析 + 多条脚本）；单源总预算 `min(settings.timeout_ms, policy.timeout*1000)`，其中 `policy.timeout ≤ 30s`、`settings.timeout_ms` 按 U1 钳位 `[1000, 300000]`；Python 侧对 JVM 子进程设硬超时 `总预算 + 8000ms`，超时 `kill()` + `wait()` 并记 `校验超时` 诊断（软失败）。
- 指令总数上限 `5_000_000` / 单脚本，超限抛 `ScriptException("SCRIPT_INSTRUCTION_LIMIT")`；正则替换超时 ≤500ms。
- 启动参数附加 `-Xmx256m -Xss512k -XX:+DisableAttachMechanism`；`RhinoSandbox` 内 `Context.setClassShutter` 与 `Context.setInstructionObserverThreshold` 每个请求强制重设，不跨请求复用 `Context`。
- **无网络保证**：Java 代码中不 import `java.net.*`、不调用 `Jsoup.connect`；Rhino 无法访问任何网络类；Python 传入的 `html` 是唯一数据输入，`baseUrl` 仅用于相对链接拼接（`Jsoup.Element.absUrl` 纯字符串计算，不发请求）。

**沙箱事件结构（写入日志与 prompt）**：
```json
{"rule_field": "ruleSearch.lastChapter", "exception": "ScriptException",
 "reason": "ClassShutter 拒绝 org.jsoup.Jsoup.connect（Rhino 内禁止出站 HTTP）",
 "script_timeout_ms": 3000, "kuyue_group": "js失效", "error_kind": "JS_RUNTIME_REQUIRED"}
```

#### 1.4.5 `KuyueChain` 与 `GroupMapper`（逐项对齐酷阅源码）

| 酷阅源码事实 | 本引擎实现 |
|---|---|
| F1 `searchBookAwait`/`exploreBookAwait` 首条早停 (`BookSourceCheckRepository.kt:255-295`) | `extractFirstBook()` 按 `rule*.bookList` 选中元素后**只解析首个能产出 `bookUrl` 的元素**即停；日志记 `hits=列表总命中数`、`stopped_at=1` |
| F2 `quickMode=false` 顺序执行；`quickMode=true` 任一失败即停 | 默认先搜索后发现，**搜索分支失败也继续跑发现**；`quickMode=true` 时跳过另一分支并标 `skipped`。`thread_count` 仅配置快照，实际并发恒 1 |
| F3 `checkBook`：`checkInfo` → `tocUrl` 空才请求详情 → `checkCategory`（`file` 跳过）→ 卷标题过滤 + `take(2)` → `nextUrl = toc[1].url ?: toc[0].url` → `getContentAwait(..., false)` | `KuyueChain` 状态机按同顺序驱动 Python 逐步抓取；`filterVolumeThenTake2` 精确实现 `!(it.isVolume && it.url.startsWith(it.title))`；`isVolume` 来自 `ruleToc.isVolume` 或启发式（标题含「卷/Volume/番外」且 URL 以标题开头） |
| F4 `checkDomain` 默认关；2000ms 总 / 1600ms 连接 / `resolveProbePort` | Python 礼貌层执行 TCP 探测（显式端口优先，否则 https→443/http→80）；**取消/预算触顶不判「域名失效」**；默认关 |
| F5 `withTimeout` → `checkFailureGroup` | `GroupMapper.checkFailureGroup`：超时→`校验超时`；`ScriptException`/`WrappedException`/`ClassShutter` 拒绝→`js失效`；其他非 `NoStackTraceException`→`网站失效`；已知自带分组→`null` 沿用 |
| F6 `bookFailureGroup` | `GroupMapper.bookFailureGroup`：正文空→`{搜索\|发现}正文失效`；目录空→`{搜索\|发现}目录失效`；成功时移除对应分组（仅诊断集合，不写回源对象） |
| F7 分组常量 | 10 组逐字对齐 `BookSourceCheckRepository.kt:343-352` |
| F8 `getInvalidGroupNames()` | `"失效" in g or g == "校验超时"`；`搜索链接规则为空`/`发现规则为空`/`待验证` **不算失效**；`kuyue_groups` 仅诊断 |
| F9 `respondTime` | 成功=实际耗时；失败=`timeout_ms + 实际耗时`，仅写 `kuyue_respond_time_ms`，**不改写源对象 `respondTime`** |
| F10/F11 设置默认与归一化 | `CheckSourceSettings` 镜像见 `models.KuyueSettings`（Q4 已核对常量）；`check_search or not check_discovery` 保证至少一个入口；`quickMode=false`、`writeSourceComment=false`、`checkDomain=false` |

**脚本失败的链路处理口径（明确假设，避免歧义）**：
- 当脚本异常发生在**链路必需字段**（`ruleSearch.bookList/bookUrl/name`、`ruleExplore.bookList/bookUrl/name`、`ruleBookInfo.tocUrl`、`ruleToc.chapterList/chapterUrl`、`ruleContent.content`）时：对应五列标 `needs_client_test`、`error_kind=JS_RUNTIME_REQUIRED`，产出 `js失效` 诊断分组，链路在该列停止，后续列 `skipped`。
- 当脚本异常发生在**辅助字段**（如晋江 `ruleSearch.lastChapter` 的 `<js>` 含 `Jsoup.connect`）时：记录 `sandbox_events` 与 `js失效` 诊断分组（忠实反映酷阅客户端会抛 `ScriptException`），但**只要必需字段已产出下一环节输入，链路继续**；日志与人话建议明确「附加字段脚本被沙箱拦截，核心规则可用，建议客户端核实该字段」。该处理**仅影响诊断标签，绝不影响 `verdict`/`disposition`**。

#### 1.4.6 长驻 JVM 协议（`Main.java` stdin JSON → stdout JSON）

- **编码**：UTF-8，每行一个完整 JSON 对象、`\n` 结尾；`stdout` 除协议行外禁止任何输出；`stderr` 由 Python 重定向至 `.runtime/logs/jvm-engine.log`（脱敏后）。
- **单进程生命周期**：一次单源校验（或一次网页提取）启动一个 `java` 进程；`op=shutdown` 或 EOF 退出；Python 在 `finally` 中保证 `close`/`kill`/`wait`。重复校验、AI 返回 JSON 重测均为新的单条请求（新进程）。
- **进程开销与预算**：JVM 冷启动 ≈ 0.25–0.5s；8 个类一次编译 ≈ 1–2s（仅首次，按源码 mtime 缓存）；单步 Jsoup+Rhino 求值 ≈ 10–80ms；单源 5–8 步合计 JVM 开销 < 1.5s（相对每步重启可省约 2–3s）。总 HTTP 耗时由 Python 礼貌层控制（单根域 ≥1000ms 串行，5–8 步约 5–8s），与 JVM 开销叠加仍在 30s 预算内。

| `op` | 请求关键字段 | 响应关键字段 |
|---|---|---|
| `init` | `source`, `settings`, `engine_version` | `ok`, `engine_version`, `engine_used="jvm"` |
| `analyze_html` | `html`, `charset`, `base_url`, `http_status` | `ok`, `draft`, `warnings`, `reason`, `extracted_fields`, `charset_detected`, `needs_client_test` |
| `parse_search_url` | `expr`, `base_url`, `key`, `page` | `ok`, `url`, `charset`, `error_kind` |
| `extract_first_book` | `step`, `rule_group`, `html`, `charset`, `base_url`, `key`, `page`, `result` | `ok`, `book`, `field_results`, `hits`, `sandbox_events`, `kuyue_groups`, `error_kind`, `latency_ms` |
| `extract_chapters` | `step`, `html`, `charset`, `base_url`, `rule_toc`, `book`, `max=2` | `ok`, `chapters`, `next_url`, `total_count`, `filtered_count`, `sandbox_events`, `kuyue_groups`, `error_kind` |
| `extract_content` | `step`, `html`, `charset`, `base_url`, `rule_content`, `book_source_type` | `ok`, `text_len`, `image_urls`, `hits`, `sandbox_events`, `kuyue_groups`, `error_kind` |
| `eval_field` | `step`, `field`, `expr`, `html`, `charset`, `base_url`, `result`, `chapter` | `ok`, `value`, `js_executed`, `sandbox_events`, `kuyue_groups`, `error_kind` |
| `shutdown` | — | `ok=true`，进程退出 |

**统一响应 envelope**：`{"op": "...", "ok": true|false, "data": {...}, "error_kind": null|"...", "kuyue_groups": [...], "sandbox_events": [...], "latency_ms": 12}`；所有字符串由 Java 侧裁剪 ≤2000 字符（防超长 stdout 阻塞），Python 侧再过 `redact_deep()`。

### 1.5 Python ↔ Java 边界（礼貌层与超时预算）

**核心决策（Option A：Python 驱动步骤 + 长驻 JVM 逐步骤求值）**：

| 职责 | Python（`jvm_runner.py` + `probe.py`） | Java（`scripts/jvm/*`） |
|---|---|---|
| 出站 HTTP / TCP | **唯一网络出口**：`http_get()`、`RootThrottle`（单根域并发 1 + `max(1000ms, concurrentRate)`）、`RequestBudget`、白名单请求头、401/403 止于 `auth_required`、不注入 Cookie/登录态 | **零网络代码**；仅解析传入的 `html`/`json_body` |
| 页面解码 | 按 HTTP `Content-Type`、`meta charset`、`searchUrl` `,{"charset":"gbk"}` 选项解码（`gb18030` 兼容 `gbk`），转 UTF-8 字符串传 Java，附 `charset` 字段 | 不猜编码、不二次解码 |
| URL 模板与发现列表 | `templates.parse_search_url()` / `kuyue.parse_explore_urls()` 生成真实请求 URL，传 `base_url` | 仅用 `base_url` 做相对 URL 拼接与 `java.getUrl()` |
| 规则解析与脚本求值 | 不实现 CSS/`@js:` | `RuleParser` + `JsoupBridge` + `RhinoSandbox` 全权执行 |
| 链路步骤决策 | 根据 Java 返回的 `book`/`chapters` 决定下一页 URL 并抓取 | 无状态地按步求值，输出结构化分项结果 |
| 判定与聚合 | `evaluate_matrix()` 计算 8 verdict / 3 disposition；`GroupMapper` 分组仅诊断；`step_logs` 组装与脱敏 | 返回 `error_kind` / `kuyue_groups` / `sandbox_events` 建议标签，不触碰 `verdict`/`disposition` |

**明确拒绝 Option B（单次 JVM 调用 + 回调 Python HTTP）**：回调接口本身可被 `@js:` 利用发起任意 SSRF 请求，等价于把网络出口重新暴露给沙箱，违反 Q2，故不采用。

**超时预算（全链路）**：
```text
单 @js: 脚本           ≤ 3000 ms（Rhino 看门狗 + 指令计数强制中断）
单 JVM step 调用        ≤ 5000 ms（含 Jsoup 解析与多条脚本）
单源总预算              ≤ min(kuyue_settings.timeout_ms, policy.timeout * 1000)
                        其中 policy.timeout ≤ 30s；settings.timeout_ms 经 U1 钳位 [1000, 300000]
JVM 子进程硬超时        ≤ 单源总预算 + 8000 ms（含首次 javac 编译与 JVM 冷启动）
礼貌间隔                ≥ 1000 ms / 单根域串行（与 JVM 调用并行不计入额外等待）
```
触顶时：Java 返回 `SCRIPT_TIMEOUT` / `STEP_TIMEOUT` → `js失效` / `校验超时` 诊断；Python `evaluate_matrix()` 得 `timeout` 或 `needs_client_test`（软失败）→ `REVIEW`，**软失败自动禁用数恒 0**。

### 1.6 网页提取书源模块（P0-01，静态 HTML + Jsoup）

`scripts/validation/extract.py::WebSourceExtractor` 负责 Python 礼貌抓取与降级，`scripts/jvm/HtmlAnalyzer.java` 负责 Jsoup 结构分析，复用同一 `JvmProcess(op=analyze_html)`：

1. **输入**：`url`（Python 抓取，经 `RootThrottle`/`RequestBudget`）或 `html`（上传 HTML，**0 网络请求**），附 `charset` 与可选 `base_url`。
2. **编码识别**：HTTP `Content-Type`、`meta charset`、BOM；识别 `gbk`/`gb18030` 后在 `searchUrl` 尾部生成酷阅选项 `,{"charset":"gbk"}`，并写入 `warnings` 与 `extracted_fields.charset`。
3. **搜索入口识别**：扫描 `<form>` 的 `action`/`method`/输入名（`key|keyword|q|search|word|s`），合成含 `{{key}}` 与 `{{page}}` 的 `searchUrl`；无表单时查找 `search?...=` 链接与常见 JSON 搜索接口模式；均无 → 中文原因「未发现静态搜索表单，搜索框可能由页面 JS 动态渲染」。
4. **列表项与字段识别**：对重复 DOM 结构（相同 tag/class 签名 ≥2 次且含链接 + 标题文本）打分选最优；产出 `ruleSearch.bookList`（必要时用 `@css:` + `:lt(n)`）、`name`（`@text`）、`bookUrl`（`@href`）、`author`、`coverUrl`（`@src`）、`intro`。
5. **详情/目录/正文候选**：含 `book|novel|onebook|details|info` 的链接 → `ruleBookInfo`；含 `chapter|toc|mulu|dir` 的列表 → `ruleToc.chapterList`/`chapterUrl`；正文容器（`<p>`/分散文本节点）→ `ruleContent.content`，文本被内联标签切碎时使用 `@textNodes`。
6. **扩展语法与 JS 检测**：识别页面中的 `@css:`/`:lt(n)`/`@js:`/`java.getElement`/`<js>`/`@textNodes` 与 `gbk`/`gb18030`，写入 `extracted_fields.extended_syntax` 与中文说明；发现 `<script>` 参与列表/数据加载 → 标 `needs_client_test=true` 并给中文原因，但**仍产出可编辑草稿**。
7. **失败契约**：任何失败 `ok=false` 时 `draft` 恒非 null（含 `bookSourceUrl`/`bookSourceName`/`bookSourceType=0`/`enabled=true`/空规则组的骨架），`reason` 为一句中文人话，绝不空白、绝不堆栈；不绕过登录态/付费墙/DRM。
8. **一键串联**：前端将 `draft` 原样送入 `POST /api/validate/probe`，无二次复制。JVM 依赖缺失时 `engine_used=python-heuristic`、`degraded=true`（基础 `html.parser` 表单/链接识别），同样遵守草稿 + 中文原因契约，不伪造 Jsoup 结论。

### 1.7 与既有体系的接口对接

| 既有资产 | 对接方式（增量，不重写） |
|---|---|
| S0 契约 / S1 Gson / S2 静态 | 完全不变；前端 `engine.ts::validateS0` 即时反馈，后端 `validate_sources.py` 追加 JVM 环节 |
| S3/S4/S5 与 8 verdict / 3 disposition / 11 行判定矩阵 | `evaluate_matrix()` 保持纯函数；JVM 分项结果只追加 `stage_matrix`、`kuyue_groups`、`kuyue_invalid_group_names`、`kuyue_respond_time_ms`、`step_logs`（新字段），**不修改 `verdict`/`disposition`/`error_kind` 的判决逻辑**；软失败自动禁用数 = 0 |
| 五列矩阵与 `all_four_pass` | 复用 `models.StageMatrix` / `StageCell` 与 `kuyue-alignment-design.md §2` 全部规则；JVM 引擎把 `needs_client_test` 收敛为真实 `passed`/`failed`（仅对确实执行的声明式/沙箱脚本），`all_four_pass` 徽章在步骤 3 展示 |
| 酷阅分组诊断与 Q5 措辞 | `kuyue_groups` 逐字对齐 10 组；UI 文案统一「按酷阅口径 xxx（诊断，不自动禁用）」+「酷阅客户端会将该分组视为失效，本工具仅作诊断，不会自动禁用」 |
| 脱敏 fail-closed / BUG-A / BUG-B | `models.STRUCTURAL_KEY_WHITELIST` 增补 `engine_used`/`engine_version`/`step_logs`/`sandbox_events`/`kuyue_groups`/`stage_matrix` 等结构键；`identity_key` 的 `?`/`#` 不重编码（BUG-A）；纯数值统计表键名不掩码（BUG-B）；`assert_no_plaintext_secrets` 出口断言；`redact_deep` 字符串 ≤200 字摘要 |
| 不覆盖 `sources/` | 提取结果只进内存草稿与 `.runtime/exports/` 单条导出；写回确认页与批量入口隐藏；源对象 `enabled`/`bookSourceGroup`/`bookSourceComment`/`respondTime` 零改写 |

---

## 2. 文件列表

> 路径相对 `/workspace/studio/`。标记：**新**=新建、**改**=增量修改、**复用**=保持不变但被新流程调用。

### 2.1 JVM 引擎（Java）

| 路径 | 状态 | 职责 |
|---|---|---|
| `scripts/jvm/Main.java` | 新 | stdin/stdout JSONL 协议入口、请求分发、异常兜底 |
| `scripts/jvm/Protocol.java` | 新 | 协议常量与响应构造 |
| `scripts/jvm/RuleParser.java` | 新 | Jsoup + 酷阅/Legado 规则语法解析与求值 |
| `scripts/jvm/JsoupBridge.java` | 新 | `java.getElement/getString/getAllElement/getHtml/getUrl` 绑定 + `JsoupElement` 包装 |
| `scripts/jvm/RhinoSandbox.java` | 新 | `ClassShutter` 白名单、绑定注入、≤3s 超时中断 |
| `scripts/jvm/KuyueChain.java` | 新 | 双分支 × `checkBook` 逐环节求值、首条早停、卷过滤 + 前 2 章 |
| `scripts/jvm/GroupMapper.java` | 新 | 酷阅失败分组映射 |
| `scripts/jvm/HtmlAnalyzer.java` | 新 | P0-01 静态 HTML 结构分析与草稿生成 |

### 2.2 Python 编排与后端

| 路径 | 状态 | 职责 |
|---|---|---|
| `start.sh` | 改 | Maven Central 下载 jsoup/rhino 到 `.runtime/lib/`、预编译、导出 `JVM_ENGINE_READY`、清晰降级提示 |
| `scripts/validation/models.py` | 改 | 新增 `EngineMode` / `JVM_ENGINE_VERSION` / `StepLog` / `SandboxEvent`；`ProbePolicy.engine` & `engine_version`；`STRUCTURAL_KEY_WHITELIST` 增补 |
| `scripts/validation/cache.py` | 改 | `policy_fingerprint()` 纳入 `engine` / `engine_version`；`SCHEMA_VERSION=3` 隔离旧行 |
| `scripts/validation/jvm_runner.py` | 新 | `JvmProcess`（长驻进程协议）、`JvmChainRunner`（Python 礼貌层 + 步骤编排）、`JvmUnavailable` 异常、HTML 提取桥接 |
| `scripts/validation/extract.py` | 新 | `WebSourceExtractor`：URL/HTML → 单条 `BookSource` 草稿 + 中文原因 + 一键串联所需元数据 |
| `scripts/validation/kuyue.py` | 改 | 保留声明式通道；提供 `KuyueOutcome` ← JVM 分项适配与 `engine_used` 标注 |
| `scripts/validate_sources.py` | 改 | 新增 `--engine auto\|jvm\|declarative`；`engine=jvm` 走 `JvmChainRunner`，输出 `step_logs`；保持退出码语义与 `--mode kuyue` 兼容 |
| `server/app.py` | 改 | 新增 `POST /api/extract`；扩展 `POST /api/validate/probe`（`engine` / `single` / `step_logs` / `engine_used`）；`/api/health` 增 JVM 状态；错误码 `40013` / `50203`；`redact_deep` 结构键增补 |
| `scripts/validation/report.py` | 改 | 报告可选附加 `engine_used`、`step_logs`、降级说明；既有三态统计与清单一字不改 |

### 2.3 前端（MVP 3 步向导与 prompt）

| 路径 | 状态 | 职责 |
|---|---|---|
| `src/types.ts` | 改 | 新增 `EngineMode`、`ValidationStepLog`、`SandboxEvent`、`ExtractRequest`、`ExtractResponse`、`EngineHealth`；`AgentHelpOptions.json_scope`；`ProbePolicy.engine` |
| `src/App.tsx` | 改 | 隐藏总览/写回确认 Tab；常驻「单条模式」徽标与「脱敏提醒」条；单一向导页入口 |
| `src/pages/Wizard.tsx` | 改 | 重组为 3 步向导：输入 → 提取/书源预览 → 校验日志与 AI prompt；单条任务锁；多条即时拆分提示 |
| `src/pages/Edit.tsx` | 复用/改 | 步骤 2 表单 + JSON 切换预览与字段级 S0 提示；复用一键修复，隐藏写回入口 |
| `src/pages/Report.tsx` | 改 | 结论横幅 + 五列矩阵 + `all_four_pass` 徽章 + 酷阅分组诊断 + 逐环节日志表 + 宿主 prompt 框 |
| `src/components/AgentHelpPanel.tsx` | 改 | 校验日志下方常驻可复制 prompt 框；勾选/精简 JSON/诉求/实时预览/复制降级/粘贴 AI JSON 回步骤 2 |
| `src/lib/agent.ts` | 改 | prompt 模板扩展到逐环节日志、`json_scope` 精简选项、指令扩展；fail-closed 不变 |
| `src/lib/api.ts` | 改 | `extract()`、`probe()` 扩展 `engine` / `single`；`health()` 返回 `jvmEngine` |
| `src/lib/engine.ts` | 复用 | 离线 S0/S2、脱敏、`formatStageMatrixMarkdown`、软失败守卫全部复用 |
| `src/state/store.tsx` | 改 | 新增 `extractState` / `activeStep` / `draftSnapshot` / `stepLogs`；`runRemote` 支持 `engine` 与 `single` |

### 2.4 测试与文档

| 路径 | 状态 | 职责 |
|---|---|---|
| `scripts/test_validation_report.py` | 改 | 新增规则语法、沙箱拒绝、降级、缓存隔离、BUG-A/BUG-B、软失败不禁用单测 |
| `scripts/regression.mjs` | 改 | 前端 3 步向导、prompt 脱敏出口与复制降级回归 |
| `.runtime/qa/mvp-jjwxc-offline.json` | 新 | 基于 `single-probe` 录制快照的离线回放用例（不发网络请求） |
| `README.md` | 改 | 一键启动、JVM 依赖准备、降级说明与单条模式用法 |
| `docs/system_design.md` / `docs/class-diagram.mermaid` / `docs/sequence-diagram.mermaid` | 改 | 本文与两张图（`docs/kuyue-*.mermaid` 保留上一轮设计） |

---

## 3. 数据结构与接口

### 3.1 类图（同步保存于 `docs/class-diagram.mermaid`）

```mermaid
classDiagram
    direction LR

    class EngineMode {
        <<enumeration>>
        jvm
        declarative
        auto
    }

    class JvmSettings {
        +engine_version: str
        +jsoup_version: str
        +rhino_version: str
        +script_timeout_ms: int
        +step_timeout_ms: int
        +max_body_bytes: int
        +class_shutter_whitelist: List~str~
    }

    class ProbePolicy {
        +mode: str
        +engine: EngineMode
        +engine_used: str
        +engine_version: str
        +four_stage: bool
        +kuyue_settings: dict
        +timeout: int
        +min_host_interval_ms: int
        +max_requests: int
        +to_dict() dict
    }

    class KuyueSettings {
        +timeout_ms: int
        +thread_count: int
        +quick_mode: bool
        +check_domain: bool
        +check_search: bool
        +check_discovery: bool
        +check_info: bool
        +check_category: bool
        +check_content: bool
        +normalized() KuyueSettings
    }

    class StageCell {
        +status: str
        +error_kind: str
        +kuyue_groups: List~str~
        +latency_ms: int
        +evidence_stage: str
        +reason: str
    }

    class StageMatrix {
        +search: StageCell
        +discovery: StageCell
        +info: StageCell
        +toc: StageCell
        +content: StageCell
        +entry_branch: str
        +all_four_pass: bool
        +all_four_pass_reason: str
        +to_dict() dict
    }

    class SandboxEvent {
        +rule_field: str
        +exception: str
        +reason: str
        +script_timeout_ms: int
        +kuyue_group: str
        +error_kind: str
    }

    class ValidationStepLog {
        +step_id: str
        +checked_at: str
        +url: str
        +http_status: int
        +latency_ms: int
        +hits: int
        +matched_tokens: dict
        +verdict: str
        +error_kind: str
        +kuyue_groups: List~str~
        +stage_status: str
        +rule_field: str
        +evidence: dict
        +sandbox_events: List~SandboxEvent~
        +human_advice: str
        +to_dict() dict
    }

    class ValidationRecord {
        +source_id: str
        +identity_key: str
        +verdict: str
        +error_kind: str
        +disposition: str
        +engine_used: str
        +degraded: bool
        +fallback_reason: str
        +stage_results: List~StageResult~
        +evidence: List~Evidence~
        +stage_matrix: StageMatrix
        +kuyue_groups: List~str~
        +kuyue_invalid_group_names: List~str~
        +step_logs: List~ValidationStepLog~
        +to_dict() dict
    }

    class ExtractDraft {
        +ok: bool
        +draft: BookSource
        +engine_used: str
        +degraded: bool
        +charset_detected: str
        +warnings: List~str~
        +reason: str
        +extracted_fields: dict
        +fetch: dict
    }

    class JvmProcess {
        +cp: str
        +proc: subprocess
        +started: bool
        +start() None
        +call(op, payload) dict
        +shutdown() None
        +kill() None
    }

    class JvmChainRunner {
        +policy: ProbePolicy
        +settings: KuyueSettings
        +budget: RequestBudget
        +throttle: RootThrottle
        +jvm: JvmProcess
        +run(source, analysis) KuyueOutcome
        +fetch_page(url, step) ProbeResponse
        +resolve_charset(response, expr) str
        +run_branch(branch, source) StepOutcome
        +check_book(book, branch, source) StepOutcome
        +to_step_logs() List~ValidationStepLog~
    }

    class WebSourceExtractor {
        +policy: ProbePolicy
        +jvm: JvmProcess
        +from_url(url, base_url) ExtractDraft
        +from_html(html, charset, base_url) ExtractDraft
        +to_book_source(draft) BookSource
    }

    class RuleParser {
        +parseSearchUrl(expr, base, key, page) str
        +selectElements(doc, expr) List~JsoupElement~
        +evalField(element, expr, ctx) str
        +evalTextNodes(element) List~str~
        +applyRegex(text, expr) str
    }

    class JsoupBridge {
        +doc: Document
        +ctx: EvalContext
        +getElement(expr) JsoupElement
        +getString(expr) str
        +getAllElement(expr) List~JsoupElement~
        +getHtml(expr) str
        +getUrl() str
        +getBook() Map
        +getChapter() Map
    }

    class RhinoSandbox {
        +script_timeout_ms: int
        +visibleToScripts(name) bool
        +installBindings(scope, ctx) None
        +eval(js, ctx) Any
        +interruptAfter(ms) None
    }

    class KuyueChain {
        +extractFirstBook(input) dict
        +extractChapters(input) dict
        +extractContent(input) dict
        +filterVolumeThenTake2(chapters) List~dict~
        +resolveNextUrl(chapters) str
    }

    class GroupMapper {
        +checkFailureGroup(error_kind) str
        +bookFailureGroup(prefix, error_kind) str
        +invalidGroupNames(groups) List~str~
    }

    class HtmlAnalyzer {
        +analyze(input) dict
        +detectSearchForm(doc) dict
        +scoreListCandidates(doc) List~dict~
        +detectCharsetHint(doc) str
    }

    class ValidationBridge {
        +run_cli(mode, tmp_path, policy) tuple
        +to_response(record, step_logs) dict
        +policy_snapshot() dict
    }

    class Main {
        +dispatch(req) JsonObject
        +safeReply(req, error) JsonObject
    }

    class ApiServer {
        +extract(payload) ApiEnvelope
        +validate_probe(payload) ApiEnvelope
        +health() ApiEnvelope
    }

    class AgentHelpPanel {
        +options: AgentHelpOptions
        +markdown: str
        +copy() Promise
        +download() None
        +ingestAgentJson(text) FieldIssue
    }

    StageMatrix *-- StageCell : 5 columns
    ValidationRecord *-- StageMatrix : diagnostic
    ValidationRecord *-- ValidationStepLog : step_logs
    ValidationStepLog *-- SandboxEvent : sandbox_events
    ExtractDraft o-- ValidationRecord : one-click validate
    ProbePolicy o-- KuyueSettings : settings snapshot
    JvmChainRunner --> JvmProcess : owns
    JvmChainRunner --> RequestBudget : throttled by
    JvmChainRunner --> RootThrottle : per-root serial
    JvmChainRunner --> GroupMapper : groups
    JvmProcess ..> Main : launches
    Main --> RuleParser : uses
    Main --> RhinoSandbox : uses
    Main --> KuyueChain : uses
    Main --> HtmlAnalyzer : uses
    RhinoSandbox --> JsoupBridge : binds as java
    JsoupBridge --> RuleParser : delegates selectors
    KuyueChain --> RuleParser : evaluates
    KuyueChain --> GroupMapper : maps failures
    WebSourceExtractor --> JvmProcess : analyze_html
    ValidationBridge --> JvmChainRunner : when engine jvm
    ValidationBridge ..> KuyueChainSimulator : when engine declarative
    ApiServer --> WebSourceExtractor : POST /api/extract
    ApiServer --> ValidationBridge : POST /api/validate/probe
    ApiServer --> AgentHelpPanel : renders prompt
```

### 3.2 REST API 契约（统一 `{code, data, message}`）

#### `GET /api/health` 响应 `data`
```json
{
  "available": true,
  "backendVersion": "1.2.0",
  "validationEngine": "ready",
  "jvmEngine": "ready",
  "engineDefault": "jvm",
  "engineVersion": "jvm-1.0.0/jsoup1.17.2+rhino1.7.14",
  "githubEnabledDefault": false
}
```

#### `POST /api/extract`（P0-01 / P0-02）
请求：
```json
{
  "input_type": "url | html",
  "url": "https://m.jjwxc.net/free",
  "html": "<html>...</html>",
  "charset": "gb18030",
  "base_url": "https://m.jjwxc.net/free",
  "single": true
}
```
约束：`input_type=url` 时 `url` 必填且须 `http(s)`，经 Python 礼貌层抓取（`RequestBudget` + `RootThrottle`，单根域 1 并发 ≥1000ms）；`input_type=html` 时 **0 网络请求**；`single=true` 恒定，多条输入拒绝 `40013`。

响应 `data`：
```json
{
  "ok": true,
  "draft": {
    "bookSourceName": "晋江文学",
    "bookSourceUrl": "https://m.jjwxc.net/free",
    "bookSourceType": 0,
    "enabled": true,
    "searchUrl": "https://www.jjwxc.net/bookbase.php?searchkeywords={{key}}&page={{page}},{\"charset\":\"gbk\"}",
    "ruleSearch": {"bookList": "@css:tbody tr:lt(5)", "name": "tag.a.1@text", "bookUrl": "tag.a.1@href"},
    "ruleBookInfo": {}, "ruleToc": {}, "ruleContent": {}, "ruleExplore": {}
  },
  "engine_used": "jvm | python-heuristic",
  "degraded": false,
  "charset_detected": "gb18030",
  "warnings": ["检测到 <meta charset=gb18030> 与 searchUrl 选项 charset=gbk，已按 gb18030 解码"],
  "reason": null,
  "extracted_fields": {"search_form": true, "list_selector": "@css:tbody tr:lt(5)", "title_field": "tag.a.1@text", "link_field": "tag.a.1@href", "extended_syntax": ["@css:", ":lt(n)", "@textNodes", "@js:"]},
  "fetch": {"http_status": 200, "latency_ms": 333, "final_url": "https://m.jjwxc.net/free", "body_len": 33788}
}
```
失败时 `ok=false` 但 **`draft` 永不为空**（可编辑骨架）+ `reason` 为中文人话（例：「未发现静态搜索表单，搜索框可能由页面 JS 动态渲染；已生成可编辑草稿，请手动补填 searchUrl 与 ruleSearch.bookList」），HTTP 状态仍 200（`code=0`），不返回堆栈。仅后端不可达 / 参数非法返回非 0 code。

#### `POST /api/validate/probe`（P0-03 / P0-04，扩展）
请求：
```json
{
  "source": { "...BookSource..." },
  "mode": "jvm | kuyue | probe | full",
  "engine": "auto | jvm | declarative",
  "four_stage": true,
  "kuyue_settings": {"quick_mode": false, "check_domain": false},
  "policy": {"timeout": 10, "min_host_interval_ms": 1000, "max_requests": 200},
  "refresh": false,
  "single": true
}
```
- `mode="jvm"` 等价于 `engine="jvm"` + `four_stage=true`；`mode="kuyue"` 保留声明式对照通道（Q3）。
- `single=true` 时若 `source` 为数组或非 object → `40013`「MVP 一次只处理 1 条，请拆分」。
- 校验前保留原始 JSON 快照（前端 `draftSnapshot`），不改写源对象任何字段。

响应 `data`：
```json
{
  "record": {
    "source_id": "...", "identity_key": "...", "rules_hash": "...",
    "verdict": "needs_client_test", "disposition": "REVIEW", "error_kind": "JS_RUNTIME_REQUIRED",
    "stage_results": [ "...S0–S5 不变..." ],
    "evidence": [ "...脱敏 Evidence..." ],
    "stage_matrix": {
      "search": {"status": "passed", "error_kind": null, "kuyue_groups": ["js失效"], "latency_ms": 53, "evidence_stage": "JVM_SEARCH", "reason": "@css:tbody tr:lt(5) 命中 5 条；附加字段 lastChapter 脚本被沙箱拦截"},
      "discovery": {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 120, "evidence_stage": "JVM_DISCOVERY", "reason": "@js: 中 java.getElement 在 Jsoup 解析结果上求值成功"},
      "info": {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 0, "evidence_stage": "JVM_INFO", "reason": "搜索已带 tocUrl，pass-through 零请求"},
      "toc": {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 210, "evidence_stage": "JVM_TOC", "reason": "@css:tr[itemprop~=chapter] 命中，过滤卷标题后取前 2 章"},
      "content": {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 180, "evidence_stage": "JVM_CONTENT", "reason": "@textNodes 命中正文文本节点"},
      "entry_branch": "search",
      "all_four_pass": true,
      "all_four_pass_reason": "搜索、详情、目录、正文四端全通（附加字段脚本受阻仅作诊断，不影响核心链路）"
    },
    "kuyue_groups": ["js失效"],
    "kuyue_invalid_group_names": ["js失效"],
    "kuyue_respond_time_ms": null,
    "kuyue_diagnostic_only": true,
    "engine_used": "jvm",
    "degraded": false,
    "fallback_reason": null,
    "step_logs": [ "...ValidationStepLog[]，见 3.3..." ]
  },
  "reportDigest": {
    "tool_version": "1.2.0",
    "policy": {"engine": "jvm", "engine_used": "jvm", "engine_version": "jvm-1.0.0/jsoup1.17.2+rhino1.7.14", "four_stage": true, "kuyue_settings": {...}, "timeout": 10, "min_host_interval_ms": 1000, "max_requests": 200},
    "checked_at": "2026-12-27T10:43:41.890Z"
  }
}
```
> 上例 `stage_matrix` 为**预期形态示例**（非本轮实测结论；本轮不发起在线探测），`verdict`/`disposition` 须由 Python 权威 `evaluate_matrix()` 按实际 S0–S5 + JVM 分项得出；`kuyue_groups` 仅诊断。

**新增/扩展错误码**：`40013` 多条输入请拆分；`50203` JVM 引擎依赖未就绪（显式 `engine=jvm` 时拒绝伪造结论）；`50303` 沙箱拦截或脚本超时（软失败，随正常结果记录于 `step_logs.sandbox_events`，不作为 HTTP 错误）。

### 3.3 校验日志结构（`ValidationStepLog`）

```json
{
  "step_id": "search",
  "checked_at": "2026-12-27T10:43:41.890Z",
  "url": "https://www.jjwxc.net/bookbase.php?searchkeywords=abc123&page=1",
  "http_status": 200,
  "latency_ms": 53,
  "hits": 5,
  "matched_tokens": {"@css:tbody tr:lt(5)": 5, "tag.a.1@href": 5},
  "verdict": "valid",
  "error_kind": null,
  "kuyue_groups": ["js失效"],
  "stage_status": "passed",
  "rule_field": "ruleSearch.bookList",
  "evidence": {
    "charset": "gb18030",
    "message_digest": "HTTP 200，gb18030 解码 97707 字节；@css:tbody tr:lt(5) 命中 5 条，首条书链接解析成功（已脱敏）",
    "raw_excerpt": "（脱敏 ≤120 字文本片段）"
  },
  "sandbox_events": [
    {
      "rule_field": "ruleSearch.lastChapter",
      "exception": "ScriptException",
      "reason": "ClassShutter 拒绝 org.jsoup.Jsoup.connect（Rhino 内禁止出站 HTTP）",
      "script_timeout_ms": 3000,
      "kuyue_group": "js失效",
      "error_kind": "JS_RUNTIME_REQUIRED"
    }
  ],
  "human_advice": "搜索页命中 5 条，核心规则可用；附加字段 lastChapter 的脚本尝试联网已被沙箱拦截，建议在酷阅客户端核实该字段。"
}
```
- 逐环节覆盖 `domain`（可选）、`search`、`discovery`、`info`、`toc`、`content`；每步均含**时间 / 脱敏 URL / HTTP / 耗时 / 命中 / 分组 / 证据 / 人话建议**。
- 一键复制日志（Markdown 表格）/ 下载 `.md` / `.json` 全部经 `assertNoPlaintextSecrets` fail-closed；大日志不截断关键证据（关键 `sandbox_events` 与断点字段优先保留）。

### 3.4 AI 求助 prompt 契约（P0-05，复用并扩展 `agent.ts`）

- `AgentHelpOptions` 新增 `json_scope: 'full' | 'rules_only'`，默认 `'full'`（Q6）；`rules_only` 仅输出 `bookSourceName`、`bookSourceUrl`、`bookSourceType`、`searchUrl`、`exploreUrl`、`ruleSearch`、`ruleExplore`、`ruleBookInfo`、`ruleToc`、`ruleContent` 及脱敏后的 `header`（其余字段省略，不输出 `jsLib`/`loginUrl` 原文）。
- `AGENT_INSTRUCTIONS` 复用既有 6 类 + 新增 `fix-by-kuyue-group`（「按酷阅分组修复规则」）、`fix-by-step-log`（「按逐环节日志定位失效字段」）；默认勾选覆盖必要上下文（Q6 默认全选）。
- 模板章节（对齐 PRD §5.2 线框）：
  1. `# 书源修复求助（由 booksource_mvp_wizard 生成）` + **常驻不可关闭脱敏提醒** `REDACTION_REMINDER`
  2. `## 1. 基本信息`（名称、URL、类型、分组、启用状态）
  3. `## 2. 目标网页与搜索入口`（站点 root_key、示例关键词 `abc123` 的搜索 URL，均经 `redactUrl`）
  4. `## 3. 五列矩阵与酷阅失败分组（诊断，不自动禁用）`（`formatStageMatrixMarkdown` + `all_four_pass` + 「按酷阅口径 xxx（诊断，不自动禁用）」说明）
  5. `## 4. 失败证据（逐环节日志）`（时间、环节、HTTP、耗时、命中、规则字段、脱敏摘要、`sandbox_events`、`human_advice`）
  6. `## 5. 我想改什么`（用户自然语言诉求）
  7. `## 6. 请你帮我做的事`（勾选指令 + 固定约束「**只返回修复后的完整单条 BookSource JSON，不执行或生成 `@js:` 脚本，不生成网络请求型脚本，不含任何 Cookie / Token / PAT**」）
  8. `## 7. 完整书源 JSON（已脱敏）` 或 `## 7. 精简规则字段 JSON（已脱敏）`（按 `json_scope`）
- 出口 `assertNoPlaintextSecrets(markdown)` fail-closed；失败则返回中文阻断提示，禁止复制与下载；复制成功 Toast；失败自动展开「全选文本 / 下载 `.md`」降级；粘贴 AI 返回 JSON 调 `ingestAgentJson()` 做 S0/S2 与单条检查后回步骤 2。

---

## 4. 程序调用流

### 4.1 提取、校验与 AI 求助闭环（同步保存于 `docs/sequence-diagram.mermaid`）

```mermaid
sequenceDiagram
    autonumber
    actor U as 小白用户
    participant W as Wizard(3步向导)
    participant API as server/app.py
    participant EXT as WebSourceExtractor(extract.py)
    participant RUN as JvmChainRunner(jvm_runner.py)
    participant NET as Python礼貌层(http_get/RootThrottle)
    participant JVM as JvmProcess(Main.java)
    participant SB as RhinoSandbox + RuleParser
    participant EVAL as evaluate_matrix(templates.py)
    participant AG as AgentHelpPanel(agent.ts)

    U->>W: 步骤1 选择 URL / 上传 HTML / 粘贴单条书源 JSON
    alt 网页 URL 或 HTML
        W->>API: POST /api/extract {input_type, url|html, single:true}
        API->>EXT: from_url / from_html
        opt input_type=url
            EXT->>NET: http_get(url) 单根域并发1 间隔>=1000ms
            NET-->>EXT: HTML bytes + charset(gb18030/gbk) + status
        end
        EXT->>JVM: start(java -cp jars Main) + op=analyze_html(html,charset,base_url)
        JVM->>SB: HtmlAnalyzer + RuleParser 解析表单/列表/扩展语法
        SB-->>JVM: draft + extracted_fields + warnings + reason
        JVM-->>EXT: ExtractDraft JSON
        EXT-->>API: 可编辑草稿(失败也给草稿+中文原因)
        API-->>W: {code:0,data:draft}
        W->>W: 步骤2 表单/JSON编辑 + S0即时反馈 + 保留原始快照
    else 单条书源 JSON
        W->>W: validateS0 / analyzeS2 即时反馈；多条即时提示拆分
    end

    U->>W: 一键提交校验
    W->>API: POST /api/validate/probe {source, engine:"auto", single:true}
    API->>API: 单条校验 + 保存原始快照 + 返回50203若显式jvm且缺依赖
    alt engine_used=jvm
        API->>RUN: run(source, analysis)
        RUN->>JVM: start + op=init(source, settings)

        rect rgb(240,248,255)
        Note over RUN,NET: 搜索分支（首条早停）
        RUN->>NET: http_get(searchUrl 模板替换后, charset=gbk→gb18030解码)
        NET-->>RUN: HTML/JSON + status + latency
        RUN->>JVM: op=extract_first_book(step=search, html, charset, base_url, key, page)
        JVM->>SB: @css:tbody tr:lt(5) / java.getElement / Rhino 沙箱
        alt 脚本越权或超时
            SB-->>JVM: ScriptException + SandboxEvent(js失效)
            Note over SB: ClassShutter 拒绝出网/文件/进程；<=3s 强制中断
        end
        SB-->>JVM: book + field_results + hits + kuyue_groups
        JVM-->>RUN: 结构化分项结果
        end

        opt 发现分支（顺序执行，quickMode=false）
            RUN->>NET: http_get(exploreKinds() 首个非空 URL)
            NET-->>RUN: HTML/JSON
            RUN->>JVM: op=extract_first_book(step=discovery, ...)
            JVM-->>RUN: first book + sandbox_events
        end

        alt 存在首条书
            rect rgb(245,255,245)
            Note over RUN,JVM: checkBook: 详情 → 目录(卷过滤+前2章) → 正文
            opt book.tocUrl 为空
                RUN->>NET: http_get(book.bookUrl)
                NET-->>RUN: 详情页
                RUN->>JVM: op=eval_field(step=info, ruleBookInfo.tocUrl)
                JVM-->>RUN: tocUrl / needs_client_test
            end
            RUN->>NET: http_get(book.tocUrl)
            NET-->>RUN: 目录页
            RUN->>JVM: op=extract_chapters(ruleToc, max=2)
            JVM->>SB: @css:tr[itemprop~=chapter] + <js> chapterUrl(纯计算)
            SB-->>JVM: chapters + next_url
            JVM-->>RUN: chapters[:2] + next_url + kuyue_groups
            RUN->>NET: http_get(first_chapter.url)
            NET-->>RUN: 首章页
            RUN->>JVM: op=extract_content(ruleContent.content)
            JVM->>SB: @textNodes + ##regex##replacement##
            SB-->>JVM: text_len / image_urls / hits
            JVM-->>RUN: content 分项结果
            end
        end
        RUN->>JVM: op=shutdown
        JVM-->>RUN: 进程退出（无残留）
    else 降级 declarative（jvm 依赖缺失）
        Note over API,EVAL: --mode kuyue 声明式通道；engine_used=declarative、degraded=true、fallback_reason 中文；涉脚本列 needs_client_test，不伪判
    end

    RUN-->>API: stage_matrix + kuyue_groups + step_logs + evidence
    API->>EVAL: evaluate_matrix(source, analysis, stages, policy, kuyue_outcome)
    Note over EVAL: verdict/disposition 权威判定不看 kuyue_groups；软失败绝不自动禁用
    EVAL-->>API: ValidationRecord(附加诊断字段)
    API-->>W: {code:0,data:{record, reportDigest}}
    W->>W: 步骤3 三态 + 五列 + all_four_pass徽章 +「按酷阅口径 xxx（诊断，不自动禁用）」+ 逐环节日志
    W->>AG: 常驻渲染 AI 求助 prompt（默认含脱敏完整JSON / 可切仅规则字段）
    AG->>AG: assertNoPlaintextSecrets 出口 fail-closed
    U->>AG: 一键复制 / 全选 / 下载 .md
    U->>AG: 粘贴 AI 返回 JSON
    AG->>AG: ingestAgentJson → 单条检查 + S0/S2 即时反馈
    AG-->>W: 回到步骤2（保留原快照）
    U->>W: 重新提交校验（新 policy_fingerprint，不复用旧结论）
```

---

## 5. Anything UNCLEAR（残余假设与待明确事项）

Q1–Q6 已由主理人拍板；以下为设计落地仍需工程师与上游确认的细节，均已给出保守默认，不阻塞 T01 开工：

| # | 事项 | 当前假设 / 需确认 |
|---|---|---|
| U1 | Maven Central 离线环境（无外网）时 jar 无法下载 | 按 Q3 降级到声明式通道并显式标 `degraded=true`；如产品要求完全离线可用，需预先人工把 3 个 jar 放入 `.runtime/lib/`（不入库） |
| U2 | 晋江 `ruleSearch.lastChapter` 含 `Jsoup.connect` 的 `<js>` 块 | 假设为**辅助字段脚本**：ClassShutter 拒绝 → 记 `js失效` 诊断 + `sandbox_events`，不中断核心 `checkBook` 链路（见 §1.4.5）。若需 100% 复刻酷阅 `searchBookAwait` 抛异常即停的口径，需确认把辅助字段升级为链路必需字段（会令晋江整源 `needs_client_test`） |
| U3 | `exploreUrl` JSON 数组的 `style` 等扩展字段与 `{{page}}` 交互 | 复用既有 `kuyue.parse_explore_urls()` 取首个非空 `url` 并替换 `{{page}}=1`；其余形态保守标 `needs_client_test` |
| U4 | `@textNodes` 与 `##regex##` 对漫画图片页面的行为 | 文本型按文本节点非空判定；漫画型（`bookSourceType==2`）按图片 URL 列表非空判定；与客户端解密脚本完全一致需客户端实测 |
| U5 | `checkDomain` TCP 探测是否纳入 MVP 单条流程 | 默认关闭（与酷阅一致），P1 设置面板暴露；开启时由 Python 执行，`ensureActive` 等价取消逻辑保留 |
| U6 | 离线模式（后端未启动）下 3 步向导行为 | 步骤 1 的 URL/HTML 提取与步骤 3 的 JVM 校验**均需后端**，离线时给明确中文提示「请运行 ./start.sh 启用本地后端」并只保留步骤 2 的 S0/S2 即时反馈、编辑与 prompt 生成，绝不伪造提取或校验结论 |
| U7 | `start.sh` 步骤编号与后端端口 | 新增依赖准备段顺延步骤号；后端仍 `127.0.0.1:8765`、前端仍 `127.0.0.1:5173`，不改变既有端口与写回守卫 |

---

# Part B：实施计划

## 6. Required Packages

**运行时新增（仅 Maven Central，下载到 `.runtime/lib/`，不入库）**：
```
- org.jsoup:jsoup:1.17.2      : Jsoup CSS 选择器 / DOM 解析 / @textNodes / 静态 HTML 结构分析
- org.mozilla:rhino:1.7.14    : @js:/<js> 沙箱求值、ClassShutter、超时中断
```
**复用既有（不新增、不升级）**：
```
- com.google.code.gson:gson:2.11.0 (.runtime/lib/gson-2.11.0.jar): S1 Gson 兼容检查 + JVM 协议 JSON 编解码
- java / javac >= 17 (系统提供) : JVM 引擎编译与运行
- python3 >= 3.11 (标准库 subprocess/urllib/json/re/socket/hashlib/threading): 礼貌层与编排
- fastapi / uvicorn (requirements.txt): 本地后端 127.0.0.1:8765
- react@^18.3.1 / @mui/material@^5.16.0 / typescript@^5.5.0 / vite@^5.4.0 / tailwindcss@^4.0.0: 已安装
```
**明确不引入**：Maven/Gradle 构建工具、Jackson、HTML 无头浏览器（Playwright/Selenium）、代理池、JWT/鉴权库、新的 npm 包。

## 7. 任务列表（按依赖排序，共 5 个任务）

### T01 · 项目基础设施、运行时依赖与共享契约（P0）
- **源文件**：`start.sh`、`scripts/jvm/Main.java`、`scripts/jvm/Protocol.java`、`scripts/validation/models.py`、`scripts/validation/cache.py`、`src/types.ts`（6 个）
- **内容**：`start.sh` 自动下载 jsoup/rhino 到 `.runtime/lib/` 并预编译、导出 `JVM_ENGINE_READY` 与降级提示；`Main.java` 长驻 stdin/stdout JSONL 协议骨架与 `Protocol.java` 常量；`models.py` 增 `EngineMode`/`JVM_ENGINE_VERSION`/`StepLog`/`SandboxEvent`、`ProbePolicy.engine` 与 `STRUCTURAL_KEY_WHITELIST`；`cache.py` 将 `engine`/`engine_version` 纳入 `policy_fingerprint` 并升 `SCHEMA_VERSION=3`；`src/types.ts` 增全部 MVP 类型与 `AgentHelpOptions.json_scope`。
- **依赖**：无

### T02 · JVM 规则引擎、沙箱与 HTML 分析器（P0）
- **源文件**：`scripts/jvm/RuleParser.java`、`scripts/jvm/JsoupBridge.java`、`scripts/jvm/RhinoSandbox.java`、`scripts/jvm/KuyueChain.java`、`scripts/jvm/GroupMapper.java`、`scripts/jvm/HtmlAnalyzer.java`（6 个）
- **内容**：逐条实现 §1.4.2 语法（`@css:`、`:lt(n)`/`:eq(n)`/`:first`/`:contains()`、`@text`/`@textNodes`/`@html`/`@href`/`@src`、`&&`/`||`、`##regex##replacement##`、`{{...}}`、负索引、`-class` 排除、gbk/gb18030 透传）；`JsoupBridge` 映射 `java.getElement/getString/...`；`RhinoSandbox` 白名单 + ≤3s 看门狗 + 指令上限 + 零网络；`KuyueChain` 双分支 × `checkBook` + 卷过滤 + 前 2 章 + 首条早停；`GroupMapper` 10 组映射；`HtmlAnalyzer` 静态提取草稿与中文原因。
- **依赖**：T01

### T03 · Python 礼貌层 ↔ JVM 边界、网页提取与 REST API（P0）
- **源文件**：`scripts/validation/jvm_runner.py`（新）、`scripts/validation/extract.py`（新）、`scripts/validation/kuyue.py`（改）、`scripts/validate_sources.py`（改）、`scripts/validation/report.py`（改）、`server/app.py`（改）、`src/lib/api.ts`（改）（7 个）
- **内容**：`JvmProcess` + `JvmChainRunner`（唯一网络出口、charset 解码、逐步骤抓取与求值、超时预算、`JvmUnavailable` 降级）；`WebSourceExtractor`（URL/HTML 草稿 + 中文原因 + 一键串联）；CLI `--engine auto|jvm|declarative` 与 `50203` 拒绝伪造；`report.py` 附加 `engine_used`/`step_logs`；`server/app.py` 新增 `POST /api/extract`、扩展 `/api/validate/probe` 与 `/api/health`、单条限制 `40013`、`redact_deep` 结构键；`api.ts` 同步契约。
- **依赖**：T01、T02

### T04 · MVP 3 步向导 UI、逐环节日志与 AI prompt 框（P0）
- **源文件**：`src/App.tsx`、`src/pages/Wizard.tsx`、`src/pages/Edit.tsx`、`src/pages/Report.tsx`、`src/components/AgentHelpPanel.tsx`、`src/lib/agent.ts`、`src/state/store.tsx`（7 个）
- **内容**：隐藏批量总览与写回确认；常驻「单条模式」徽标与脱敏提醒；3 步向导（输入 → 提取/书源预览与 S0 即时反馈 → 校验日志与 AI prompt）；五列矩阵 + `all_four_pass` 徽章 +「按酷阅口径 xxx（诊断，不自动禁用）」+ 逐环节日志复制/下载；prompt 常驻可复制、`json_scope` 精简选项、指令扩展、出口 fail-closed、复制降级、粘贴 AI JSON 回步骤 2。
- **依赖**：T01、T03

### T05 · 回归测试、晋江案例验收与文档回写（P0）
- **源文件**：`scripts/test_validation_report.py`、`scripts/regression.mjs`、`.runtime/qa/mvp-jjwxc-offline.json`（新）、`README.md`、`docs/system_design.md`（5 个）
- **内容**：单测覆盖规则语法、`ClassShutter` 拒绝、≤3s 脚本超时、降级口径、缓存 `engine` 隔离、BUG-A/BUG-B、软失败不自动禁用；前端回归覆盖 3 步向导、prompt 脱敏出口与复制降级；用 `single-probe` 录制快照做**离线回放**验收晋江案例（不发起在线探测）；核对 `sources/` SHA-256 不变并回写验收清单。
- **依赖**：T02、T03、T04

## 8. 共享知识（Shared Knowledge）

1. **铁律**：`SOFT_VERDICTS = {timeout, unreachable, auth_required, needs_client_test, unknown}` 绝不自动禁用；`decide_disposition()` 只接受 `verdict`，**禁止**读取 `kuyue_groups` / `kuyue_invalid_group_names` / `all_four_pass` / `step_logs`；软失败自动禁用数恒为 0。
2. **酷阅分组仅诊断**：10 组字符串逐字对齐 `BookSourceCheckRepository.kt`；Q5 措辞统一「按酷阅口径 xxx（诊断，不自动禁用）」；`writeSourceComment=false`，绝不写回 `bookSourceGroup` / `bookSourceComment` / `respondTime` / `enabled`。
3. **Rhino 沙箱零网络**：`ClassShutter` 仅放行 §1.4.4 白名单；单脚本 ≤3000ms 看门狗强制中断 + 指令上限；Java 侧无 `java.net.*`、不调用 `Jsoup.connect`；所有 HTTP/TCP 仅由 Python 礼貌层执行，不注入 Cookie/登录态，401/403 止于 `auth_required`。
4. **引擎双口径与缓存隔离**：MVP 主通道 `engine=jvm`；保留 `--mode kuyue` 声明式对照/降级；`policy_fingerprint` 含 `engine` + `engine_version` + `four_stage` + `kuyue_settings`；缺依赖时 `auto` 降级且 `degraded=true`，显式 `jvm` 返回 `50203` 不伪造结论。
5. **礼貌访问**：单根域恒 1 并发、间隔 `max(1000ms, concurrentRate)`；`policy.timeout ≤ 30s`、`max_retries ≤ 3`、`workers ≤ 16`、`thread_count` 仅设置快照；`RequestBudget` 触顶一律 `unknown`，不写失效分组；`quickMode=false`。
6. **脱敏 fail-closed 与 BUG-A/B**：所有 API 响应 `{code, data, message}`；所有日期 ISO 8601 UTC；`redact_deep` / `assertNoPlaintextSecrets` 前后端双出口断言；`identity_key` 保留 `#`/`##` 与 `?` 查询不重编码（BUG-A）；纯数值统计表键名不掩码（BUG-B）；新增结构键入 `STRUCTURAL_KEY_WHITELIST`。
7. **单条与不做**：一次只处理 1 个网页 / 1 条书源，多条提示拆分（`40013`）；不覆盖 `/workspace/sources/`、不写回 GitHub、不做写回确认页、不执行页面 JS 做提取、不做付费墙/DRM 绕过。
8. **错误与降级可解释**：任何失败都给中文人话 + 可编辑草稿/待复核结论 + AI 求助 prompt，不空白、不堆栈、不伪造 `passed`/`failed`；离线模式不假装在线结论。

## 9. 任务依赖图

```mermaid
graph LR
    T01["T01 基础设施与共享契约<br/>start.sh / Main / Protocol / models / cache / types"]
    T02["T02 JVM 规则引擎与沙箱<br/>RuleParser / JsoupBridge / RhinoSandbox / KuyueChain / GroupMapper / HtmlAnalyzer"]
    T03["T03 Python↔JVM 边界与 API<br/>jvm_runner / extract / kuyue / validate_sources / report / app.py / api.ts"]
    T04["T04 MVP 3 步向导与 prompt<br/>App / Wizard / Edit / Report / AgentHelpPanel / agent.ts / store.tsx"]
    T05["T05 回归测试与晋江案例验收<br/>test_validation_report / regression.mjs / offline qa / README / design"]
    T01 --> T02
    T01 --> T03
    T02 --> T03
    T01 --> T04
    T03 --> T04
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

## 10. 验收标准（含晋江案例预期结果）

### 10.1 功能与不变量验收

- [ ] `./start.sh` 从 Maven Central 准备 `jsoup-1.17.2.jar` / `rhino-1.7.14.jar` 到 `.runtime/lib/`，`/api/health` 显示 `jvmEngine`；删除 jar 后 `engine=auto` 清晰降级声明式并显示中文原因，`engine=jvm` 返回 `50203` 不伪造结论；`.runtime/` 与 `*.jar` 不入库。
- [ ] `python3 -m unittest discover -s scripts -p 'test_*.py'` 与 `node scripts/regression.mjs` 全绿；新增语法、沙箱、超时、降级、缓存隔离用例。
- [ ] Rhino 沙箱单测：`org.jsoup.Jsoup.connect` / `java.net.URL` / `java.io.File` / `java.lang.Runtime` / `System.exit` 均被 `ClassShutter` 拒绝并记 `sandbox_events`；`while(true){}` 在 ≤3s 被强制中断且无残留线程。
- [ ] 缓存：同一 `identity_key` + `rules_hash`，`engine=jvm` 与 `engine=declarative` 结论互不复用，`policy_fingerprint` 明确包含 `engine` 与 `engine_version`。
- [ ] `POST /api/extract` 对 URL 与 HTML 均产出符合 `BookSource.kt` 契约的单条草稿并通过 S0；JS 动态渲染页给可编辑草稿 + 中文原因，无空白/堆栈；上传 HTML 0 网络请求。
- [ ] 摘要、日志、报告、prompt 与下载文件中明文 Cookie / Token / PAT = 0；BUG-A / BUG-B 不回归；软失败自动禁用数 = 0；`sources/` 文件 SHA-256 不变。
- [ ] 步骤 3 常驻 prompt 默认含脱敏完整 JSON，可切「仅规则字段」；勾选/输入实时预览；一键复制有 Toast、失败有全选/下载降级；粘贴 AI 返回 JSON 回步骤 2 立即 S0/S2 反馈。

### 10.2 晋江文学案例预期结果（离线验收基准：`/workspace/processed/single-probe/`）

> 使用录制的 `source.json` + `free-body.html`（33788 字节，`<meta charset=gb18030>`）**离线回放**，本轮不发起任何在线探测；以下为 JVM 引擎按规则语义的**预期收敛形态**，最终以工程师离线回放输出为准。

| 维度 | 输入事实 | 预期 JVM 引擎结果 |
|---|---|---|
| 编码 | `searchUrl` 尾部 `,{"charset":"gbk"}`；`free-body.html` 声明 `gb18030` | Python 以 `gb18030` 解码并传 `charset="gb18030"`；Java 不二次解码；日志标明 `charset_detected=gb18030` |
| 搜索 | `ruleSearch.bookList = @css:tbody tr:lt(5)`；`name=tag.a.1@text`；`bookUrl=tag.a.1@href` | Jsoup 真实执行 `@css:tbody tr:lt(5)` → 命中 5 行（不再 `RULE_UNSUPPORTED`），解析出首条书，`search` 列 `passed`、`hits=5` |
| 搜索辅助字段 | `ruleSearch.lastChapter` 的 `<js>` 含 `org.jsoup.Jsoup.connect(url).get()` | `ClassShutter` 拒绝 → `sandbox_events` + `js失效` 诊断分组 + `JS_RUNTIME_REQUIRED`；核心链路不中断（U2 假设），人话建议提示客户端核实该字段 |
| 发现 | `ruleExplore.bookList = tbody@tr!0||class.b module@tag.li!-1`；`name`/`author`/`bookUrl` 为 `@js:` 使用 `java.getElement` | `java.getElement` 映射到 Jsoup 解析结果后 Rhino 求值；`discovery` 列可收敛为 `passed`（若某条 `@js:` 依赖未注入上下文则 `needs_client_test`，绝不伪判失效） |
| 详情 | `ruleBookInfo.intro` 含 `@js:` + `java.getString`；`tocUrl` 由搜索/详情解析 | `tocUrl` 已具备则 pass-through `passed`（零请求）；否则对已抓取详情页执行 `java.getString` 绑定求值 |
| 目录 | `ruleToc.chapterList = @css:tr[itemprop~=chapter]`；`chapterUrl` 含纯计算 `<js>` | Jsoup CSS 命中章节行，`<js>` 在沙箱内用 `result` + `chapter.title` 纯计算拼 URL（无网络）→ 卷标题过滤 + `take(2)` + `next_url`，`toc` 列 `passed` 或明确 `failed`（0 章 → `搜索目录失效`） |
| 正文 | `ruleContent.content = class.b module@tag.li.0@textNodes&&...##regex##` | `@textNodes` + 正则替换真实执行 → `content` 列 `passed` 或明确 `failed`（0 文本 → `搜索正文失效`） |
| 结论与铁律 | 上述诊断标签 + 权威 S0–S5 | 五列矩阵收敛出真实分项，`all_four_pass` 徽章如实展示；`kuyue_groups` 以「按酷阅口径 xxx（诊断，不自动禁用）」呈现；`verdict`/`disposition` 仅由 `evaluate_matrix()` 决定，软失败 → `REVIEW`，**绝不自动禁用**；prompt 默认含脱敏完整 JSON，可直接复制给 AI |
