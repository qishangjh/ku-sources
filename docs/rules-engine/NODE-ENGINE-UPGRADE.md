# Node.js 规则引擎生产升级（第一轮）

- 任务编号：`TASK-2026-12-28-01`（跟踪 Issue #4）
- 分支：`node-rules-engine-upgrade`（基线 `main@91d035602327fe61d7009865c02896880590f9f0`，已合并 `main@3409802` 跨平台沙箱修复）
- 测试/性能环境：Node `v22.22.3`，Linux x86_64，工作目录对 `nobody(65534)` 可读（否则 `nobody` 无法读取 `--allow-fs-read` 白名单中的源码，隔离进程会启动失败）
- 实测时间：2026-12-28（Asia/Shanghai）
- **上游语义基准**：`HapeLee/legado-with-MD3@0fa3bcb`（2026-12-26）；酷阅（`qishangjh/CalibreMD3`）当前 `main` 快照与上游逐字节一致，校验基准以上游为准。

## 1. 变更摘要与文件清单

| 任务 | 文件 | 变更 |
|---|---|---|
| P0-1 | `tools/mvp/src/rules.js` | 修正两处 Cheerio `.filter(fn)` 回调签名（`(index, element)`），新增 `excludeByIndex` 处理越界；顺带修复 `parseStep` 对 `class.odd.0` / `id.x.-1` 末尾数字索引误判为 CSS 类选择器的问题 |
| P0-2 | `tools/mvp/src/jsRuntimeCore.js` | 移除 `captureSrc` 前导分号，含 `return` 脚本改用函数包裹 + `return ({...})`；顶层 `return` 值直接作为输出；杜绝 `ok:true` 空结果 |
| P0-3 | `tools/mvp/src/jsRuntimeCore.js`、`sandboxProcess.js`、`sandboxWorker.js`、`jsSandbox.js`、`t2sMap.js` | 按上游 `HapeLee/legado-with-MD3@0fa3bcb` `SharedJsScope` 语义加载 `jsLib`；payload 上限 256KB→2MiB、堆 64MB→256MB、输出上限 256KB→512KB；编译产物按内容 SHA-256 缓存（仅 `vm.Script`，不共享上下文） |
| P0-4 | `tools/mvp/src/jsSandbox.js`、`check.js` | 移除同进程 `sandbox_compat` 生产路径；函数型 `syncHttp` 默认 fail-closed（`JS_SANDBOX_COMPAT_FORBIDDEN`），仅 Symbol 开关 `TEST_COMPAT_SYNC_HTTP` 可供测试代码显式启用；`checkSource` 仅传可序列化策略参数，返回 `isolation` 元数据（AsyncLocalStorage 防并发污染） |
| P1-5 | `tools/mvp/src/rules.js`、`jsRuntimeCore.js` | `@webjs:` 保留前缀并由运行时返回 `JS_WEBJS_UNSUPPORTED` 结构化诊断（证据：上游 `AnalyzeRule.getWebJsResult` 依赖 Android `BackstageWebView`） |
| P1-6 | `tools/mvp/src/jsRuntimeCore.js`、`t2sMap.js` | 按上游 `HapeLee/legado-with-MD3@0fa3bcb` 语义实现 `timeFormat`、`t2s`、`getElements`、`getStringList`、`base64DecodeToByteArray`、`ajaxAll` |
| P1-7 | `tools/mvp/src/jsRuntimeCore.js`、`check.js` | 未实现 `java.*` 统一归类 `JAVA_API_UNSUPPORTED` 并写 `java_api_unsupported` 事件（保留 `typeof java.xxx === 'undefined'` 特性探测）；check.js 不再把空结果/失败脚本记成 `passed` |
| P2-9 | `tools/mvp/test/fixtures/corpus/cases.json`、`tools/mvp/test/corpus.test.js` | 19 条真实语料离线回归集，覆盖 6 类场景 + 3 条 Java 集合/StrResponse 真实写法（含本地 mock HTTP） |
| 验收修订 | `jsRuntimeCore.js`、`check.js`、`upgrade.test.js`、`corpus.test.js`、`cases.json` | B1 合并 `main@3409802` 保留双语义 errorKind；B2 Java List/StrResponse 返回包装；B3 `checkSource` 剥离重复 `jsLib`；B4 JSON `jsLib` URL 纳入请求预算；JSON `jsLib` 只 eval 绝对 URL 值；清理重复 `'use strict'` |
| 测试/性能 | `tools/mvp/test/upgrade.test.js`、`tools/mvp/test/bench-isolation.js`、`poc/rules-engine/run-tests.js`、`poc/rules-engine/node/test-utils.js` | 22 项升级专项、19 项语料回归、性能对照脚本、POC 期望更新为已修复口径 |
| 文档 | `docs/rules-engine/COMPATIBILITY-AUDIT.md`、`docs/PROJECT-STATUS.md`、`tools/mvp/README.md`、`README.md` | 同步状态与口径 |

