# ku-sources · 书源傻瓜抓取 / 制作 / 校验 / 修改工具

> 给一个网址，自动生成可编辑书源草稿；可视化改规则、逐环节验证命中，改不动就一键复制脱敏上下文找 AI 帮忙。附带一份整理好的书源库、分层校验引擎与本地源库治理闭环。

## 核心能力

| 能力 | 说明 |
|---|---|
| **网页抓取生成草稿** | 静态 HTML 提取：GET/POST 与 `onclick`/脚本跳转搜索（E1）、隐藏字段、分页 `{{page}}` 与 Legado `<a,b,c>` 括号分页、相对地址、gb18030/GBK 全路径 `charset`（E2）；**结构化 HTML 书单优先**于内嵌 JSON 猜测，`.book-li` / `.tt` / `.tjimg` / `.piclist-img` / `div.item` 等列表候选打分；免费/VIP 多容器目录合并（E3）、`og:novel:*` 详情回退（E4）；自动识别分类/榜单入口生成 `exploreUrl` + `ruleExplore`；JS 动态渲染页面给**可编辑草稿 + 中文原因**，不空白、不堆栈 |
| **A/B/C 候选池与整条择优** | 以随仓库提供的**书源库本身作为权威模板库**（站点模板入口已退出制作流程，E5）：A 同 `host` 精确复用、B 相似框架参考（阈值 0.7 + 同根域仅作候选展示）、C 现场全链路提取（始终执行）；三条候选各自完整走 `checkSource` 后按门禁与通过环节择优，**不自动逐字段拼接**；同分库内复用优先，仍同分并列展示 |
| **3 步傻瓜向导 + 多候选对比编辑（Web）** | ① 输入网页 URL / HTML / 单条书源 JSON → ② 纵向候选卡片（推荐标记、字段差异高亮、拖拽排序、单条重提、字段级复制自动复验、从列表删除/从库删除、多候选草稿）与表单/JSON 编辑、实时 S0 提示、粘贴 AI 返回 JSON → ③ 三态结论 + 五列矩阵 + 逐环节日志 + AI 求助 prompt |
| **真实规则校验** | Node MVP 对齐酷阅 `BookSourceCheckRepository` 搜索/发现双分支 × 详情/目录/正文；首选探测词「我的」+ 5 词换词复核；支持 POST 选项、相对 URL、内联 `@js:` 初始化、JSONPath（`$.[*]` / `$..key` / `[0,1]` / `||` 备选路径 / `{{$.field}}`）、`<,A>` 分页；输出 `failed_stages` 精确指向卡住的链路 |
| **只读沙箱 + 脚本实测** | 默认只读 `node:vm` 沙箱求值 `@js:`/`<js>` 的 DOM 绑定（`java.getElement`、`Jsoup.parse` 等），联网脚本记 `needs_client_test` 不误判失效；勾选「脚本实测」或 `--script-probe` 后启用受控 Legado 运行时，通过同步 HTTP worker 真实执行 `java.ajax/get/post` 等联网脚本 |
| **站点存活判定** | `siteAlive.js` 基于多轮探测输出 `PROTECTED_SUCCESS / ALIVE / ALIVE_BLOCKED / REDIRECT / UNKNOWN / DEAD` 六类；仅停服公告、默认页、域名停放、持续 DNS/连接失败、持续 404/502/503/504 等证据确凿才判 `DEAD`，避免误删 |
| **Python 分层校验** | S0–S5、8 类 verdict、三态 `ENABLE / REVIEW / QUARANTINE`、酷阅五列诊断；「超时 ≠ 失效」，软失败绝不自动禁用 |
| **AI 求助 prompt** | 默认全量脱敏 JSON，支持「仅规则字段」精简、自定义诉求、实时预览、一键复制/全选/下载 `.md`；fail-closed 断言阻断明文凭据 |
| **客户端实测证据闭环** | 在 Web 步骤 3 或 CLI 登记 KUreader 实测摘要，绑定 `identity_key + rules_hash`，人工 `--confirm` 后 `REVIEW → ENABLE`，全程留审计日志；另有 `merge-client` 批量合并手机客户端导出的校验结果 |
| **本地源库与治理闭环** | SQLite 小库种子 `tools/db/data/library.sqlite` 随仓库预置（1768 条：校验成功 272 / 未通过 1496，含审核标记 149 条），运行时自动复制到 `.runtime/library.sqlite`（版本化迁移 + 自动备份 + 一键恢复 + 持久化任务队列）；**成功基线保护**贯穿校验、合并、删除；侧栏分组树与快捷视图筛选、分组管理与批量打标签、手工顺序（拖拽 / ↑↓，导出顺序同步）；默认不写 `sources/*.json`，按需多选导出、分片校验、查重合并、失败原因写回、审核标记与真失效清理 |

**安全边界**：默认所有网络请求由礼貌层统一发出（单根域 1 并发、≥1000ms 间隔、2MB 上限）；只读沙箱禁 `eval`/`require`/网络，单脚本 ≤3s；开启脚本实测后由独立 `scriptHttpWorker.js` 代理同步 HTTP，仅允许 http/https、拒绝本机/私网地址（防 SSRF）、受总耗时与请求次数上限约束；Web 服务仅监听 `127.0.0.1`；Cookie / Token / PAT 脱敏 fail-closed，不落盘（本机源库单条读取例外放行规则内的公开 API `token=` 模板）。

## 全流程总览

