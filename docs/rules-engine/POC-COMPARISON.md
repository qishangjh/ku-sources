# 双路线 POC 对照报告（Node 深度升级 vs Jsoup + Rhino JVM）

- 分支：`rules-engine-poc`（基线 `main@2379e14`）
- 性质：技术可行性验证；未修改生产默认执行路径、未合并其他分支、未将 JVM 接入主流程
- 可重复命令与产物：
  - `bash poc/rules-engine/build-jvm.sh` → `poc/rules-engine/jvm/target/rules-engine-poc.jar`（约 2.49 MB，`gitignore` 忽略）
  - `KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js` → **12/12 passed**，`results/test-results.json`
  - `node poc/rules-engine/run-corpus.js` → `results/corpus-results.json`
  - `node poc/rules-engine/bench.js` → `results/benchmark-results.json`
  - `npm test` → 根项目回归通过（POC 未改生产代码；结果见交付 PR 描述）

环境：Node `v22.22.3`、OpenJDK `20`（Zulu 20.28+85-CA）、Rhino `1.9.3`、Jsoup `1.18.3`、Gson `2.11.0`；Linux x64，容器 CPU 报告 AMD EPYC 9K65 5 vCPU、8 GiB 内存。性能为容器单次实测，绝对值随机器/负载变化，重点看量级与相对关系。

## 1. 七个维度的对照

| 维度 | Node.js + Cheerio + Sandbox（现状） | Jsoup + Rhino JVM POC（B 路线） | 实测证据 / 未验证项 |
|---|---|---|---|
| **语法兼容（Legado/酷阅规则）** | 声明式 16 条对照中 15 条一致、1 条验证 Node `!n` 缺陷；JSONPath 9/9；14 个 JS 用例中 Node 13 个返回 `ok`（其中 `function_decl_return` 结果为空）、`jsLib` 未加载（1 个失败）；真实语料 1041 片段 Node 编译通过 988 | 声明式 16 条对照中 15 条一致、1 条 `!n` 正确；JSONPath 9/9；14 个 JS 用例中 11 个通过，**不支持 `class`/`for...of`/`async`**，但 `function_decl_return` 与 `jsLib` 正确；真实语料 Rhino 编译通过 987/1041 | 双方各有关键缺口，**互不为超集**。完整 Legado 语法全集/运行时逐源兼容未验证 |
| **执行正确性** | CSS/JSON/JS 三个样例书源 `checkSource` 均 `verdict=valid, disposition=ENABLE, all_four_pass=true`；JVM 多阶段 CSS/JS 样例与 Node 输出一致（含跨阶段变量 `JS[我的]`）；3 条真实片段双端一致 | 同左；JS 变量经 `java.put/get` 传递成功；`jsLib` 先执行机制正确；`jsoup` 解析/文本对齐需显式配置 | 仅 mock 站点 + 3 真实片段 + 14 JS 用例；真实站点端到端未验证 |
| **安全性** | 统一安全网络层；默认只读脚本走独立低权限进程（nobody、最小 env、权限模型、ulimit、64MB heap、禁 fetch/字符串代码生成等）；但 `checkSource(scriptProbe:true)` 注入 `syncHttp` 后走**同进程 `node:vm` `sandbox_compat`** | Rhino `ClassShutter` 全部拒绝 Java 类；安全标准对象 + 删除危险全局；超时/栈深/请求上限；**JVM 无网络代码**，`java.ajax` 经 NDJSON 回 Node `fetch/httpRequest`；元数据/回环默认拒绝、3MiB 响应截断到 2,097,152 字节、请求上限 2 次只发出 2 次 | 双端安全用例通过；但 JVM 端 Rhino/JVM CVE、模糊测试、进程级隔离、既有 Node `sandbox_compat` 残余风险未验证 |
| **性能（冷启动/执行/内存）** | 隔离进程每次脚本调用约 **156 ms**（median，12 次；min 152 / max 178）；同进程 `runJsCore` 约 0.48 ms（仅兼容路径参考）；`evaluateRule` 0.11 ms；批量编译 140 项 1.19 ms；守护进程常驻 83.9 MB RSS | JVM 冷启动 **60.7 ms**（median，5 次；min 57.5 / max 63.6），ready RSS **42.7 MB**；热 JS 0.93 ms、带 DOM 选择器 2.38 ms；40 次 JS + 25 次选择器后 RSS **78.3→96.8 MB**；声明式经 IPC 0.53 ms | 见 §2 性能表；仅单机容器短时采样，高并发/长稳未验证 |
| **部署** | 现有 Node 22 即可运行，零新增运行时；单进程内/子进程调度简单 | 运行需 **JDK 17+** 与 fat jar（约 2.49 MB）；构建需 Maven，首次需 Maven Central；多一个常驻进程 + stdio IPC；跨平台需验证各 OS 的 Java/进程信号行为 | 本机 jar 构建/启动已实测；Windows/macOS、容器镜像体积与信号/回收细节未验证 |
| **维护成本** | 单运行时、单语言；修复点集中在 4 个明确缺陷与缺失 binding/jsLib；调试链路短；无跨进程协议 | 双运行时/双解析器（Cheerio vs Jsoup 语义对齐：关闭 prettyPrint、wholeText 拼接、根元素处理、textNodes 行拼接）；Rhino ES 子集限制；手写约 30 个 Java 桥接方法且未覆盖 41 个真实语料方法；跨 NDJSON 调试、JVM/Rhino 升级与 CVE 维护 | 实测中发现并修复多处 Jsoup/Cheerio 文本/根元素差异；维护成本为定性归纳，无长期维护实测 |
| **扩展性** | `jsLib` 未加载、`@webjs:` 未执行、41 个 Java API 未实现；但均为可在 Node 内补齐的局部开发，无需换运行时 | 新增 Java 方法仍需逐个手写桥接（且 POC 中 `timeFormat/t2s` 为占位、`source.getBook` 为空、`cache/cookie` 单次 run 内存态）；JS 新语法受 Rhino 进度限制；未来若要完整 Android/Legado Java 生态仍需大量桥接甚至换用真实 JVM 运行时，成本高 | POC 仅证明“JS+桥接+Jsoup 可跑通子集”，**未证明完整酷阅兼容** |