## 2. jsLib 语义依据、长度策略、隔离边界与缓存

### 2.1 语义依据（`HapeLee/legado-with-MD3@0fa3bcb` 上游源码）

- `BookSource.kt:56` 定义 `jsLib: String?`；`BaseSourceExtensions.kt` 通过 `SharedJsScope.getScope(jsLib)` 取得共享作用域；`AnalyzeRule.evalJS` 以 `bindings["java"] = this` 并把 `scope.prototype = sharedScope`，因此公共库内的 `this.java` 指向当前执行的 Java 绑定。
- `SharedJsScope.kt`：空白 `jsLib` 直接返回 `null`；JSON 对象形式的 `jsLib` 按值逐个处理，绝对 URL 值下载后缓存并 eval，非 URL 值忽略；`scope.preventExtensions()` 阻止隐式全局；`scopeMap` 为 `LruCache(16)` + `WeakReference`，键为 `MD5(jsLib)`。
- 本实现遵循上述语义的可离线、受控子集：空白跳过；JS 源码整体在规则脚本之前于**同一 vm 上下文**求值；JSON 对象形式**仅对绝对 URL 值**求值（非 URL 值忽略，建议 1 已对齐上游），URL 仅在 `scriptProbe=true` 时经 `budgetedFetch` 加载，与 `java.ajax` 共享同一 `requestCount` / `maxRequests` / 累计超时预算（B4 修复，不再绕过限额），只读模式报 `JS_LIB_URL_UNSUPPORTED`。`this.java` 在顶层脚本中指向上下文全局 `java` 绑定。

### 2.2 长度与资源策略（实测）

- `sandboxProcess.js` / `sandboxWorker.js` 的 `MAX_PAYLOAD_BYTES` 从 256KB 提高到 **2 MiB**，`MEMORY_MB` 64→**256**，输出上限 256KB→512KB；`ulimit -t/-f/-n/-s`、最小 env、nobody 降权、`--experimental-permission`、`--no-experimental-fetch`、`--frozen-intrinsics`、`--disallow-code-generation-from-strings` 均不变。超过 2MiB 明确返回 `JS_SANDBOX_PAYLOAD_LIMIT`，**不静默截断**。
- 真实语料 `jsLib` 38 条，最大为番茄小说 **1,423,225 字符**（2828 个 `function`）。直接 `runJsAsync({jsLib})` 时该样本被 payload 上限正常接纳，但命中 `UNCONTROLLED_NET_RE`（`Packages.java.net.URL`、`new XMLHttpRequest`、`fetch(url)`），安全拒绝并返回 `JS_SANDBOX_NETWORK_BLOCKED`；同时该样本含 `***` 脱敏占位（如 `var ***(16)`），即便放行也会落 `JS_LIB_SYNTAX_ERROR`。**未伪造通过。**
- 初始实现的 `check.js` 同时传 `jsLib` 与含 `jsLib` 的 `source`，导致最大样本在 `checkSource` 路径 payload 达 2,887,463 字节、触发 `JS_SANDBOX_PAYLOAD_LIMIT`（验收 B3）。修订后 `probeCtx` 从 `source` 副本剥离 `jsLib`，B3 回归以 1.42MB 合法 jsLib 走 `checkSource({scriptProbe:true})` 实测不再命中 payload 上限（断言见 `tools/mvp/test/upgrade.test.js`）。
- 构造的 1.42MB 合法 jsLib（2828 函数）在隔离进程中完整加载并执行成功，返回 `__f2827(1)=2828`；96MB / 128MB / 256MB 堆实测均可完成，**1.42MB 样本不需要 256MB**，保留 256MB 仅作为含大 DOM + 大 jsLib 组合的安全余量。并发最坏内存按 `并发数 × 256MB` 估算（例如 4 并发校验可达 ~1GiB），部署端应据此限制并发或按需下调 `--max-old-space-size`。
- 错误分阶段：`JS_LIB_SYNTAX_ERROR`（编译期）/ `JS_LIB_ERROR`（运行期）/ `JS_LIB_URL_UNSUPPORTED` / `JS_LIB_URL_FETCH_FAILED`，均附 `js_lib_error` 事件与脱敏摘要，不与规则脚本错误混淆。

