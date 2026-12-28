# 规则引擎路线最终推荐报告

- 分支：`rules-engine-poc`（基线 `main@2379e14`）
- 输入证据：
  - `docs/rules-engine/COMPATIBILITY-AUDIT.md`
  - `docs/rules-engine/POC-COMPARISON.md`
  - `poc/rules-engine/results/{test,corpus,benchmark}-results.json`
- 原则：只基于本次可重复实测与源码审计；没有实测证据的项明确标“未验证”，不预设 A/B 胜出。

## 结论

**推荐路线：以现有 Node.js + Cheerio + JS Sandbox 深度升级为主（A 路线），暂不正式引入 JVM；保留本次 `poc/rules-engine` 作为隔离的可移除技术资产。短期内不建议做 JVM 迁移，也不建议把 JVM 放进主流程做“混合架构”。**

触发重新评估 JVM 的条件（任一成立且能被真实书源证据量化时，再立项混合架构）：
1. 真实书源中必须依赖完整 Legado/Android Java API（加密类、浏览器/WebView、刷新发现等）且 Node 补齐成本明显高于维护双运行时的比例持续升高；
2. Node 侧修复 4 个已验证缺口（`!n`、`return` 包装、`jsLib`、`scriptProbe` 隔离）后，仍有相当比例的真实书源无法在 Node 运行时通过；
3. 业务明确要求直接复用 Legado 原生 `.jar` 或完整 Rhino Java 对象语义，而不是当前这类受控子集。

在上述触发条件满足前，JVM 引入的额外运行时、资源、部署与维护成本缺乏对应的收益证据。

## 一、必须回答的五个问题

### 1. 当前 Node.js 引擎究竟能支持多少关键规则能力？

**源码审计结论（有清单，详见 COMPATIBILITY-AUDIT §2–§5）：**
- 声明式：支持 `@css:`、常见 CSS 选择器/组合器、`class./id./tag./-class.`、链式 `@`、正负索引、`text.关键词`、`&&`/`||`、常见 `##` 替换、`text/textNodes/html/outerHtml/属性/all`；但 `!n` 排除有 bug，通用 `{{...}}`、复杂替换/分页仅部分支持。
- JSONPath：支持手写子集（根/键/`[*]`/`[i]`/`[i,j]`/`[keys]`/`..key`/`..*`）；不支持过滤表达式、切片、函数、运算。
- JS：支持 `@js:` 前缀/内联、`<js>` 块、表达式/语句两种包装、常用 `java.*` binding（约 30 个方法）；`java.put/get` 可跨阶段传变量（仅 `scriptProbe` 路径）。
- **实测缺口**：
  - `function_decl_return`（函数声明内含 `return`）在 `scriptProbe` 下返回空字符串而非 `6`（根因：`return ;({...})` ASI；非 probe 路径正常）。
  - `jsLib` 完全未加载（38 个真实源含 jsLib；实测 `wrap is not defined`）。
  - `@webjs:` 只识别不执行。
  - `checkSource({scriptProbe:true})` 实际走同进程 `node:vm` `sandbox_compat`，不是独立低权限进程。
  - 41 个真实语料 `java.*` 方法未实现；按 1801 次静态调用计算，现有方法名覆盖 1411 次（78.3%），但这不是运行时成功率（运行时逐源通过率未验证）。
- **真实语料编译统计**：656 个源中 392 个含脚本；1041 个去重片段中 Node `vm` 编译通过 988 个（94.9%），Rhino 通过 987 个（94.8%）；失败大多来自抽取噪声（`{{...}}`/`##` 后缀等非 JS 片段）。**这只是编译期统计，不能当作运行时兼容率；运行时逐源通过率未验证。**

**结论**：Node 已覆盖“声明式主链 + JSONPath 子集 + 常见 JS/Java binding 子集”的关键能力；其不足中有 4 项是**局部实现缺陷/接线缺失**，不是必须更换运行时才能解决的问题；另有 `@webjs:`、高级字段、部分 Java API 属于需按优先级补齐的功能缺口。

### 2. Rhino 是否真正解决了 Node.js 当前无法解决的问题？