## 2. 性能测试记录（实际数据）

来源：`results/benchmark-results.json`（`node poc/rules-engine/bench.js`，本机容器单次运行）。单位 ms，`stats` 为 min/median/p95/max/mean（JSON 中保留 3 位小数）。

| 项目 | 样本 | min | median | p95 | max | mean | 备注 |
|---|---:|---:|---:|---:|---:|---:|---|
| Node 隔离进程单次脚本（`runJsAsync('result = 1 + 1;')`） | 12 | 151.883 | **156.446** | 178.174 | 178.174 | 158.281 | 每次调用 spawn 独立低权限子进程，开销计入每次调用 |
| Node 同进程 `runJsCore`（仅兼容路径参考） | 100 | 0.381 | 0.475 | 0.766 | 2.845 | 0.528 | 不是默认隔离路径 |
| Node `evaluateRule`（含 Cheerio 解析） | 150 | 0.050 | 0.109 | 0.361 | 4.922 | 0.178 | 同输入单表达式 |
| JVM 冷启动（spawn→ready） | 5 | 57.541 | **60.730** | 63.595 | 63.595 | 60.303 | ready RSS 42,372–42,876 KB（median 42,720 KB） |
| JVM 热执行简单 JS（`runJs` NDJSON） | 40 | 0.698 | 0.928 | 1.357 | 1.426 | 0.982 | 含进程间往返 |
| JVM 热执行带 DOM 选择器 JS | 25 | 1.707 | 2.382 | 4.600 | 45.546 | 4.241 | 单次 max 45.5ms 离群未剔除 |
| JVM `evalOne` 声明式（含 IPC+Jsoup 解析） | 150 | 0.316 | 0.530 | 1.135 | 1.371 | 0.575 | 同等单表达式 |
| 编译 140 个用例·Node vm | 140 | 0.003/item | 0.004/item | 0.020/item | 0.184/item | 总 1.193 ms | Node 140/140 通过 |
| 编译 140 个用例·JVM `parseBatch` | 140 | — | — | — | — | 39.058 ms 总 / 0.279 ms/item | JVM 110/140 通过（class/for-of/async 不支持，各×10） |