### 2.3 隔离与缓存边界

- 每次 `runJsCore` 都新建 `vm.createContext`，`jsLib` 与规则脚本在同一上下文执行；任务结束后上下文销毁。实测连续两次调用：第一次加载 `secretLib()`，第二次不带 `jsLib` 时 `typeof secretLib === 'undefined'`，零跨任务泄漏。
- 缓存仅保存不可变 `vm.Script` 编译产物（`JS_LIB_CACHE`，LRU 16，键 `SHA-256(jsLib)`），**不缓存任何上下文、全局变量、`java.put/get`、`cache`/`cookie` 状态**。

## 3. scriptProbe 隔离架构与 fail-closed

```text
Web / MVP CLI / DB CLI / checkSource({scriptProbe:true})
        │  仅传可序列化参数（scriptProbe / allowPrivate / timeoutMs / maxRequests / jsLib / sharedVars）
        ▼
sandboxProcess.js  →  POSIX: /bin/sh (ulimit) → node --experimental-permission ...；win32: 直接启动 node（跳过 ulimit/nobody，保留最小系统环境变量，见 main@3409802）
        │  nobody(65534) · 最小 env(PATH) · 空 cwd · 只读白名单 · 256MB 堆 · 禁 fetch/字符串 codegen
        ▼
sandboxWorker.js   →  makeSyncHttp() 在隔离进程内自行创建
        │  stdin JSON → stdout JSON，输出限长
        ▼
scriptHttpWorker.js → fetch.js + urlGuard.js（协议白名单、私网/元数据拒绝、DNS pinning、逐跳重定向、2MiB 流控）
```

- `jsSandbox.js` 对任何函数型 `ctx.syncHttp` 默认返回 `JS_SANDBOX_COMPAT_FORBIDDEN` + `sandbox_compat_forbidden` 事件，**不执行脚本**；只有测试代码显式传入 `TEST_COMPAT_SYNC_HTTP` Symbol 才走同进程受控 vm，Web/CLI 无法构造该 Symbol。
- `checkSource` 返回的 `isolation` 字段（追加字段，向后兼容）汇总本次所有脚本调用的隔离元数据（AsyncLocalStorage 保证并发请求不串扰），实测 `isolated:true, degraded:false, scriptProbe:true`，`sandbox_events` 中零 `sandbox_compat`。
- 超时、请求上限（默认 8 / 上限 20）、2MiB 响应上限、私网/元数据拒绝、payload 上限在隔离路径实测全部仍生效。

## 4. Java API 兼容矩阵

依据：`HapeLee/legado-with-MD3@0fa3bcb` 的 `JsExtensions.kt`、`AnalyzeRule.kt`、`AppConst.kt`、`SharedJsScope.kt`、`ChineseUtils.kt`、`StrResponse.kt`。酷阅（`qishangjh/CalibreMD3`）当前 `main` 快照与上游逐字节一致；校验基准以上游为准。