```mermaid
flowchart TD
  A[输入层<br/>网页 URL / HTML / 单条书源 JSON / 客户端导出] --> B[候选池 candidates.js]
  B --> B1[A 查库精确复用 同host<br/>B 相似框架 0.7 + 同根域]
  B --> B2[C 现场全链路提取 extract.js<br/>onclick / GBK / 多容器目录 / og meta]
  B1 --> C[A/B/C 统一 checkSource<br/>整条校验，不写库]
  B2 --> C
  C --> E[校验引擎 check.js]
  E --> E0[S0 契约校验]
  E0 --> E1[搜索分支 / 发现分支<br/>探测词「我的」→ 换词复核]
  E1 --> E2[checkBook: 详情 / 目录前2章 / 正文]
  E2 --> E3[五列矩阵 + failed_stages + 酷阅诊断分组]
  E3 --> D[整条择优 + 纵向对比编辑<br/>推荐标记/字段差异/复制复验/草稿]
  D --> F[输出: 三态结论 / 逐环节日志 / 脱敏 AI prompt / A-B-C 候选]
  E1 -. 脚本规则 .-> G{脚本实测开关?}
  E2 -. 脚本规则 .-> G
  G -->|关 默认| G1[只读沙箱 jsSandbox.js<br/>DOM/Jsoup 求值，联网记 needs_client_test]
  G -->|开 --script-probe| G2[受控 Legado 运行时<br/>java.ajax/get/post + scriptHttpWorker 公网桥接]
  G1 --> E3
  G2 --> E3
  F --> H[源库写回 store.recordValidation]
  H --> H1{成功基线保护<br/>原成功且本次失败?}
  H1 -->|是| H2[仅写诊断 report_json<br/>保留成功时间与 ENABLE，不写失败标签]
  H1 -->|否| H3[写 verdict / 成功时间 / 分组 未通过:原因]
  H2 --> I[源库治理]
  H3 --> I
  I --> I1[查重与相似对比 → 合并 prompt → 应用合并替换]
  I --> I2[分片校验 / 失败原因写回 / 审核标记]
  I --> I3[站点存活复核 siteAlive.js → 仅真 DEAD 删除]
  I --> I4[客户端实测证据闭环 / merge-client]
  I --> I5[按需导出 sources/*.json 或 KUreader 导入]
  I1 --> H
  I2 --> H
```

### 子流程 1 · A/B/C 候选池、现场提取与整条择优（`candidateLookup.js` + `candidates.js` + `extract.js`）

1. **查库出 A/B 候选**（`tools/db/candidateLookup.js`）：A 仅 `host` 完全一致才算精确复用（成功/`ENABLE` 优先）；B 仅取成功源，轻量预筛同根域 / 同 host / 名称相似 ≥0.7 后以相似源为骨架替换 `bookSourceUrl`。同根域（如 `www` ↔ `wap`）只作候选展示，不视为精确命中。
2. **C 现场提取始终执行**（`strategy=auto|extract|library`）：识别编码（UTF-8 / gb18030 / GBK）与字符集声明，经唯一礼貌出口 `fetch.js` 取回页面；分析 GET/POST 表单与无 `<form>` 的 `onclick` / 脚本跳转搜索（E1），GBK 全路径统一附加 `charset`（E2），分页变量 `{{page}}` 与 `<a,b,c>` 括号分页；免费/VIP 多章节容器合并为 `@css:` 选择器组（E3），详情页回退 `og:novel:*` meta（E4）。
3. 打分选择列表结构：优先结构化 HTML 书单，候选含 `div.book-list li`、`ul.book-list li`、`li.book-list`、`div.book-item`、`div.result-item`、`div.list-item`、`div.item`、`.book-li`、`.tt`、`.tjimg`、`.piclist-img`，按含链接比例、文本长度、语义类名评分，并排除 `nav/header/footer`。
4. 内嵌 JSON 只有在数组元素确实同时具备书名与链接/ID 键时才当 JSON 书单处理，避免 Nuxt/SSR 页里的状态数组把 HTML 书单误判为 JSON 接口；其后才尝试从 `<script>` 静态字符串提取 JSON API 端点（忽略静态资源与动态拼接）；从分类/榜单链接生成 `exploreUrl` + `ruleExplore`，纯 JS 渲染页面给可编辑草稿与中文说明。
5. **统一校验与择优**：A/B/C 各自完整跑 `validateS0` + `checkSource`（只返回结果，不写库），按 `all_four_pass` → 通过环节数 → 结构化错误少 → 同分库内复用优先排序，仍同分则并列展示（`recommended_ids` / `tied`）；超预算候选标记 `budget_exceeded`，不参与推荐。步骤 2 以纵向卡片对比、字段差异高亮、字段级复制后自动复验与草稿保存呈现；`templates.js` 已退出制作流程（E5），仅保留作历史回归资料。详见 [`docs/candidate-workflow.md`](docs/candidate-workflow.md)。

### 子流程 2 · 校验引擎（`tools/mvp/src/check.js`）

1. **S0 契约校验**：`bookSourceName`、`bookSourceUrl`、`bookSourceType`、三处必需规则键；失败直接 `invalid / QUARANTINE`。
2. **探测词策略**：首选 `我的`，按 `['我的','小说','三','a','abc123']` 顺序复核；通过 `looksLikeEmptySearch` 识别空 JSON 数组、空提示文案、极短无列表 HTML 等「内容状态」，换词重试，避免误判为「规则失效」；反爬/风控页单独识别，不归入空结果。
3. **搜索地址解析**：支持 POST 选项 `url,{...}`、相对路径按 `bookSourceUrl` 补全、URL 末尾内联 `@js:` 初始化、`expandPageBrackets` 展开 `<,{{page}}.html>` 分页括号；`extractFirstBookFromJson` 支持 JSONPath 与 JSON 响应字段提取。
4. **搜索/发现双分支 × checkBook**：任一分支拿到首条书后进入详情、目录（前 2 章）、正文校验，记录 `stage_matrix` 五列状态、`steps`、`evidence`、`sandbox_events` 与酷阅诊断分组。
5. **失败定位**：`failedStages(stage)` 输出 `failed_stages`（如 `['toc']`、`['search']`），供 Web 与 CLI 打上「部分链路失败（目录）」等具体原因；`needs_client_test / timeout / auth_required / unknown` 属软失败，按 `REVIEW` 处理、绝不自动禁用。

### 子流程 3 · 只读沙箱与脚本实测（`jsSandbox.js` + `scriptHttpWorker.js`）