内存与其他实测：
- JVM ready RSS：median 42,720 KB（5 次冷启动）；热执行 40 次 JS 后 **78,348 KB**；再执行 25 次 DOM 选择器后 **96,760 KB**（`-Xmx128m`，JIT/堆增长未回收）。
- Node 进程自身 RSS：约 **83,968 KB**（含加载 cheerio 等）；单次隔离调用 harness 的 `/usr/bin/time -v` 峰值 **82,376 KB**（该口径含父进程加载模块，不等同于单独子进程峰值）。
- POC 超时测试（`run-tests.js`）：`while(true){}` 在 Node `timeoutMs=1000` 下实测 **955 ms** 返回 `JS_SANDBOX_TIMEOUT`；JVM `timeoutMs=300` 下 **301 ms** 返回 `JS_SANDBOX_TIMEOUT`。
- 请求限流：`maxRequests=2` 循环 6 次 `java.ajax`，Node 返回 `JS_PROBE_REQUEST_LIMIT`；JVM 返回同错误且桥接实际仅发出 **2** 次请求。
- 响应体上限：3 MiB mock 响应经 Node `fetch` 与 JVM 桥接均只得到 **2,097,152** 字节。

**性能解读**：
1. Node 默认隔离路径慢在“每次脚本调用都新建低权限子进程”（约 156 ms/次），不是 JS 执行本身（同进程约 0.5 ms）；校验 682 条书源若每条含多次脚本会放大为数十秒级开销（未做全量 682 条实测，属外推，标为未验证）。
2. JVM 常驻后脚本/规则执行本身毫秒级，但冷启动约 61 ms、常驻 RSS 42 MB 起步并可增长到 ~97 MB（128 MB 堆上限），且需 JDK 部署。
3. 两种方案都不是“零成本”：Node 需要优化隔离调度（复用常驻沙箱 worker / 批处理 / 不必要 probe 时降级），JVM 需要接受多运行时与资源常驻。

## 3. 测试结果明细（12/12）

`results/test-results.json`（timestamp `2026-12-28T06:03:45.431Z`，Node v22.22.3，Java 20，Rhino 1.9.3，JVM 启动 61 ms）：

| # | 用例 | 结果 | 关键证据 |
|---:|---|---|---|
| 1 | 声明式 Node Cheerio vs JVM Jsoup 16 表达式 | PASS | 16 expressions matched；`!n` 明确验证 JVM 正确/Node 缺陷 |
| 2 | JSONPath Node vs JVM 9 表达式 | PASS | 9 JSONPath matched |
| 3 | 真实书源片段（AO3/笔趣阁/长佩） | PASS | 3 real snippets matched（长佩片段将 `java.get('key')` 适配为全局 `key`，已注明） |
| 4 | JS 语法/binding/jsLib 矩阵（14 用例） | PASS | 9 双端通过；`function_decl_return` Node 空/JVM 6；`js_lib_function` Node `wrap is not defined`/JVM `[公共库]`；Rhino 不支持 `class_syntax/for_of/async_function` |
| 5 | `java.put/java.get` 跨调用变量 | PASS | Node `sharedVars` 与 JVM `vars` 均为 `我的-second` |
| 6 | Node `checkSource` 三个样例源 | PASS | CSS/JSON/JS 均 `valid/ENABLE/all_four_pass=true`；JS 正文 `JS[我的]:...`；记录 `sandbox_compat` 路径事实 |
| 7 | JVM 多阶段 CSS（搜索→详情→目录→正文） | PASS | 经 Node 安全层 `networkViaNode:4`，结果与 Node 解析一致 |
| 8 | JVM 多阶段 JS（变量/脚本取址/正文 JS） | PASS | 与 Node 结果一致：`斗破苍穹·天蚕土豆`、`JS[我的]:正文第一段...` |
| 9 | Rhino 禁用 Java 类访问 | PASS | `Packages/Runtime/Context/new java.net.URL/java.log.getClass()` 均被阻断或 undefined；桥接函数构造器逃逸断言必须精确返回 `BLOCKED`。这只验证 Rhino 脚本层 Java 类访问限制，不等同 JVM 进程级/OS 沙箱隔离 |
| 10 | JVM `java.ajax` 复用 Node urlGuard | PASS | 元数据 `169.254.169.254` 被拒；脚本传 `allowPrivate:true` 仍不能绕过；3 MiB→2 MiB |
| 11 | 超时与请求次数上限 | PASS | Node 955 ms / JVM 301 ms；桥接请求数 2 |
| 12 | 审计记录：默认只读沙箱 vs `checkSource` compat | PASS | 默认 `isolated:true, degraded:false` |