| API | 状态 | 语义依据与实现要点 | 测试 |
|---|---|---|---|
| `java.timeFormat(time, format?, utcOffsetHours?)` | 已实现（受控扩展） | `AppConst.dateFormat="yyyy/MM/dd HH:mm"` 本地时区，入参 epoch 毫秒（兼容数字字符串）；上游签名为 `timeFormat(time)` + `timeFormatUTC(time, format, sh)`，本实现把可选 pattern/UTC 偏移合入 `timeFormat` 作为**受控扩展**；**`timeFormatUTC` 尚未实现**（真实语料 2 处调用），非法入参返回 `''` | 正常/字符串/格式串/UTC/非法输入 |
| `java.t2s(text)` | 已实现（有边界） | `ChineseUtils.t2s` 使用 `quick.transfer` 繁→简字典；本实现内置 OpenCC `TSCharacters.txt` + `TSPhrases.txt`（Apache-2.0，见 `t2sMap.js`，57,874 字节 ≈ 56.5KB；再分发声明见 `THIRD-PARTY-NOTICES.md`）最长词匹配 + 逐字映射；**未含上游的台湾用词排除表 `fixT2sDict`**，对词汇级例外不保真 | 繁体/空串/ASCII |
| `java.getElements(ruleStr)` | 已实现（Java List 兼容） | `AnalyzeRule.getElements:419` 返回 `List<Any>`（HTML 分支 Jsoup `Elements`）；复用 `selectElements` + `makeElementList`，返回 `makeJavaList` 包装数组：同时支持 JS `[i]`/`length`/迭代/`map`/`filter` 与 Java `size()`/`get(i)`/`toArray()`/`isEmpty()`；HTML 集合另支持集合级 `text()`/`html()`/`attr()`/`select()`/`eq()`/`first()`；JSON 规则回退 `evalSimpleJsonPath`；脚本规则显式诊断 | 正常/空集合/一流小说/废文网/笔趣阁121 |
| `java.getStringList(rule, mContent?, isUrl?)` | 已实现（Java List 兼容） | `AnalyzeRule.getStringList:194` 返回 `List<String>?`；逐元素取值并换行拆分，`isUrl=true` 绝对化去重；支持 JSONPath 与 `##` 替换；返回 `makeJavaList` 包装数组（`size()`/`get(i)`/`toArray()` + JS 数组方法/迭代），兼容漫蛙、笔趣阁74 等真实写法 | HTML/JSON/绝对 URL/漫蛙/笔趣阁74 |
| `java.base64DecodeToByteArray(str, flags?)` | 已实现 | `EncoderUtils.base64DecodeToByteArray` 返回 `byte[]`；返回无符号字节数组 `0..255`（含 `.length` 与数字索引），兼容 URL_SAFE(8)；空白/null 返回 `null` | 正常/空白/URL_SAFE |
| `java.ajaxAll(urlList, skipRateLimit?)` | 已实现（StrResponse 兼容） | `JsExtensions.ajaxAll` 并发数组请求；本实现为**受控顺序执行**（`skipRateLimit` 参数保留但忽略，不并发、不绕过限流，与上游有差异，详见下文）；逐条经 `ajax` → `syncHttp` → `urlGuard`，受 `maxRequests` 与总超时约束；返回 `makeJavaList` 包装的 `makeStrResponse` 项：`body`/`url`/`code` 同时兼容属性读取与方法调用（`body()`/`url()`/`code()`），并补 `raw()`（含 `code()`/`url()`/`body()`/`headers()`/`isSuccessful()`）、`callTime()`、`headers()`、`isSuccessful()`；单条失败不中断整批，请求/超时上限抛错 | 正常/单条失败/请求上限/笔趣阁74/久久小说1 |
| `@webjs:` | **显式未实现** | `AnalyzeRule.getWebJsResult` 依赖 Android `BackstageWebView`（10s 超时）；Node 沙箱不模拟 WebView，返回 `JS_WEBJS_UNSUPPORTED` + `webjs_unsupported` 事件。真实语料 `sources/*.json` 出现 **0 次** | 结构化诊断 |
| 其他 35 个 `java.*` 方法 | **显式未实现** | 调用抛 `TypeError` 后归类 `JAVA_API_UNSUPPORTED` + `java_api_unsupported` 事件（含 `api` 名称）；`typeof java.xxx` 仍为 `undefined`，不破坏特性探测 | 结构化诊断 + typeof |

返回类型说明（B2）：`makeJavaList` 的方法均为不可枚举属性，`JSON.stringify` 与 `Array.from` 结果与普通数组一致；`makeStrResponse` 的 `body`/`url`/`code` 为带 `toString`/`valueOf` 的可调用函数，因此 `r.body()`、`String(r.body)`、`r.code == 200`、`r.code()` 均可工作，但 `r.body === "字符串"` 严格相等不成立（真实语料均使用方法调用或字符串拼接）。

## 5. 三种口径测试结果（分开报告）

| 口径 | 结果 | 说明 |
|---|---|---|
| **静态编译口径** | Node 988 / 1041（94.9%），Rhino 987 / 1041（94.8%，沿用 `COMPATIBILITY-AUDIT.md` §7） | 编译期语法统计；失败片段多含 `{{...}}` / `##...##` 模板与替换后缀，属抽取噪声；**不等于运行成功率** |
| **fixture 运行口径** | `npm test` **141 / 141 通过**（MVP 94 + DB 32 + Web 15）；POC 对照 **12 / 12 通过** | MVP 94 = 原 53 + 升级专项 22 + 真实语料离线回归 19；语料集 19 条覆盖 6 类 + 3 条 Java 集合/StrResponse 真实写法（本地 mock HTTP），其中 18 条按预期值通过、1 条（`Lofter` `java.androidId()`）按 `JAVA_API_UNSUPPORTED` 结构化诊断通过，**无跳过** |
| **真实源运行口径** | **未验证** | 本轮未对真实第三方站点做批量在线运行；除本地 127.0.0.1 mock 与离线真实规则样本外，不推断真实站点成功率 |

