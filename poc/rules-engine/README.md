# ku-sources 规则引擎双路线 POC

本目录是 `rules-engine-poc` 分支上的**技术可行性验证**，不是正式迁移、不接入生产执行路径、不改变默认引擎行为。

- A 路线：现有 Node.js + Cheerio + JS Sandbox 深度升级评估
- B 路线：独立的 Jsoup + Rhino JVM POC（可与主程序完全分离删除）

> 结论与证据详见：
> - `docs/rules-engine/COMPATIBILITY-AUDIT.md`（现有引擎源码审计）
> - `docs/rules-engine/POC-COMPARISON.md`（双路线七维对照、测试记录、已知风险）
> - `docs/rules-engine/FINAL-RECOMMENDATION.md`（最终推荐报告）

## 目录

```
poc/rules-engine/
├── build-jvm.sh              # 构建独立 JVM POC fat jar
├── run-tests.js              # 功能/安全/多阶段 12 项对照测试（启动本地 mock 站点）
├── run-corpus.js             # 真实书源语料 JS 片段编译兼容统计（Node vm vs Rhino 1.9.3）
├── bench.js                  # 性能/内存基准
├── node/
│   ├── jvm-client.js         # Node ↔ JVM NDJSON 客户端 + 安全网络桥接
│   ├── mock-site.js          # 127.0.0.1 本地确定性 mock 站点
│   └── test-utils.js         # 复用生产只读模块的调用封装
├── jvm/
│   ├── pom.xml               # Java 17 target；jsoup 1.18.3 / rhino 1.9.3 / gson 2.11.0
│   └── src/main/java/com/kusources/poc/
│       ├── RulesEnginePoc.java   # 可执行主类：NDJSON 协议、Rhino 安全上下文、显式 Java binding
│       └── LegadoSelector.java   # Jsoup/JSONPath 声明式 POC 子集
├── fixtures/
│   ├── sources/              # CSS / JSON / 复杂 JS 三个样例书源
│   ├── js-cases.json         # 14 个 JS 语法/binding/jsLib 用例
│   └── real-snippets.json    # 3 条真实书源代码摘录/适配片段
└── results/
    ├── test-results.json     # 12/12 通过
    ├── corpus-results.json   # 656 源 / 1041 去重片段编译统计
    └── benchmark-results.json# 启动、执行、内存实测
```

## 环境依赖

- Node.js 22（本机实测 `v22.22.3`）；复用仓库根 `node_modules` 的 cheerio，**不新增根项目依赖**
- JDK 17+（本机实测 OpenJDK 20 / Zulu 20.28+85-CA）
- Maven 3.8+（仅构建时需要；首次构建可能需要访问 Maven Central 下载依赖）
- `python3` 仅用于开发期辅助统计，运行/测试不依赖 Python

JVM fat jar 构建产物被根 `.gitignore` 的 `*.jar` 与 `jvm/.gitignore` 的 `target/` 忽略，**不提交二进制**。

## 构建与运行

```bash
# 1) 构建 JVM POC（约 2.49 MB fat jar）
bash poc/rules-engine/build-jvm.sh
# 等价于：cd poc/rules-engine/jvm && mvn -q -DskipTests package

# 2) 功能/安全/多阶段对照测试（12 项，使用 127.0.0.1 本地 mock）
KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js

# 3) 真实书源语料编译兼容统计（不执行脚本，仅编译期）
node poc/rules-engine/run-corpus.js

# 4) 性能/内存基准
node poc/rules-engine/bench.js

# 5) 验证未改动生产默认路径与回归测试
npm test
```

说明：
- `KU_ALLOW_PRIVATE=1` 仅用于本地 mock 站点（127.0.0.1）回归测试；云元数据地址（169.254.169.254）即使在 `allowPrivate=true` 下仍被 `urlGuard` 拒绝，测试中有断言。
- 测试不需要真实外网，不会写入任何真实站点凭据；mock 站点只监听回环随机端口。
- `run-tests.js` 退出码非 0 表示有失败用例，结果同时写 `results/test-results.json`。

## Node ↔ JVM 协议（NDJSON over stdio）

Node 向 JVM stdin 每行一个 JSON 请求：