## 4. 安全对照详述

### Node 路线（现有，未改动）
- 生产统一网络出口：`fetch.js` 的 `httpRequest` + `urlGuard.js`（协议白名单、IPv4/IPv6 私网与云元数据拒绝、DNS 预解析 pinning、逐跳重定向校验、跨源剥离 Authorization/Cookie/Proxy-Authorization、压缩前/后 2 MiB 流式限制、不信任 Content-Length）。
- 默认脚本沙箱：`sandboxProcess.js` 每次以独立 Node 子进程 + nobody(65534) 降权 + 最小 env + 空 cwd + `--experimental-permission` 只读白名单 + `ulimit` + `--max-old-space-size=64` + `--no-experimental-fetch` + `--frozen-intrinsics` + `--disallow-code-generation-from-strings` + `--allow-child-process`；stdin/stdout 有 256 KiB 上限。
- 已知审计点：`checkSource({scriptProbe:true})` 注入 `syncHttp` 后调用 `runJsAsync` 走 `compatResult`（同进程 `node:vm`），事件中明确有 `sandbox_compat`。这是**现有实现的降级路径**，本次按任务边界未改动生产代码，仅在 POC 与文档中如实记录。
- 残余风险（已有安全报告）：无 seccomp/网络 namespace；`--allow-child-process` 为 `scriptHttpWorker` 所需；不声称绝对不可逃逸。

### JVM POC 路线（额外边界）
- Rhino 侧：`PocContextFactory` 设置解释模式、ES6、指令观察器（5s 墙钟截止 + 5000 指令阈值）、最大栈深 800、`ClassShutter` 对所有类名返回 false、关闭 E4X；`initSafeStandardObjects(null,false)` 后删除危险全局；仅注入显式桥接对象。
- 网络边界：JVM 代码中**没有** `HttpURLConnection`/`Socket`/`okhttp`/`HttpClient`；`java.ajax/post` 与 `org.jsoup.Jsoup.connect` 伪绑定统一发 `http_request` 给 Node，由 Node `httpRequest` 执行并回填；JVM 请求中的 `allowPrivate` 不被采信；`maxRequests` 与 deadline 在桥接侧再次限制。
- 实测安全：用例 9/10/11 均通过（见 §3）。
- **未验证**：Rhino 1.9.3 已知 CVE 与解释器逃逸、JVM 进程自身的文件/进程访问面（POC 主类未主动限制 JVM 级 OS 权限，仅通过无相关桥接方法防脚本访问；若正式引入需容器/seccomp/最小权限运行）、协议模糊测试、DoS 资源耗尽。

## 5. 开发成本与工程工作量评估（估算，非实测工时）

> 以下为基于源码阅读与 POC 改动的工程估算，**不是已排期/已测量工时**。

### Node 深度升级需要补齐的点（改动集中、无需新运行时）
1. 修复 `rules.js` `!n` 过滤回调参数顺序（小改动，补回归测试）。
2. 修复 `jsRuntimeCore.js` 语句模式 `captureSrc` 前导 `;` 造成的 `return ;` 问题（小改动，需覆盖函数声明/类方法/return 混合代码）。
3. 在 `check.js`/脚本运行时入口加载并前置执行 `jsLib`（中等改动：需要定义 jsLib 错误归类、作用域隔离、缓存/长度限制，且避免 `jsLib` 全局污染）。
4. 将 `checkSource` 脚本实测从同进程 `compat` 收敛到独立沙箱（中等改动：需解决同步 `java.ajax` 的跨进程 IPC/worker 复用，否则保持 `sandbox_compat` 诊断）。
5. 补齐高频 Java API（`timeFormat`、`t2s`、`getElements`、`getStringList`、`base64DecodeToByteArray`、`ajaxAll`、加密等）与 `@webjs:` 明确报错/支持策略（中等改动，按真实语料缺失 390/1801 次调用优先补齐）。
6. 可选：为隔离脚本调用引入常驻 worker 复用/批处理，把 156 ms/次冷启动降到常驻开销（中等改动，需权衡安全隔离与性能）。