重复运行确认：基线 100 项在干净克隆连续通过；升级后 134 项连续两轮全通过；验收修订后 141 项全通过（冷启动偶发失败风险仍需持续观察）。

## 6. 性能对照（P2-8）

命令：`node tools/mvp/test/bench-isolation.js docs/rules-engine/perf-2026-12-28.json`，输出见同目录 `perf-2026-12-28.json`。环境 Node v22.22.3 / Linux x86_64，工作目录对 nobody 可读；仅本地 127.0.0.1 mock。

| 场景 | 样本 | min | median | p95 | max (ms) |
|---|---:|---:|---:|---:|---:|
| 同进程 `runJsCore` 只读（仅对照） | 20 | 0.51 | 0.67 | 1.91 | 5.05 |
| 同进程 `runJsCore` probe（仅对照） | 20 | 0.31 | 0.42 | 1.59 | 2.58 |
| 隔离进程 只读（生产路径） | 20 | 147.55 | 158.66 | 163.94 | 164.51 |
| 隔离进程 probe（生产路径） | 20 | 144.06 | 152.11 | 164.73 | 184.40 |
| 隔离 probe + 1 次 `java.ajax` | 10 | 191.98 | 193.02 | 196.99 | 199.64 |
| 隔离 probe + 3 次 `java.ajax` | 10 | 258.50 | 265.96 | 269.06 | 270.93 |
| 隔离 probe + 5 次 `java.ajax` | 10 | 332.52 | 336.07 | 343.91 | 344.03 |
| `checkSource` 连续 20 条（同根域） | 20 | 3017.13 | 4008.02 | 4009.80 | 4010.13 |

**结论与决策**：P0-4 取消同进程兼容路径后，单次脚本调用从 ~0.4ms 回到 ~152ms（进程冷启动占主导），与 POC 基线 median 156.4ms 一致；每次 `java.ajax` 额外增加 ~36ms（`scriptHttpWorker` 启动）。`checkSource` 同根域 20 条 median 4008ms 主要来自礼貌层 5 个探测词 × ≥1000ms 间隔，**而非脚本隔离**。本轮**不实施**常驻 worker / 批处理协议：单条 MVP 场景隔离收益大于 152ms 成本，常驻进程需重新设计任务间资源回收与状态隔离面，留作下一阶段输入；不得以性能为由恢复同进程执行。

## 7. 已知风险与未验证项

1. `t2s` 未纳入上游 `HapeLee/legado-with-MD3@0fa3bcb` `fixT2sDict` 台湾用词排除表，词汇级结果与客户端存在偏差（字符级与常见词组一致）。
2. 2MiB payload / 256MB 堆覆盖了当前 1.42MB 最大 `jsLib`（`checkSource` 路径已剥离重复 `jsLib`）；但更大或更复杂的未来样本可能触发 `JS_SANDBOX_PAYLOAD_LIMIT` / `JS_SANDBOX_RESOURCE_LIMIT`；失败语义明确，不静默降级。并发最坏内存为 `并发数 × 256MB`，单实例部署需限制并发校验数。
3. 未实现 API（35 个 `java.*` + `@webjs:`）均按结构化诊断返回，不伪造结果；含这些 API 的真实书源仍需客户端实测。
4. 真实站点逐源运行成功率、复杂 `jsLib` 全链路兼容、常驻 worker 收益、跨平台 nobody 降权行为均**未验证**。
5. 隔离残余风险（无 seccomp / 网络 namespace，`--allow-child-process` 供 `scriptHttpWorker`）沿用 `docs/security/P0-SECURITY-AUDIT.md` 威胁模型，未放宽。

## 8. 回滚方式

```bash
git checkout main
# 或仅回滚本分支最新提交：git revert <commit>
```

本分支仅改动 `tools/mvp/`、测试与文档，未修改 `sources/`、`data/`、`poc/rules-engine/jvm/`、安全网络策略（`urlGuard.js` / `fetch.js`）与 `main`；无 JVM 生产依赖、无二进制生成物入库。