**没有形成“Rhino 解决 Node 不能解决的问题”的证据，反而实测显示二者互有短板：**
- Node 的 4 个实测问题里，JVM POC 确实在 `function_decl_return` 和 `jsLib` 机制上正确（因为 POC 直接 `evaluateString` 且显式先执行 jsLib）；但这两项在 Node 侧都是可局部修复的实现点，不需要迁移到 JVM。
- Node 的 `!n` 排除 bug 在 JVM 重写后正确，但根因只是 Cheerio `filter` 回调参数写错，一行级修复即可。
- Rhino 1.9.3 自身不支持 `class`、`for...of`、`async/await`；14 个 JS 用例中 JVM 通过 11 个，Node 通过这些语法（其中 1 个结果语义错误、1 个缺 jsLib）。Rhino 不是 Node 的超集。
- 语料编译统计双端均失败 52 个片段、仅 Node 通过 2 个、仅 Rhino 通过 1 个，差异很小，且以抽取噪声为主；没有证据表明换 Rhino 能显著提高真实书源语法覆盖。
- **未验证**：Rhino 在真实脚本运行时上的整体成功率与 Node 的逐源差异；已测范围仅 mock 站点、3 条真实片段和 14 个 JS 用例。

**结论**：Rhino 不能解决 Node 当前的主要问题；Node 需要的是修 4 个缺陷、补 `jsLib`/API/隔离调度，而不是换 JS 引擎。

### 3. Jsoup + Rhino 能否实现必要的酷阅兼容，而非仅仅运行简单 JS？

**实测能跑通一个受控子集，但不能据此认定“实现必要酷阅兼容”：**
- 已做到：声明式子集 16 条中 15 条与 Node 一致、1 条 `!n` 更正确；JSONPath 9 条一致；3 条真实书源片段输出一致；JVM 多阶段检索/详情/目录/正文（含经 Node 安全层联网）与 Node 结果一致；跨阶段变量、`jsLib` 机制、常见编码/哈希、`org.jsoup.Jsoup.parse` 伪绑定可用。
- 关键限制：
  - POC 的 Java binding 是**手写约 30 个方法**，且 `timeFormat`/`t2s` 只是占位返回入参，`source.getBook` 返回空对象，`cache/cookie` 仅单次 run 内存态；
  - 真实语料使用的 54 个 `java.*` 方法中 POC 远未覆盖（加密类、浏览器/刷新/内容处理等均缺）；Node 缺的 41 个方法 POC 大多也缺；
  - 仅实现声明式对照子集，不是完整 Legado/KUreader 语法库；`jsLib` 之外的高级字段（登录/请求头/`sourceRegex`/`replaceRegex`/`preUpdateJs`/`callBackJs`/`webJs` 等）未实现；Jsoup 与 Cheerio 的文本/根节点/HTML 容错差异需要逐项对齐（POC 已修 `prettyPrint(false)`、`wholeText()`、根元素选择等，但全集未验证）；
  - 这些桥接都在严格 ClassShutter（全部拒绝 Java 类）下通过自定义对象完成，意味着**兼容度由人工桥接的宽度决定**，不是“用了 Rhino 就自动兼容酷阅”。
- 结论：Jsoup + Rhino **能实现 POC 级别的必要子集兼容**（HTML 解析、JSONPath、复杂 JS 子集、网络经 Node、变量传递），但**尚未证明完整酷阅/ Legado 兼容**；若要达到完整兼容，需要大量手写 binding 与语法对齐，工程量高于修 Node 的已发现缺口。

### 4. 两条路线在性能、安全和维护成本上有什么实测差异？

**性能（本机容器单次实测，详见 POC-COMPARISON §2）：**
- Node 默认隔离脚本每次调用 spawn 低权限子进程：median **156.4 ms/次**（12 次，min 151.9 / max 178.2）；同进程 `runJsCore` 仅 **0.48 ms**（非默认路径）。即主要成本是**每次调用的进程冷启动**，不是 JS 执行。
- JVM 冷启动 median **60.7 ms**（5 次，min 57.5 / max 63.6），ready RSS **42.7 MB**；常驻后简单 JS median **0.93 ms**、DOM 选择器 **2.38 ms**、声明式经 IPC **0.53 ms**；执行 40 次 JS + 25 次选择器后 RSS 增至 **78.3 / 96.8 MB**（`-Xmx128m`）。
- 声明式 Node 同进程 `evaluateRule` median **0.11 ms** vs JVM `evalOne`（含 IPC+Jsoup 解析）**0.53 ms**；批量编译 140 项 Node 总 **1.19 ms** vs JVM 总 **39.1 ms**（且 JVM 只过 110/140）。
- 超时控制：Node 1000ms 配置实测 955ms 返回；JVM 300ms 配置实测 301ms 返回。
- 解读：若按“每次脚本都开子进程”的 Node 现状，大量书源校验会比 JVM 慢；但 Node 可以通过常驻 worker/批处理优化（未实现、收益未实测）。JVM 常驻延迟低但内存占用高且有增长趋势。