| 模式 | 开关 | 能力 | 边界 |
|---|---|---|---|
| 只读沙箱（默认） | 无 | `@js:` / `<js>` 中的 `java.getElement` / `getString` / `getHtml` / `getAllElement` / `getUrl`、`org.jsoup.Jsoup.parse().select()`、`source` / `cookie` / `cache`、IIFE 与尾表达式返回、Rhino `[a,b]=>` 箭头语法归一化 | 禁 `eval`/`require`/`process`/网络，单脚本 ≤3s；含 `Jsoup.connect` 等联网调用记 `needs_client_test`（`JS_RUNTIME_REQUIRED`），不写「目录失效」等误判 |
| 脚本实测 | Web 勾选「脚本实测」；CLI `--script-probe`；API `scriptProbe: true` | 在上面基础上开放 `java.ajax/get/post/put`、`getCookie/putCookie/removeCookie`、`encodeURI/decodeURI`（支持 GBK 编码）、`base64Encode/Decode`、`md5Encode`、`sha256`、`source.getBook/getString/get`；`java.put/get` 共享变量贯穿 searchUrl 初始化与 bookList 提取 | 同步 HTTP 由 `scriptHttpWorker.js` 子进程桥接；仅 http/https、DNS 解析后拒绝私网/回环/本机、总耗时 ≤15s、请求数 ≤20、单次 ≤6s、凭据脱敏记入 `sandbox_events` |

典型收益：`#184` 由 `needs_client_test` 实测转为通过，`#605` 发现分支脚本实测通过，`#647` 内联 `@js:` + JSON `<js>` 链路可按实测结果定位。

### 子流程 4 · 站点存活判定与「网站失效」清理（`siteAlive.js`）

针对历史「网站失效」标签的逐条复核（45 条两轮探测 → 5 条真失效删除、40 条重标为存活/反爬/超时/需客户端实测）：

- `PROTECTED_SUCCESS`：已确定成功源直接保护，不删除。
- `DEAD`：停服公告 / 服务器默认页 / 域名停放页（即使 HTTP 200）、全部探测 DNS 失败、全部连接失败、主页与搜索端点持续 502/503/504、非 API 域名持续 404/410。
- `ALIVE` / `ALIVE_BLOCKED`：主页 2xx–3xx 或 401/403/429 反爬风控；API 域名根路径 404 不算失效。
- `UNKNOWN`：超时、维护、偶发错误等证据不足，保留并标记审核。

### 子流程 5 · 源库写回、保护与治理闭环（`tools/db/store.js`）

- **成功基线保护（默认开启 `preserveSuccess=true`）**：`recordValidation` 对已成功源遇到失败只写 `report_json`（带 `baseline_protected: true` 诊断），保留成功时间与 `ENABLE`，清空失败标签；`replaceGroupWithMerged` 在组内已有成功基线且关键规则兼容时保留成功状态；Web `/api/library/delete` 拒绝删除已有成功时间的记录。合并重复共 89 组、88 组应用、删 93 条，成功基线 0 降级。
- **失败原因可见化**：`failGroup` 写入 `group_name` 的 `未通过:<原因>` 标签（如 `未通过:部分链路失败（目录）`、`未通过:搜索失效`），不污染导出 JSON 里的 `bookSourceGroup`；再次通过自动清除；`backfillFailGroups` 支持历史标签升级回填。
- **审核标记**：站点存活复核等中间结论写入 `审核:<结论>` 标签（当前 151 条），便于分片继续处理。
- **重复/相似合并**：`dedupe` 找出相似组 → Web 并排对比或「生成合并 prompt 给 Agent」→ `apply-merge` 原地保留同身份记录（保留 id 与历史）并自动校验一次；`--no-validate` 可跳过。
- **客户端结果合入**：`merge-client` 按 `identity_key` 对齐 KUreader 导出的 `bookSource.json`；无失效标签记成功，带失效标签或 `// Error: xxx` 记未通过，同时清理书源 JSON 与分组里的历史残留失效标签；`--dry-run` 预演、`--group-only` 只按分组判定。

### 子流程 6 · 迁移、事务、备份恢复与持久化任务（后端升级）