```json
{"id":"r1","op":"run","code":"result = java.ajax(baseUrl);","baseUrl":"http://127.0.0.1:PORT/toc/1","html":"","key":"","page":1,"vars":{},"timeoutMs":3000,"maxRequests":8}
```

支持 `op`：`ping` / `parse` / `parseBatch` / `eval` / `run`。JVM 启动后先输出：

```json
{"type":"ready","version":"poc-0.1.0","java":"20"}
```

JVM 执行脚本时若调用 `java.ajax` / `java.post` / `org.jsoup.Jsoup.connect`（伪绑定），向 stdout 输出：

```json
{"type":"http_request","id":"http-1","request":{"url":"...","method":"GET","body":null,"headers":{},"timeoutMs":6000}}
```

JVM 会阻塞读取 stdin 直到 Node 通过**现有生产安全网络层** `tools/mvp/src/fetch.js` 的 `httpRequest` 完成请求并回传：

```json
{"type":"http_response","id":"http-1","response":{"ok":true,"status":200,"body":"...","finalUrl":"...","error":""}}
```

JVM 自身没有任何 socket/HTTP 客户端代码：只用 `java.net.URI` / `URLDecoder` 做 URL 解析与解码。网络策略（协议白名单、私网/元数据拒绝、DNS 预解析 pinning、逐跳重定向校验、跨源剥离凭据、2 MiB 流式响应上限）全部由 Node 侧执行；JVM 请求中的 `allowPrivate` 等选项不被信任，`JvmClient` 只使用自身 `allowPrivate`（测试时由测试客户端显式开启回环，生产默认为 `false`）。

## JVM 安全约束（POC 范围）

- Rhino `ContextFactory`：解释模式 `optimizationLevel=-1`、ES6、`ClassShutter` **全部拒绝** Java 类访问、指令观察器阈值 5000、最大解释栈深 800、关闭 E4X。
- `Context.initSafeStandardObjects(null, false)`，删除 `Packages/java/javax/org/com/...`、`JavaAdapter/JavaImporter/importPackage/importClass/loadClass/...` 等全局对象。
- 仅注入显式桥接对象：`java`、`source`、`cookie`、`cache`、`org.jsoup.Jsoup`（仅 `parse`/`connect` 的最小伪绑定）、`result`/`baseUrl`/`key`/`page`/`json`/`Json`/`vars`。
- 超时由指令观察器/截止时间强制；请求次数上限默认 8、最大 20；输出/输入均有限长。

**未覆盖的安全项（不要当作生产安全认证）**：Rhino/JVM 自身 CVE、侧信道与资源耗尽压测、跨进程协议模糊测试、JVM 进程级隔离（POC 仅靠脚本层 ClassShutter + 无网络代码 + Node 端网络策略）。详细残余风险见 `docs/rules-engine/POC-COMPARISON.md`。

## JVM POC 能力边界

- 声明式规则仅实现与现有 Node 引擎**可对照的子集**（`@css:`、`class./id./tag./-class.`、索引/`!n`、`text.关键词`、`&&`/`||`、`##` 替换、`textNodes/text/html/outerHtml/attr/...`、JSONPath 子集）。完整 Legado 语法库未实现。
- Rhino 1.9.3 不支持 `class`、`for...of`、`async/await`；其余现代语法子集实测见 `docs/rules-engine/POC-COMPARISON.md`。
- Java binding 为手写桥接（约 30 个方法），不是完整 Legado/Android Java API；`java.timeFormat` / `java.t2s` 在 POC 中仅为占位返回，不是真实实现；`source.getBook` 返回空对象；`cache`/`cookie` 为单次 run 内存态。
- 不实现登录态、`bookSourceHeader`、`jsLib` 之外的高级字段执行；`jsLib` 在 JVM POC 中仅验证“先执行再执行规则脚本”的机制。

## 可移除性

- 生产代码（`tools/mvp/**`、`tools/web/**`、`tools/db/**`）、根 `package.json`、生产依赖均**未被修改**；POC 仅只读 `require` 生产模块做对照调用。
- 删除 `poc/rules-engine/` 与 `docs/rules-engine/` 即可完全移除 JVM POC；不影响任何默认执行路径或部署。
- 不引入必须依赖 JVM 的主流程。