**安全：**
- Node：默认只读路径隔离完整（nobody、最小 env、只读权限模型、ulimit、64MB 堆、禁 fetch/字符串生成代码）；统一网络层（urlGuard/pinning/重定向/2MiB）。**但 `checkSource(scriptProbe)` 走同进程 `compat` 路径，是已实测确认的隔离降级点**。
- JVM POC：Rhino 类访问全拒绝、仅显式桥接、JVM 无 socket 代码、所有网络回 Node 安全层；实测元数据拒绝、回环策略不被脚本篡改、2MiB 截断、请求上限 2 次均生效。**但 JVM 进程级隔离/CVE/模糊测试未验证**，POC 不是生产安全认证。
- 两者都依赖同一 Node 安全网络层；JVM 增加了一个需要打补丁的运行时和协议面。

**部署与维护：**
- Node：现有运行时，零新增依赖；维护点集中，修复 4 个缺陷 + 补 binding/jsLib；调试链路短。
- JVM：需要 JDK 17+、Maven 构建、fat jar、常驻进程 + NDJSON 协议、跨运行时调试；双解析器语义对齐与 Rhino 版本/漏洞维护；手写桥接易漏 API（POC 已出现占位实现）；跨平台进程管理未验证。**成本显著更高，且没有对应的覆盖收益证据。**

### 5. 是否值得正式引入 JVM？

**当前证据下：不值得正式引入 JVM 作为主流程或正式混合架构。**

理由汇总：
1. Rhino 1.9.3 语法兼容并不优于 Node（且缺 `class/for..of/async`），Node 的实测问题主要是可局部修复的缺陷。
2. Jsoup/Rhino 的“兼容”依赖手写桥接；POC 仅覆盖子集，真实语料 41 个缺失 `java.*` 方法大多仍未覆盖，无法宣称完整酷阅兼容。
3. Node 默认沙箱的隔离降级点（`scriptProbe` compat）是安全架构问题，但在 Node 内部解决（独立 worker/进程 + 复用）比引入 JVM 更直接，且能同时解决 156ms 冷启动问题（需后续实现与实测）。
4. JVM 会引入 JDK 部署、42–97MB 常驻内存、额外协议/安全面、双运行时维护成本；目前没有实测证据表明它能带来对应收益。
5. 语料编译统计双端几乎持平（Node 988 vs Rhino 987 / 1041 片段；失败以噪声为主），进一步说明换 Rhino 不是提升兼容性的有效杠杆。

## 二、建议的下一步（Node 深度升级优先）

按优先级：
1. **修 4 个已验证缺陷并补 POC 回归用例**：`!n` 过滤参数；`captureSrc` 前导 `;` 导致 `return ;`；`jsLib` 加载（作用域/错误/长度限制）；`checkSource` `scriptProbe` 独立沙箱化（或至少保持并明确标注降级，同时设计常驻 worker 复用）。
2. **补齐高频缺失 Java API 与 `@webjs:` 策略**：优先 `timeFormat`、`t2s`、`getElements`、`getStringList`、`base64DecodeToByteArray`、`ajaxAll`、常见对称加解密；对暂不支持的方法给出明确诊断而不是静默失败。
3. **增加性能与隔离调度**：评估常驻沙箱 worker/批处理（在安全边界内复用），把 156ms/次冷启动降到可接受范围；用 682 条书源全量校验做端到端测量（本 POC 未做）。
4. **扩大真实书源运行时对照语料**：在 mock/单测之外，对代表性真实源做静态+运行时回归，持续量化“Node 缺口 vs 引入 JVM 的收益”。
5. **保留 JVM POC 为可移除研究资产**：仅在出现新的明确触发条件（见结论）时，再基于本次协议/安全模型评估混合架构；不得在无真实证据前把 JVM 变成主流程必需。

## 三、本次交付边界与未验证声明

- 未修改 `tools/mvp/**`、`tools/web/**`、`tools/db/**`、根 `package.json` 与生产依赖；未接入生产默认路径；未合并其他分支；未提交 `main`。
- POC 依赖隔离在 `poc/rules-engine`（Maven 工程、jar 不入库）与 `docs/rules-engine`，删除即完全移除。
- 本报告所有性能/测试数字均来自 `poc/rules-engine/results/*.json` 的本次实测；尚未实测的项（真实书源运行时逐源通过率、完整 Legado 语法/高级字段、JVM 长稳/高并发/模糊测试、跨平台部署、Node 常驻 worker 收益等）已在对比报告中明确标为“未验证”。