- **三类数据边界**：仓库种子库 `tools/db/data/library.sqlite` 只读（运行时直接打开会报 `SEED_DB_READONLY`，内容不被修改）；用户运行库默认 `.runtime/library.sqlite`（首次启动从种子库复制，`BOOKSOURCE_DB` 可覆盖）；备份目录默认 `.runtime/backups`（`BOOKSOURCE_BACKUP_DIR` 可覆盖）；`.runtime/` 不进 Git，运行数据不会写回仓库种子库。
- **版本化迁移**：`tools/db/migrations/001~003` 依次建立/升级基线 schema、任务/备份表与查询索引；`schema_migrations` 记录每次执行状态（running/applied/failed）与 checksum（漂移拒绝），`schema_version` 与 `PRAGMA user_version` 同步；每个迁移在独立事务执行，失败回滚当前迁移并安全停止后续迁移；已有业务表的旧库迁移前自动用 `VACUUM INTO` 备份，备份失败则拒绝迁移。
- **事务与并发**：`withTransaction` 使用 `BEGIN IMMEDIATE` + 嵌套 SAVEPOINT + 失败回滚 + `SQLITE_BUSY` 退避重试；合并替换（读旧行→删旧行→更新/插入→基线保护→一致性校验）、批量打标签、客户端结果合并、历史批量导入、删除/分组等写操作全部显式事务化；合并中途失败完整回滚，多连接并发合并同一重复组按 `identity_key` 幂等收敛，不产生重复/丢失/部分提交。
- **备份与恢复**：备份使用 SQLite 原生 `VACUUM INTO` 一致快照（先临时文件 + `integrity_check` 再原子重命名），支持手动、周期（`intervalHours` 到期才创建）、保留策略（数量/天数，至少保留最新 1 个）、完整性校验；删除/合并/批量标签等重要写操作前默认自动备份；恢复必须 `confirm:true`（二次确认），恢复前自动创建安全备份，损坏备份拒绝恢复，恢复过程失败自动切回原库，成功后才启用新库并自动迁移旧备份。
- **持久化 Job Manager**：`jobs` / `job_items` 落盘任务 ID、状态（queued/running/succeeded/failed/cancelled）、时间戳、total/completed/success/failed、当前项、错误、结果、进度与每项结果；支持取消（打断在途请求并保留已完成项）、失败/取消任务重试（已完成项不重跑）、并发上限、幂等键、历史清理；服务重启自动恢复未完成任务，网络校验在事务外执行、写库与标记项完成同事务原子提交；`apply_merge` 的「合并 + merged 中间态」原子提交，重启只补校验不重复合并。
- **统一 API 契约**：成功 `{success:true,data,meta:{request_id,api_version,timestamp,duration_ms}}`，失败 `{success:false,error:{code,message,details},meta}`；保留旧版 `code:0` 与顶层业务字段、`/api/v1` 前缀别名；2MB 请求体上限（413）、统一参数校验/异常处理、`X-Request-Id` 与请求日志；`GET /api/meta` 暴露 schema/运行库/种子库/备份目录与降级状态（任务恢复失败时 `degraded=true`，默认错误日志并拒绝新任务 `503 SERVICE_DEGRADED`）；`GET /api/library?page=&pageSize=` 支持可选分页（不传仍返回全部）。
- **新接口**：`POST /api/jobs`（创建 validate / apply_merge 异步任务，202；幂等键优先于活动任务冲突检查，运行中重放返回原任务 200）、`GET /api/jobs`、`GET/DELETE /api/jobs/:id`、`POST /api/jobs/:id/cancel|retry`、`POST /api/jobs/cleanup`；`GET/POST /api/backup`、`POST /api/backup/periodic|verify|prune|restore`。详细设计、Schema 变更、迁移方案、事务/任务架构与残余风险见 [`docs/backend/BACKEND-UPGRADE.md`](docs/backend/BACKEND-UPGRADE.md)。

## 快速开始

### 新设备 / 新 Agent 接手（一条龙）

```bash
git clone https://github.com/qishangjh/ku-sources.git && cd ku-sources
npm run setup     # 仅首次：安装唯一外部依赖 cheerio（需要 Node 22+，SQLite 用内置 node:sqlite）
npm start         # 启动 Web：http://127.0.0.1:8765
npm run stats     # 命令行看源库统计（总数 / 校验成功 / 待重测）
npm test          # 全部离线回归（MVP 181 + DB 42 + Web 59 = 282）
```

种子库 `tools/db/data/library.sqlite` 已随仓库提交（1768 条：校验成功 272、未通过 1496，含审核标记 149 条与手机客户端校验合并结果），克隆后无需导入即可直接使用：首次启动自动复制到用户运行库 `.runtime/library.sqlite` 并完成版本化迁移，种子库本身只读；`.runtime/` 是本机运行库、备份与临时目录，不进仓库。可用 `BOOKSOURCE_DB` 指定其他用户运行库路径、`BOOKSOURCE_BACKUP_DIR` 指定备份目录。

> Windows 说明：`npm test` / 沙箱已跨平台适配——测试环境变量经 `tools/test-env.cjs` 以 `node --require` 注入（不再依赖 POSIX 前缀语法）；独立沙箱子进程在 win32 直接启动 node（无 `/bin/sh` 与 `ulimit`，资源上限由 `--max-old-space-size` 与墙钟超时约束），隔离元数据如实标记 `degraded=true, reasons=['windows_no_setuid']`，仅 POSIX 专属的 nobody 降权用例在 Windows 跳过。

### 方式一：网页界面（推荐）

```bash
cd tools/web
npm start
# 浏览器打开 http://127.0.0.1:8765
```