### JVM 迁移/混合需要补齐的点（成本更高）
1. 完整移植 Legado 声明式语法库 + Jsoup/Cheerio 语义兼容（当前 POC 仅 16 条对照子集；复杂选择器/html 容错/实体解码/textNodes 等仍需逐项对齐与回归）。
2. 手写并维护完整 Java binding（当前约 30 个方法，真实语料缺 41 个方法，含加密、浏览器/WebView、刷新、内容处理等；POC 里 `timeFormat/t2s` 是占位，不能算实现）。
3. Rhino 语法限制处理：`class`、`for...of`、`async/await` 在真实现代脚本中可能遇到；要么等待/升级 Rhino，要么预处理转译（额外复杂度与兼容风险）。
4. Node↔JVM 协议演进：批量有效载荷、流式/取消、并发隔离、进程池、崩溃恢复、日志脱敏与可观测性、跨平台信号处理。
5. 安全加固到生产级：JVM 容器隔离、seccomp/最小权限、Rhino 版本跟踪与漏洞响应、协议 fuzz 测试。
6. 部署/运维：JDK 运行时镜像、fat jar 发布与版本管理、资源上限（`-Xmx` 与 RSS 增长）、监控。

## 6. 已知风险与未验证清单

**已知风险**
- POC 使用 `KU_ALLOW_PRIVATE=1` 仅为本地 mock 站点；不要在生产开启回环访问；`JvmClient` 默认 `allowPrivate=false`。
- JVM POC 的 `java` 桥接是手写白名单，任何新增方法都可能扩大攻击面；不得把真实 Java 类对象暴露给 Rhino（ClassShutter 已全部拒绝）。
- 两套引擎对同一 HTML 的文本语义不完全一致（Node `.text()` 多元素无分隔拼接 vs Jsoup 默认空格；POC 已用 `wholeText()` + `prettyPrint(false)` 对齐，但完整 HTML 容错/编码/实体未穷尽验证）。
- Node 隔离脚本每次调用 ~156 ms，如果直接用于 682 条书源全量校验会显著拖慢；本次未改动生产调度，需后续单独设计。
- JVM 常驻 RSS 随执行增长（42.7→96.8 MB，128 MB 堆上限），长稳/高并发下可能触发 GC 或 OOM；未测 24h 稳定性。
- POC 的 `timeFormat`/`t2s` 等占位 API 不能用于真实规则；`source.getBook` 为空对象；cookie/cache 不跨 run 持久化。
- 语料统计的失败数包含抽取噪声（`{{...}}` 模板占位、`##` 替换后缀），不能当作运行时兼容失败率。

**未验证**
- 656 个真实书源在两条路线上的逐源运行通过率与差异归因（仅编译统计 + mock + 3 真实片段）。
- 完整 Legado/酷阅语法、登录态、请求头/来源校验、高级字段（`loginUrl`/`sourceRegex`/`replaceRegex`/`preUpdateJs`/`callBackJs`/`webJs`/`nextTocUrl` 等）、JSON 规则全链路、目录分页/正文后处理。
- JVM 的完整 Java binding、加解密与浏览器 API、多线程/并发请求、超长运行、恶意样本模糊测试。
- 两种路线在不同操作系统/容器/CPU 上的性能与部署差异；JDK 版本（17/21）兼容性只在 20 上实测。
- Node 常驻 worker 方案的实际收益（未实现、未测）。

## 7. 交付物索引

- 审计：`docs/rules-engine/COMPATIBILITY-AUDIT.md`
- 本对照报告：`docs/rules-engine/POC-COMPARISON.md`
- 最终推荐：`docs/rules-engine/FINAL-RECOMMENDATION.md`
- JVM POC 代码与运行说明：`poc/rules-engine/README.md`、`poc/rules-engine/jvm/**`
- 可重复样本与脚本：`poc/rules-engine/fixtures/**`、`run-tests.js`、`run-corpus.js`、`bench.js`、`node/**`
- 结果记录：`poc/rules-engine/results/{test,corpus,benchmark}-results.json`