- **① 输入 → ② 预览/修改 → ③ 日志/求助**：单条即时流程，可导出单条 JSON 导入 KUreader，或把 AI prompt 复制给 Agent 修规则后粘贴回步骤 2 复验；步骤 3 的校验同样支持「脚本实测」开关。
- **② 多候选对比编辑（A/B/C）**：`/api/extract` 一次给出库内精确复用（A）、相似框架（B）与现场全链路提取（C）候选及推荐理由；纵向卡片支持折叠/展开、拖拽排序（仅本次展示顺序，不持久化）、字段差异高亮、字段级「采用此值」自动复验、单条重新提取、从对比列表删除（不动数据库）、从数据库删除（仅 A/B 中未受保护源，二次确认展示名称与地址，受保护成功源禁用）、多候选另存草稿（内存态 TTL 6 小时，不写入主导入文件）。
- **④ 源库**：左侧快捷视图（全部 / 已成功 / 待重测 / 审核中 / 未分组）+「我的分组」树 +「自动标签」一键筛选，顶栏支持名称 / 网址 / 分组 / ID 全局搜索；抓取/粘贴的源只入库不导出；支持全选/多选导出、校验全部、校验三天内未校验成功的、导出已校验成功，校验成功自动写入当前时间点，规则变更自动失效需重测。批量校验有实时进度条（`/api/library/validate/status`）与停止按钮（`/api/library/validate/stop`）；勾选「脚本实测」后批量校验会真实执行受控联网脚本（不同根域按并发数并行，同一根域仍严格 1 并发、间隔 ≥1000ms）。
- **分组与顺序管理**：点侧栏「管理分组」或工具栏「管理分组 / 批量分组」，可新建、重命名、删除（可选迁移组内书源到目标分组）、↑↓ 调整分组顺序，并对勾选书源一键「追加 / 设为唯一 / 移除」用户分组；自动标签 `未通过:` / `审核:` 原样保留，改分组不清除成功时间。表格首列 `⋮⋮` 可拖拽或用 ↑↓ 调整书源顺序，支持按名称 / 成功时间 / 最近校验 / ID / 更新时间查看；**手工顺序即导出顺序**，仅重排当前筛选出的行在全局序列中的相对位置，不扰动其他行。
- **重复 / 相似书源合并工作流**：源库列表点行或查重弹窗点「编辑」→ 编辑页并排对比相似书源 →「生成合并 prompt 给 Agent」→ 把 Agent 返回的 JSON 数组粘贴回「应用合并结果（替换旧书源并自动校验）」→ 系统按组用合并结果替换旧书源（同身份原地保留 id，其余删除）并自动校验一次，返回 `baseline_protected` 说明；校验不通过的原因自动写入分组 `未通过:<原因>`（不污染书源 JSON），通过后自动清除。查重弹窗的「生成全部合并 prompt」同样支持按组顺序整批应用。
- **合并手机客户端校验结果**：`merge-client --file bookSource.json` 读入酷阅/Legado 导出的书源数组，按 `identity_key` 对齐源库：`bookSourceGroup` 未带失效类标签（`失效` / `校验超时`）即记为校验成功（`valid/ENABLE`、写成功时间、清除旧 `未通过:` 标签）；带失效标签（如 `网站失效`、`搜索目录失效`、`js失效`、`校验超时`）或注释首行 `// Error: xxx`（如 `下载链接为空`）记为未通过，原因写入失败类型与分组 `未通过:<原因>`；同时剔除旧分组里客户端历史残留的失效标签（书源 JSON 的 `bookSourceGroup` 同步清理，规则字段不动）。导出中未命中的书源以 `unmatched` 列出并给出同站点候选。
- **前端模块化**：`public/index.html` 通过 `<script type="module" src="/js/main.js">` 加载 13 个原生 ES Modules（无需构建工具），按职责拆为工具常量、共享状态、源库视图、分组管理、查重合并、详情/导入、相似对比、契约表单与向导、运维面板、主题切换；共享状态集中在 `state.js`，跨模块动作通过 `bridge.js` 注册表注入，**模块依赖为单向树、零循环引用**；服务端静态白名单仅放行 `index.html`、`tokens.css`、`style.css` 与 `js/` 下已登记模块，路径穿越与旧 `/app.js` 均返回 404。
- **UI 设计系统**：以 [shadcn/ui](https://github.com/shadcn-ui/ui)（New York v4 · Blue）为上游，`public/tokens.css` 引入其 oklch 语义令牌（`--background` / `--foreground` / `--card` / `--primary` / `--muted-foreground` / `--sidebar-*` / `--chart-*` / `--radius` 等）与 light/dark 双模式；`public/style.css` 对齐 Button / Card / Badge / Input / Table / Tabs / Dialog / Progress 规范并标注 `data-slot`。顶栏主题按钮支持「浅色 → 深色 → 跟随系统」三态切换（持久化到 `localStorage`，首屏防闪烁），原生表单控件随 `color-scheme` 自动适配。

### 方式二：源库命令行

```bash
node tools/db/cli.js import-existing                        # 导入项目已有全部书源与历史校验结果（幂等，已完成）
node tools/db/cli.js import --url https://m.jjwxc.net/free   # 抓取入库（不导出）
node tools/db/cli.js stats                                   # 总数 / 成功 / 三天内未成功
node tools/db/cli.js list --scope due --days 3               # 待校验队列
node tools/db/cli.js validate --scope all                    # 校验全部
node tools/db/cli.js validate --scope due --script-probe     # 校验待重测源并开启脚本实测
node tools/db/cli.js validate --scope selected --ids 1,2 --workers 4 --timeout 10000
node tools/db/cli.js export --scope selected --ids 1,2 --out selected.json
node tools/db/cli.js export --scope successful --out ok.json
node tools/db/cli.js dedupe [--threshold 0.86]               # 查重分组
node tools/db/cli.js apply-merge --ids 650,635,797,798,680 --source merged.json  # 替换重复组并自动校验（--no-validate 可跳过）
node tools/db/cli.js merge-client --file bookSource.json                          # 合并手机客户端导出的校验结果（--dry-run 预演，--group-only 只按分组判定）
node tools/db/cli.js group --ids 1,2 --name "综合小说"          # 手工改分组
node tools/db/cli.js delete --ids 1,2                         # 删除记录
node tools/db/cli.js migrate                                  # 查看/执行 schema 迁移与迁移记录
node tools/db/cli.js backup --reason manual                    # 原生 VACUUM INTO 手动备份
node tools/db/cli.js backups                                   # 备份列表
node tools/db/cli.js verify-backup --file backup-xxx.sqlite    # 备份完整性校验
node tools/db/cli.js restore --file backup-xxx.sqlite --confirm # 一键恢复（必须 --confirm）
node tools/db/cli.js periodic-backup --interval-hours 24        # 距上次备份到期才创建
node tools/db/cli.js prune-backups --keep 20                   # 备份保留策略清理
node tools/db/cli.js jobs [--status failed] [--type validate]  # 任务历史（job --id 查看详情）
```

### 方式三：单条 MVP 命令行

```bash
cd tools/mvp
npm install --no-audit --no-fund
node src/cli.js --url https://m.jjwxc.net/free          # A/B/C 候选池 -> 统一校验 -> 择优输出 + 日志 + prompt
node src/cli.js --url https://m.jjwxc.net/free --strategy extract   # 仅现场全链路提取（不查库）
node src/cli.js --source examples/jjwxc-source.json     # 校验已有单条书源
node src/cli.js --source my.json --script-probe         # 开启脚本实测（受控联网执行 Legado 脚本）
```

输出目录生成 4 个文件：`source.json`（书源）、`report.json`（结构化结果）、`log.md`（逐环节日志）、`prompt.md`（可复制 AI 求助提示词）。

### 实测示例：晋江文学城

```bash
node src/cli.js --url https://m.jjwxc.net/free
```

C 现场提取走通用规则（站点模板已退出制作流程）→ `enabledExplore=true` → 搜索 / 发现 / 详情 / 目录 / 正文 **五列全通**（发现页 `@js:` 在沙箱内求值命中「桥头楼上」，正文 2753 字），结论 `valid / ENABLE`，沙箱事件 0。Web 端 `/api/extract`（A/B/C 候选与推荐）+ `/api/validate` 结果一致。

### Web API 一览

| 接口 | 用途 |
|---|---|
| `POST /api/extract` | URL / HTML → A/B/C 候选池（`candidates` / `selected` / `selected_reason` / `recommended_ids` / `tied` / `strategy`）与提取说明，保留 `source` / `notes` / `s0` 兼容字段 |
| `POST /api/extract/retry` | 按 `origin`（A/B/C）或 `source` 单条重新提取/重校验，不写库 |
| `POST /api/candidate-drafts` | 多候选草稿 `save/load/delete/list`（内存态 TTL 6 小时，不写入主导入文件） |
| `POST /api/validate` | 单条校验（支持 `scriptProbe`、`scope=rules_only`、`goal`），返回五列矩阵 + 日志 + prompt |
| `GET /api/library`、`/api/library/stats`、`/api/library/:id` | 源库列表、统计、单条读取 |
| `POST /api/library/import`、`/api/library/update`、`/api/library/delete`、`/api/library/group` | 入库、编辑书源（规则变更自动失效）、删除（保护成功源）、改分组 |
| `GET /api/library/groups`、`POST /api/library/groups`、`/api/library/group/batch`、`/api/library/reorder` | 分组总览、分组增删改与排序、批量打标签、手工调整书源顺序 |
| `POST /api/library/validate`、`/api/library/validate/stop`、`GET /api/library/validate/status` | 批量校验、中止与实时进度 |
| `POST /api/library/dedupe`、`/api/library/similar`、`/api/library/merge-prompt`、`/api/library/apply-merge` | 查重、相似对比、生成合并 prompt、应用合并并校验 |
| `POST /api/library/export` | 按需导出书源 JSON |
| `POST /api/evidence`、`POST /api/prompt` | 客户端实测证据闭环、脱敏 AI 求助 prompt |
| `GET /api/meta` | schema 版本与迁移记录、运行库/种子库/备份目录、功能列表 |
| `POST /api/jobs`、`GET /api/jobs`、`GET/DELETE /api/jobs/:id`、`POST /api/jobs/:id/cancel`、`POST /api/jobs/:id/retry`、`POST /api/jobs/cleanup` | 持久化任务：异步校验/合并、取消、重试、幂等键、历史查询与清理（`/api/library/validate` 与 `/api/library/apply-merge` 旧同步接口内部同样走任务队列并保持响应兼容） |
| `GET/POST /api/backup`、`POST /api/backup/periodic`、`POST /api/backup/verify`、`POST /api/backup/prune`、`POST /api/backup/restore` | 备份列表/手动备份、周期备份、完整性校验、保留清理、二次确认一键恢复 |

> **统一响应契约**：所有接口成功返回 `{success:true, code:0, data, meta:{request_id, api_version, timestamp, duration_ms}, ...旧版顶层字段}`，失败返回 `{success:false, code:<HTTP状态>, message, error:{code,message,details}, meta}`；支持 `/api/v1/*` 别名。`POST /api/jobs` 返回 202 与 `Location`；请求体上限 2MB（413）；响应头 `X-Request-Id` 与 `meta.request_id` 一致。旧前端使用的顶层字段保持不变。

### 其他常用命令

```bash
# Python 分层校验（单条 / 酷阅口径）
python3 scripts/validate_sources.py --mode kuyue --input <单条书源.json> --out <report.json> --refresh
python3 scripts/validate_json.py --input <书源.json> --expected-type -1 --allow-root-collisions

# 客户端实测证据闭环（人工确认后 REVIEW → ENABLE）
python3 scripts/client_evidence.py record --source <单条书源.json> --result pass --notes "客户端实测通过"
python3 scripts/client_evidence.py apply --report <report.json> --out <derived.json> --confirm

# 离线回归测试（须在 world-traversable 路径运行，见下方环境说明）
python3 -m unittest discover -s scripts -p 'test_*.py'
(cd tools/mvp && npm test) && (cd tools/db && npm test) && (cd tools/web && npm test)   # 或根目录 npm test（282 项）
python3 scripts/scan_credentials.py --json                                            # 统一凭据形态门禁，命中退出码 1
```

### 运行环境与检测门禁（ENV-01）

- **依赖**：Node.js ≥22（内置 `node:test`），`npm run setup` 安装唯一第三方依赖 `cheerio`；Python 3.11（仅标准库 `unittest`）；JDK 17+ / Maven 3.8+ 仅在需要运行 `poc/rules-engine/build-jvm.sh` 双引擎对照时安装。
- **路径可遍历要求**：独立低权限 JS 沙箱以 `nobody` 降权运行，要求源码所在路径对低权限用户可遍历。请在 `/workspace` 等 world-traversable 路径克隆与测试；若置于 `/root` 为 `drwx------` 的私有深层目录，会出现约 36 项 `JS_SANDBOX_ISOLATION_ERROR` **环境误报**（非代码回归）。
- **现行门禁基线**：`npm test` **282/282**（MVP 181 + DB 42 + Web 59）、Python `unittest discover` **54/54**（含 SEC-01 扫描器 8 项）、`validate_json.py --input sources/verified.json --expected-type -1 --allow-root-collisions` **223/223**、POC 双引擎 **12/12**；`scripts/scan_credentials.py --json` 凭据形态扫描按 §10.4 门禁执行（未授权脱敏前，`sources/excluded-389.json` 存在 1 处已上报的历史残留）。

## 目录结构（工具主线）

```
tools/
  web/                  3 步向导 + 源库管理 Web 服务与前端（server.js / public/ / test/）
    public/js/          原生 ES Modules 前端（零构建，入口 main.js）
      main.js           装配各模块、全局 Escape 与初始化渲染
      utils.js / state.js / bridge.js  通用工具与常量 / 单一共享状态 / 跨模块动作注册表
      library.js        源库表格、侧栏筛选、手工排序、列宽、批量校验与导出
      groups.js         分组管理弹窗（新建/改名/删除迁移/排序/批量打标签）
      dedupe.js         查重与合并工作流、删除确认弹窗
      detail.js         详情抽屉与导入弹窗
      similar.js        相似书源并排对比与合并应用
      formSchema.js     BookSource 8 分区 / 86 字段契约定义
      editor.js         视图导航、步骤 1/2/3 向导与字段表单
      candidates.js     A/B/C 候选纵向对比卡片、字段差异、拖拽与草稿
  db/                   本地 SQLite 源库（store.js / jobs.js / backup.js / migrator.js / migrations/ / cli.js / client-merge.js / candidateLookup.js / data/library.sqlite 种子库随仓库提交）
  mvp/                  单条执行引擎（CLI、候选池、提取、规则求值、沙箱、日志、prompt）
    src/
      cli.js            CLI 入口（--strategy auto|extract|library）
      candidates.js     A/B/C 候选池组装、统一 checkSource 与推荐择优（不写库）
      extract.js        静态 HTML 提取草稿（E1–E5：onclick/GBK/多容器目录/og meta/无模板）
      templates.js      历史站点模板示例（已退出制作流程，仅回归资料）
      fetch.js          唯一礼貌网络出口
      rules.js          CSS / Legado 声明式规则引擎
      jsonPath.js       轻量 JSONPath 求值（$.[*] / $..key / [0,1] / {{$.field}}）
      jsSandbox.js      node:vm 只读 DOM 沙箱 + 受控 Legado 脚本实测运行时
      scriptHttpWorker.js 脚本实测同步 HTTP 桥接子进程（公网校验 / 防 SSRF）
      siteAlive.js      站点存活六类判定纯函数（真失效证据门槛）
      check.js          五列矩阵、多探测词复核、脚本实测与酷阅分组诊断
      prompt.js         脱敏 AI 求助 prompt
    examples/           晋江已验证样例；test/ 离线单测（含 scriptProbe.test.js）
scripts/
  validate_sources.py   Python S0–S5 + 酷阅五列统一校验入口
  validation/           规则解析、在线探测、缓存、报告与酷阅链路模块
  client_evidence.py    客户端实测证据闭环
  validate_json.py      BookSource 契约校验
  build_kuyue_sources.py / split_verified.py   书源库维护脚本（见下节）
data/client-verifications.json   脱敏证据库
docs/                  产品需求、架构设计、进度总览与类图/时序图；candidate-workflow.md 为 A/B/C 候选池实现说明，REPAIR-NOTES.md 为书源修复经验与迭代优化笔记
reports/               项目实测日志与清单
```

## 当前源库快照与治理记录

| 项目 | 当前状态 |
|---|---|
| 源库总数 / 成功 / 未通过 | 1768 / 272 / 1496（`tools/db/data/library.sqlite`） |
| 审核标记 | 151 条 `审核:<结论>`（含站点存活、反爬拦截、超时待复核、域名迁移等） |
| 查重与合并 | 89 组，88 组应用，删除 93 条，794 → 701；成功基线 0 降级 |
| 仅目录失效专项 | 26 个候选，修复 4 条规则 + #393；成功 374 → 375 |
| 发现失效专项 | 54 条处理，4 条写回（#6 / #152 / #222 / #547）；成功 375 → 377 |
| 未通过全量复核 | 310 条带脚本实测复核，45 条新通过 → 421 成功（2026-12-29 替换飞卢 wap 重复源与番茄修复版后为 421；修复 #6 创世中文后为 422、修复 #7 17K 后为 423、修复起点中文后为 424），265 条写回失败原因；2027-01-02 新源在线校验后成功口径为 564，同日 S0 清理 10 条后为 554，搜索严格口径与旧基线清理后为 458，客户端标签复测清理后为 246 |
| 主流平台源修复（2026-12-29 ~ 2027-01-01） | 飞卢小说网 www（新增 #799，删除两条重复 wap 源 #134/#252，GBK 搜索 + 免费/VIP 目录合并 + `og:novel:*`）、番茄小说 #4（以未脱敏且保留换行的干净 `jsLib` 原地替换）、番茄漫画 #673（正文改 DH 阅读通道优先、CM 回退，实测预告 73 图 / 第 1 话 48 图）、起点中文 #77（移动端 SSR 榜单/目录/正文）；另删除与 #77 同规则的重复源 #794，成功基线保持 424 |
| `aoaostar/legado` 批量导入（2027-01-01） | 源 3907 条，经结构校验、`identity_key` 与归一化 URL / host+名称去重、凭据脱敏断言过滤后新增 1658 条（文本 1566 / 漫画 54 / 音频 24 / 听书 14），`origin=import:aoaostar-legado`；**未做在线校验**，不并入成功口径 |
| 新源在线校验（2027-01-02） | aoaostar 导入的 1658 条全部在线校验：新增通过 140（valid/ENABLE），invalid 473 / rule_mismatch 486 / unknown 457 / needs_client_test 102；成功口径 424 → 564；同日 S0 清理 10 条后为 554，搜索严格口径与旧基线清理后为 458，客户端标签复测清理后为 246 |
| S0 契约清理（2027-01-02） | 成功口径中 10 条 S0 不通过（7 条 `bookSourceUrl` 非 http(s)、2 条缺必需规则键、1 条「书库」），S0 失败改为无视 `preserveSuccess` 直接 `invalid / QUARANTINE`；成功 564 → 554 |
| 搜索严格口径与旧基线清理（2027-01-02） | 搜索分支存在时必须以搜索通过为准（`allFourPass` 要求 search passed），发现分支不再兜底搜索失败；搜索硬失败判 `rule_mismatch / QUARANTINE`，反爬/超时/连接类软失败判 `unknown / REVIEW`。去掉 54 条旧基线（legacy/diagnostic 受保护成功基线）按最近校验结果降级；53 条「搜索失败仍通过」源按新口径复测：26 条 `rule_mismatch`、15 条 `unknown`、1 条 `needs_client_test`、11 条搜索已恢复仍 `valid`。成功 **554 → 458**（local 161 / client 297 / diagnostic 0） |
| 客户端标签清理（2027-01-02） | 297 条 `client:bookSource.json` 客户端标签成功源按当前引擎重新在线校验：85 条 `valid/ENABLE`（转为本地实测成功）、51 条 `rule_mismatch`、74 条 `needs_client_test`、87 条 `unknown`；`successful_client` 归零，成功 **458 → 246**（local 246 / client 0 / diagnostic 0） |
| 性能优化（2027-01-02） | 礼貌层按 host 复用 keep-alive 连接（同域 `maxSockets=1`）；沙箱异步求值改为常驻低权限 worker 池复用（每次求值仍新建 vm context，超时/资源超限仍杀进程重建）；`store` 增加写事务提交即递增的数据版本号，`/api/library` 列表/统计/分组/分面按版本号记忆化；`/api/v1` 只返回统一信封，不再复制顶层旧版字段（响应约减半） |
| 漫画源修复（2027-01-02） | 看漫画 #223/#695 目录规则 `-$.data.[*]` → `$.data`（原写法无法解析）；引擎补齐 JSON 目录 `chapterUrl` 的 `{{$.field}}` 模板展开、正文 `JSONPath 前缀 + @js` 的 result 传递、尾表达式提取对箭头函数 `=>` 的误判修复；两条源复测 `valid/ENABLE`，成功 **246 → 248** |
| 仅搜索失效源修复（2027-01-02） | 全库 44 条「详情/目录/正文通过、仅搜索失败」源：引擎优先使用 `ruleSearch.checkKeyWord` 探测词、空结果判定延后到列表解析失败后（避免结果页侧栏「没有找到」文案误判）；修复 24 条源规则（清理搜索 URL 脚本前缀、表格型站点 `table.grid tr` 选择器、`class.bookbox`/`class.item`/`class.info` 新结构、迁移域名与搜索入口、补 `checkKeyWord`、去掉错误的 `charset` 等），成功 **248 → 272**（local 272 / client 0）；其余 20 条为站点搜索关闭、JS 签名接口或验证码/CF 挑战 |
| 效率优化二轮（2027-01-02） | `/api/library` 分页缓存键去掉 page（按 scope/days/sort/filters 缓存过滤结果，翻页只切片：翻页 100ms → 4ms）；`listForFilter({summary:true})` 用 SQLite `json_extract` 取 report 摘要字段（不再全量 `JSON.parse`）；`/api/library/ids` 与分页共享过滤缓存；`/options` 用摘要模式；前端 `api()` 统一走 `/api/v1` 并解包统一信封（响应约 110KB → 55KB）；常驻沙箱 worker 按 hash 缓存 jsLib（1.4MB 只传一次：26ms → 5.4ms/次）、worker 池默认 8；CLI `validate` 并发上限 10 → 24 |
| 客户端校验结果合并（2027-01-02） | 客户端导出 `bookSource (2).json` 129 条全部按 `identity_key` 命中且均为 `needs_client_test` 源，客户端均带失效标签：网站失效 53 / js失效 36 / 发现失效 18 / 搜索失效 14 / 发现目录失效 3 / 搜索目录失效 2 / 搜索正文失效 2 / 发现正文失效 1；写回 `unknown / REVIEW` 并追加 `未通过:<原因>`，成功 272 不变；`needs_client_test` 218 → 89、`unknown` 486 → 615 |
| 「网站失效」清理 | 45 条两轮探测，5 条真失效删除（#84 / #239 / #369 / #207 / #160），40 条重标；总数 682 → 681（2026-12-29 删除两条重复 wap 飞卢源并新增 www 源）→ 680（2027-01-01 删除重复起点源 #794）→ 2338（同日导入上述 1658 条）→ 1768（2027-01-02 新源在线校验后按「未通过:网站失效」删除 570 条） |

## 已有书源（顺带一提）

仓库附带整理好的可导入书源库，直接走 KUreader「书源管理 → 网络导入」即可，例如：
`https://raw.githubusercontent.com/qishangjh/ku-sources/main/sources/books.json`

| 文件 | 条数 | 说明 |
|---|---:|---|
| `sources/books.json` | 246 | 常规小说（推荐首次导入） |
| `sources/manga.json` | 67 | 漫画源 |
| `sources/all.json` | 394 | 总集（含成人向与工具） |
| `sources/verified.json` / `not-passed.json` | 223 / 575 | 全量 **656** 条规范化去重源池的「已校验通过 / 未通过复核」拆分（权威报告 `reports/670-validation-report.json`：`ENABLE 223 / REVIEW 269 / QUARANTINE 164`，`INTERNAL_ERROR 0`），逐条诊断见 `reports/verified-split/summary.md`；主导入三文件仍为旧可行版口径 394/246/67，详见 `docs/MASTER-TASK-BOOK.md` §2.2 |

库维护脚本：`scripts/split_verified.py`（重新拆分）、`scripts/build_kuyue_sources.py`（酷阅口径候选与字段级 diff，默认 dry-run）。完整进度、口径与待办见 [`docs/PROJECT-STATUS.md`](docs/PROJECT-STATUS.md)。

## 免责声明

1. 仅收录公开网络流传的第三方书源规则与排查记录，不 hosting、不分发、不代言任何作品内容，也不保证第三方站点的合法性或版权状态。
2. 不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；请勿在调试时填入 Cookie/登录信息并提交到公开仓库。**已知待处置**：`sources/excluded-389.json` 第 66 条「云图有声」的 `authorization` 头残留 1 处已过期的第三方会话凭据形态字符串（该源已剔除、不进入请求路径，已按 P0 上报并获「仅提交扫描门禁」决策，待用户书面授权脱敏）；由 `scripts/scan_credentials.py` 持续监测。
3. 成人向站点规则仅作技术存档，不面向未成年人，请勿在受限环境或面向公众的场景分发。
4. 按「现状」提供，不提供在线可用性承诺或技术支持保证；站点随时可能改版、失效或变更访问策略。
