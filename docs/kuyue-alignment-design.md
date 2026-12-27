# 酷阅校验口径对齐 · 增量架构设计（kuyue-alignment）

> 角色：高见远（Gao，架构师）　团队：`software-booksource`　主理人：齐活林（Qi）
> 输入：酷阅（CalibreMD3 / KUreader）校验源码快照 + `/workspace/docs/validation-design.md` 基线 + `/workspace/studio` 现有实现与 `/workspace/processed/` 真实结果
> 性质：**增量设计**，不推倒重来；不写实现代码、不访问 GitHub、不发起在线探测

---

## 0. 文档定位、输入与边界

### 0.1 目标与结论速览

上一轮追问「可以用的是指什么？搜索、发现、目录、正文？」——本设计给出可回答该问题的**可审计分项口径**：

1. 对齐酷阅客户端真实校验链路：搜索 / 发现双分支 → 首条书 → 详情 → 目录（卷标题过滤 + 前 2 章）→ 正文，以及酷阅的失败分组命名与判定口径。
2. 在不改变我们既有 8 verdict / 3 disposition / 11 行判定矩阵 / 「超时 ≠ 失效、软失败绝不自动禁用」铁律的前提下，以**诊断标签共存**的方式承载酷阅分组：
   - `verdict` / `disposition` / `error_kind`：我们工具的启停建议，**权威**；
   - `stage_matrix`（五列分项结果）+ `kuyue_groups`（酷阅同款分组字符串）：**诊断标签**，不参与 `decide_disposition()`，不写回 `bookSourceGroup` / `bookSourceComment`。
3. 给出「四端全通 / 部分通过 / 不可用」清单，使 154 + 26 条既有 `valid`（仅代表「契约合规 + 搜索页命中」）能被细分为「真正四端全通」与「仅入口通过」。

### 0.2 酷阅源码核对事实清单（逐项核对）

| # | 事实 | 源码位置 |
|---:|---|---|
| F1 | 双分支入口：`WebBook.searchBookAwait(source, word, shouldBreak = { it > 0 })`、`WebBook.exploreBookAwait(source, url, shouldBreak = { it > 0 })`；拿到首条即停 | `BookSourceCheckRepository.kt:255-295` |
| F2 | `quickMode=true` 时 `supervisorScope` 并发两分支，**任一失败即整体失败**；默认 `false` 顺序执行（先搜索后发现） | `BookSourceCheckRepository.kt:195-217`；`CheckSourceSettingsRepository.kt:55` |
| F3 | `checkBook` 顺序：`checkInfo` → `if (book.tocUrl.isBlank()) WebBook.getBookInfoAwait(...)` → `checkCategory`（`bookSourceType == BookSourceType.file` 时跳过）→ `getChapterListAwait(...).filter { !(it.isVolume && it.url.startsWith(it.title)) }.take(2)` → `nextUrl = toc.getOrNull(1)?.url ?: toc.first().url` → `checkContent` 调 `getContentAwait(source, book, toc.first(), nextUrl, false)` | `BookSourceCheckRepository.kt:297-325` |
| F4 | `checkDomain` 默认 `false`；Socket 连接超时 `1600ms`、总超时 `2000ms`；`resolveProbePort(scheme, port)` 显式端口优先，否则 https→443 / http→80；`isDomainReachable` 取消时 `ensureActive()` 保证不判「域名失效」 | `BookSourceCheckRepository.kt:194,222-253,354-362`；`CheckSourceSettingsRepository.kt:56`；`BookSourceCheckRuleTest.kt:123-131` |
| F5 | 全局 `withTimeout(settings.timeoutMillis)` 包裹单源校验；失败后 `checkFailureGroup`：`TimeoutCancellationException`→「校验超时」，`ScriptException`/`WrappedException`→「js失效」，其他非 `NoStackTraceException`→「网站失效」，`NoStackTraceException` 返回 `null`（沿用自带分组） | `BookSourceCheckRepository.kt:123-135,368-373`；`BookSourceCheckRuleTest.kt:59-78` |
| F6 | `bookFailureGroup(type, error)`：`ContentEmptyException`→「{搜索\|发现}正文失效」，`TocEmptyException`→「{搜索\|发现}目录失效」，否则 `null` 向上抛；成功时移除对应分组 | `BookSourceCheckRepository.kt:317-324,378-382`；`BookSourceCheckRuleTest.kt:80-88` |
| F7 | 分组常量：`校验超时` / `js失效` / `网站失效` / `域名失效` / `搜索失效` / `发现失效` / `搜索链接规则为空` / `发现规则为空`；`{搜索\|发现}目录失效` / `{搜索\|发现}正文失效` 由 F6 动态拼出 | `BookSourceCheckRepository.kt:343-352` |
| F8 | `BookSource.getInvalidGroupNames()` 只认 `"失效" in it \|\| it == "校验超时"`；因此「搜索链接规则为空」「发现规则为空」「待验证」**不算失效**；校验开始先 `removeInvalidGroups()`，成功则移除已产生的失效分组 | `BookSource.kt:240-244`；`BookSourceCheckRepository.kt:192-203`；`BookSourceCheckRuleTest.kt:104-121` |
| F9 | `respondTime`：成功 = 实际耗时；失败 = `timeoutMillis + 实际耗时`；`writeSourceComment` 默认 `true`，失败写 `// Error: ...`，成功清除旧注释 | `BookSourceCheckRepository.kt:128-135,193`；`CheckSourceSettingsRepository.kt:51-54`；`BookSource.kt:214-226` |
| F10 | 设置默认：`checkSearch/checkDiscovery/checkInfo/checkCategory/checkContent=true`、`quickMode/checkDomain=false`、`writeSourceComment=true`；`writeSourceComment` 在 UI 上控制目录/正文勾选联动（`checkCategory.enabled = checkInfo`、`checkContent.enabled = checkCategory`） | `CheckSourceSettingsRepository.kt:42-62`；`CheckSourceBottomSheet.kt:124-144` |
| F11 | 设置归一化：`timeoutMillis/threadCount` 有 `MIN_* / MAX_*` 边界（UI 滑块用 `MIN_TIMEOUT_SECONDS..MAX_TIMEOUT_SECONDS`、`MIN_THREAD_COUNT..MAX_THREAD_COUNT`），`normalized()` 保证至少一个搜索/发现分支开启；测试证明 `timeoutMillis=600000`、`threadCount=1000` 越界被钳位 | `CheckSourceSettingsRepository.kt:21-39`；`CheckSourceBottomSheet.kt:23-27,70-83`；`BookSourceCheckRuleTest.kt:27-57` |

### 0.3 保持不变的基线与非目标

- **复用清单（只读兼容，增量扩展）**：`scripts/validate_sources.py`、`scripts/validation/{models,templates,probe,cache,report}.py`、`server/app.py`、`src/lib/{engine,agent,api}.ts`、`src/pages/{Report,Edit}.tsx`、`src/components/AgentHelpPanel.tsx`、`src/types.ts`、`src/state/store.tsx`。
- **不变量**：8 verdict、3 disposition、11 行判定矩阵、S0–S5 分层、`identity_key`/`source_id`/`rules_hash` 主键与缓存键、脱敏 fail-closed、BUG-A/BUG-B 不回归、软失败绝不自动禁用、不执行任意 JS、不覆盖 `sources/`。
- **非目标**：不实现酷阅 JS 引擎（Rhino / WebView）、不写回 `bookSourceGroup` 与 `bookSourceComment`、不实现 `writeSourceComment` 的真实写回（仅记录酷阅会写什么作为诊断）、不访问在线站点。

---

# Part A：系统设计

## 1. 实现方案

### 1.1 核心难点与决策

| 难点 | 决策 |
|---|---|
| 酷阅「校验超时属于失效分组」vs 我们「超时 ≠ 失效」 | **双轨共存**：`kuyue_groups` 忠实复刻酷阅分组字符串并单独统计；`verdict`/`disposition` 保持软失败语义。新增 `kuyue_invalid_group_names` 只回答「酷阅客户端会怎么说」，绝不作为 `decide_disposition()` 输入 |
| 酷阅的搜索/发现是「首条早停 + 整链验证」，我们 S4 只验搜索页命中 | 在 S3–S5 之上新增**并行的酷阅链路模拟器** `validation/kuyue.py`，声明式部分复用 `probe.py` 的 HTTP/规则匹配能力，仅对通过 S0/S2 门禁的源执行；S0–S5 结果和 `stage_results` 原样保留 |
| 酷阅每条分支都会给分组加「搜索/发现」前缀 | `stage_matrix` 记录五列无前缀状态 + `entry_branch` 指明实际走哪条分支；`kuyue_groups` 生成时按 `entry_branch` 加前缀，两条都通则两组前缀皆可能产出（顺序模式：先搜索后发现） |
| 声明式解析无法表达 `@js:`/`<js>`/`@webjs>`/`jsLib`/`loginUrl` | 对应列直接标 `needs_client_test`，**不请求、不执行**；酷阅中 `ScriptException`/`WrappedException`→「js失效」属于客户端运行时观测，我们的静态不可判定部分明确标注 `JS_UNOBSERVABLE`，不伪判「js失效」也不伪判可用 |
| 礼貌访问与酷阅线程模型的冲突 | 酷阅 `threadCount` 只作为配置快照；实际执行仍强制 **单根域并发 1 + 间隔 ≥1000ms（取 `max(1000, concurrentRate)`）**，全局 `workers` 上限 16；不为了对齐酷阅而放大对源站压力 |
| 缓存误复用（BUG-B 类风险） | `cache.policy_fingerprint` 纳入 `--mode`/`--four-stage`/`kuyue_settings` 指纹；旧 `probe` 缓存绝不复用为 `kuyue` 五列结论 |

### 1.2 分层增量架构

```
S0 契约 ─► S1 Gson ─► S2 规则静态分析 ─► S3/S4/S5 既有在线层（完全不变）
                         │
                         └─► [新增] KuyueChainSimulator（仅声明式）
                                 ├─ KuyueSettings.normalized()
                                 ├─ DomainProbe（可选，默认关）
                                 ├─ Search / Discovery 双分支（首条早停）
                                 └─ checkBook: Info → Toc → Content
                                        │
                                        ▼
                             StageMatrix + KuyueGroups + KuyueRespondTime
                                        │（仅附加，绝不回写 verdict/disposition）
                                        ▼
                             ValidationRecord（向后兼容扩展）
                                        │
                                        ▼
                        ReportWriter：三态清单（不变）+ lists.kuyue 清单 + 酷阅分组统计
```

### 1.3 口径对齐映射表（核心）

#### 1.3.1 校验环节映射

| 酷阅环节 | 酷阅源码行为 | 我们对应层/列 | 声明式可判定性 | 说明 |
|---|---|---|---|---|
| 设置归一化 | `CheckSourceSettings.normalized()`；搜索/发现至少一个开启 | `ProbePolicy` + 新增 `KuyueSettings.normalized()` | 完全 | 超时/线程边界见 §8 待明确项 |
| `removeInvalidGroups()` | 校验前清旧失效分组 | `prior_tags`（只读排序/解释） | 完全 | 我们**不改** `bookSourceGroup` |
| `checkDomainReachable` | 可选（默认关）；Socket TCP / 2000ms 总 / 1600ms 连接 / `resolveProbePort` | `DomainProbe`（可选，默认关）+ `search` 前置诊断 | 完全 | 根域 HTTP 探测 ≠ TCP 端口探测；两者独立记录 |
| `searchBookAwait(shouldBreak={it>0})` | 搜索页 → 首条书 | `S3`+`S4` + `stage_matrix.search` | CSS/JSONPath 完全；JS 不可判定 | 需要解析出 `bookUrl`/`tocUrl` 才能进 `checkBook` |
| `exploreBookAwait(shouldBreak={it>0})` | 发现页 → 首条书 | 新增 `ExploreBranch` + `stage_matrix.discovery` | CSS/JSONPath 完全；JS 不可判定 | `exploreUrl`/`ruleExplore` 均空 → `not_applicable` |
| `getBookInfoAwait` | 仅 `book.tocUrl.isBlank()` 时请求详情页 | `stage_matrix.info` | 完全（解析 `ruleBookInfo.tocUrl`/`name`） | 搜索已带 `tocUrl` 时标 `passed`（pass-through，无额外请求） |
| `getChapterListAwait` | 目录页 → 过滤卷标题 → `take(2)`；`bookSourceType==file` 跳过 | `stage_matrix.toc`（对齐 S5 一段） | 完全（CSS/JSONPath） | 首 2 章不足 2 章时 `nextUrl = toc[0].url` |
| `getContentAwait(..., nextUrl, false)` | 首章正文/图片 + 下一章 URL（非预取） | `stage_matrix.content`（对齐 S5 末段） | 完全；漫画型取图片列表 | 不执行 `@js:` 与图片解密脚本 |
| `updateCheckResult`（分组/注释/respondTime） | 写回 `bookSourceGroup`、`bookSourceComment`、`respondTime` | `kuyue_groups` / `kuyue_respond_time_ms` **仅报告字段** | 完全 | `writeSourceComment=false` 恒定；不碰 `sources/` |

#### 1.3.2 失败分组 ↔ verdict / disposition / error_kind 映射

> 表中「酷阅失效判定」按 `BookSource.getInvalidGroupNames()`（含「失效」或 ==「校验超时」）计算；**仅为客户端行为说明，不参与我方 disposition**。

| 酷阅触发条件 | 酷阅分组 | 酷阅失效判定 | 我方 `verdict` | 我方 `disposition` | 我方 `error_kind`（含新增诊断 kind） | 对应 `stage_matrix` 列 |
|---|---|:--:|---|---|---|---|
| `TimeoutCancellationException` / 全局 `withTimeout` 耗尽 | `校验超时` | **是** | `timeout`（软） | `REVIEW` | `CONN_TIMEOUT` / `READ_TIMEOUT` / `KUYUE_TIMEOUT` | 断点所在列 `failed` |
| `ScriptException` / `WrappedException`（运行时） | `js失效` | **是** | `needs_client_test`（软） | `REVIEW` | `JS_RUNTIME_REQUIRED`（新增诊断 `JS_UNOBSERVABLE` 标注不可复现部分） | 涉脚本列 `needs_client_test` |
| 其他非 `NoStackTraceException`（未预期异常） | `网站失效` | **是** | `unreachable`（软）或 `unknown`（软） | `REVIEW` | `CONN_ERROR` / `HTTP_5XX` / `INTERNAL_ERROR` | 断点所在列 `failed` |
| `NoStackTraceException` 自带分组 | 沿用自带分组 | 视分组 | 保持不变 | 保持不变 | 保持不变 | 断点所在列 `failed` |
| `checkDomain` 开且 Socket 不可达（非取消） | `域名失效` | **是** | `unreachable`（软） | `REVIEW` | `DOMAIN_UNREACHABLE` | `search`/`discovery` `failed`（入口前置） |
| `checkDomain` 开但被取消 | 不写分组 | 否 | `unknown`（软） | `REVIEW` | `null` | 列 `skipped` |
| `checkSearch=true` 且 `searchUrl` 空 | `搜索链接规则为空` | **否** | 保持既有 S0/S2 判定（`invalid` 或 `needs_client_test`） | 按 verdict | `SEARCH_URL_EMPTY`（诊断附加，不改主 error_kind） | `search: failed` |
| `checkDiscovery=true` 且 `exploreUrl` 空 | 直接 return，无分组 | 否 | 不影响 | 按 verdict | `null` | `discovery: not_applicable` |
| `exploreUrl` 非空但 `exploreKinds()` 无可用 URL | `发现规则为空` | **否** | 保持既有判定（软优先） | `REVIEW` | `DISCOVERY_RULE_EMPTY` | `discovery: failed` |
| 搜索页返回 0 条书（CSS/JSON 明确 0 命中） | `搜索失效` | **是** | `rule_mismatch`（硬建议） | `QUARANTINE`（仅建议） | `CSS_TOKEN_MISS` / `JSON_PATH_MISS` / `SEARCH_EMPTY` | `search: failed` |
| 搜索页命中 0 条且涉 `@js:`/`<js>` | 酷阅会抛 `ScriptException`→`js失效`（客户端视角） | **是** | `needs_client_test`（软） | `REVIEW` | `JS_RUNTIME_REQUIRED` | `search: needs_client_test` |
| 发现页返回 0 条书（声明式 0 命中） | `发现失效` | **是** | `rule_mismatch`（硬建议） | `QUARANTINE`（仅建议） | `CSS_TOKEN_MISS` / `JSON_PATH_MISS` / `DISCOVERY_EMPTY` | `discovery: failed` |
| 目录请求 `TocEmptyException` 或声明式 0 章 | `{搜索\|发现}目录失效` | **是** | `rule_mismatch`（硬建议）；软失败时沿用软 verdict | `QUARANTINE`（仅建议）/ `REVIEW` | `TOC_EMPTY` / `CSS_TOKEN_MISS` / `JSON_PATH_MISS` | `toc: failed` |
| 正文请求 `ContentEmptyException` 或图片/文本 0 命中 | `{搜索\|发现}正文失效` | **是** | `rule_mismatch`（硬建议）；软失败时沿用软 verdict | `QUARANTINE`（仅建议）/ `REVIEW` | `CONTENT_EMPTY` / `CSS_TOKEN_MISS` / `JSON_PATH_MISS` | `content: failed` |
| 搜索/发现/详情/目录/正文任一列脚本不可判定 | 客户端可能产出 `js失效`；静态不可预知 | 客户端视角是 | `needs_client_test`（软） | `REVIEW` | `JS_RUNTIME_REQUIRED` | 对应列 `needs_client_test` |
| `checkCategory`/`checkContent` 关闭或 `bookSourceType==file` | 酷阅跳过目录/正文 | 否 | 不影响 | 按 verdict | `null` | `skipped` / `not_applicable` |

#### 1.3.3 语义差异的共存机制（铁律保障）

```python
# 纯函数，诊断用；绝不参与 decide_disposition()
def kuyue_invalid_group_names(kuyue_groups: list[str]) -> list[str]:
    return [g for g in kuyue_groups if ("失效" in g or g == "校验超时")]

# 权威判定保持基线不变：
# decide_disposition(verdict) -> ENABLE | REVIEW | QUARANTINE
# SOFT_VERDICTS = {timeout, unreachable, auth_required, needs_client_test, unknown}
# forbiddenSoftDisable() 不读取 kuyue_groups / kuyue_invalid_group_names
```

- **解释文案必须同时呈现两面**：`human_explanation` 不变；报告 UI 与 Markdown 增加一句「酷阅客户端会将分组 `校验超时`/`js失效` 视为失效，本工具仅作诊断，不会因此自动禁用」。
- **统计隔离**：`summary.verdict_counts` / `disposition_counts` / `error_kind_counts` 不变；新增 `summary.kuyue_group_counts` 与 `summary.stage_status_counts`，明确标注 `diagnostic_only: true`。
- **响应耗时隔离**：酷阅 `respondTime = timeoutMillis + 耗时`（失败）仅记入 `kuyue_respond_time_ms`；我们既有 `latency_ms` 与实际耗时语义不变，源对象 `respondTime` 不改写。

---

## 2. 五列分项结果矩阵与 `all_four_pass` 判定规则

### 2.1 状态枚举与字段结构

每列状态 `StageColumnStatus` ∈ `passed | failed | skipped | needs_client_test | not_applicable`：

| 状态 | 含义 | UI 符号 |
|---|---|:--:|
| `passed` | 声明式规则在该环节解析并命中（或酷阅等价跳过请求但数据已具备） | ✓ |
| `failed` | 声明式规则明确 0 命中 / 规则为空 / 软失败（超时、鉴权、不可达） | ✗ |
| `needs_client_test` | 涉 `@js:` / `<js>` / `@webjs:` / `jsLib` / `loginUrl` / 不可解析占位符，**不执行脚本** | ? |
| `skipped` | 前序门禁未通过、无首条书或设置关闭了该环节（不视为失败） | – |
| `not_applicable` | 按书源结构本就不要求该分支/环节（如无 `exploreUrl`/`ruleExplore`，或 `bookSourceType==file` 跳过目录/正文） | ○ |

```json
"stage_matrix": {
  "search":    {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 412, "evidence_stage": "S4"},
  "discovery": {"status": "not_applicable", "error_kind": null, "kuyue_groups": [], "latency_ms": 0, "evidence_stage": null},
  "info":      {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 318, "evidence_stage": "KUYUE_INFO"},
  "toc":       {"status": "passed", "error_kind": null, "kuyue_groups": [], "latency_ms": 356, "evidence_stage": "KUYUE_TOC"},
  "content":   {"status": "needs_client_test", "error_kind": "JS_RUNTIME_REQUIRED", "kuyue_groups": [], "latency_ms": 0, "evidence_stage": null},
  "entry_branch": "search",
  "all_four_pass": false,
  "all_four_pass_reason": "content needs_client_test（ruleContent.content 为 @js:，工具不执行，需在 KUreader 实测）"
}
```

### 2.2 逐列判定规则

| 列 | 适用条件 | `passed` | `failed` | `needs_client_test` | `not_applicable` / `skipped` |
|---|---|---|---|---|---|
| `search` | `checkSearch=true`（默认） | `searchUrl` 模板可解析 + 请求 2xx + `ruleSearch.bookList` 命中 ≥1 且能解析出首条 `bookUrl`/`tocUrl` | `searchUrl` 空（`搜索链接规则为空`）→ `SEARCH_URL_EMPTY`；2xx 明确 0 命中→`SEARCH_EMPTY`/`CSS_TOKEN_MISS`；软失败→`timeout`/`auth_required`/`unreachable` | `searchUrl` 或 `ruleSearch.{bookList,bookUrl}` 涉脚本/不可解析占位符 | `skipped`：S0/S2 硬失败或 `checkSearch=false`（归一化保证此时 discovery 开） |
| `discovery` | `checkDiscovery=true` 且（`exploreUrl` 或 `ruleExplore` 非空） | `exploreKinds()` 得到 URL + 请求 2xx + `ruleExplore.bookList` 命中 ≥1 且解析出首条书 | `exploreUrl` 非空但无可用发现 URL（`发现规则为空`）→ `DISCOVERY_RULE_EMPTY`；2xx 明确 0 命中→`DISCOVERY_EMPTY`；软失败同上 | `exploreUrl`（JSON/脚本式）或 `ruleExplore.{bookList,bookUrl}` 涉脚本 | **`not_applicable`**：`exploreUrl` 与 `ruleExplore` 均为空；`skipped`：前序门禁未过或 `checkDiscovery=false` |
| `info` | `checkInfo=true` 且已有首条书 | 酷阅条件 `book.tocUrl` 非空 → pass-through `passed`（0 请求）；否则详情页 2xx 且 `ruleBookInfo.tocUrl` 可解析或 `ruleBookInfo.name` 命中 | 详情页软失败或 `ruleBookInfo` 声明式明确 0 命中且无法得到 `tocUrl` | `ruleBookInfo.{init,tocUrl,name}` 涉脚本（酷阅 `init` 常用 `@js:`） | `skipped`：无首条书或 `checkInfo=false`；`not_applicable`：无入口分支 |
| `toc` | `checkInfo=true` 且 `checkCategory=true` 且 `bookSourceType != 3(file)` 且已有 `tocUrl` | `ruleToc.chapterList` 解析出 ≥1 章（过滤卷标题后），保存 `chapters[:2]` 与 `next_url` | 声明式 0 章 → `TOC_EMPTY`（对应酷阅 `TocEmptyException`）；软失败沿用软 verdict | `ruleToc.{chapterList,chapterUrl,isVolume}` 涉脚本 | `not_applicable`：`bookSourceType==3`；`skipped`：无 `tocUrl`/`checkCategory=false`/`checkInfo=false` |
| `content` | `checkCategory=true` 且 `checkContent=true` 且已有首章 URL | `ruleContent.content` 在首章页命中文本或图片 URL 列表（漫画型 `bookSourceType==2` 以图片列表非空为准） | 声明式 0 内容/0 图片 → `CONTENT_EMPTY`（对应酷阅 `ContentEmptyException`）；软失败沿用软 verdict | `ruleContent.{content,replaceRegex}` 涉脚本或需 `jsLib`/`loginUrl` 解密 | `not_applicable`：`bookSourceType==3`；`skipped`：无首章/`checkContent=false`/上游未过 |

> **首条早停与分支串行**：两分支各自独立 `checkBook`；顺序模式（`quickMode=false`，默认）先跑搜索再跑发现，即使搜索分支失败也继续跑发现（酷阅 `checkSearchBranch` 内 `addGroupSafe` 后 `return`，不抛出）。`quickMode=true` 时任一分支失败即停，另一分支标 `skipped`，`kuyue_groups` 只含已执行分支。

### 2.3 `all_four_pass` 判定规则

```python
primary_ok = (search.status == "passed") or (discovery.status == "passed")
chain_ok   = (info.status == "passed") and (toc.status == "passed") and (content.status == "passed")
all_four_pass = bool(primary_ok and chain_ok)
```

- **语义**：「四端全通」= 搜索或发现至少一个主入口通 + 详情 + 目录 + 正文通（共 4 个数据节点）。
- **严格要求**：`all_four_pass=true` 时五列中不得有任何 `needs_client_test` 或 `failed`；`not_applicable` 只允许出现在 `discovery`（无发现配置）或 `bookSourceType==3` 的 `toc`/`content`（但类型 3 的目录/正文本就不要求，此时应定义 `chain_ok` 对 `not_applicable` 列视为「不适用即不阻塞」——**明确口径**：当 `bookSourceType==3` 时，`all_four_pass` 改名为 `all_applicable_pass` 语义，以 `info==passed` 且入口通过为准，并在 `all_four_pass_reason` 注明「文件型书源跳过目录/正文」）。
- **酷阅分组前缀**：`entry_branch` ∈ `search | discovery | both | null`。当仅发现分支通且目录/正文失败时，酷阅分组是「发现目录失效」/「发现正文失效」；仅搜索分支通失败时是「搜索目录失效」/「搜索正文失效」；两分支都跑到 `checkBook` 且都失败时两组前缀均可出现。
- **不参与启停**：`all_four_pass` 是诊断布尔值，既不覆盖 `verdict`，也不影响 `disposition` 与 `forbiddenSoftDisable()`。既有 154 + 26 条 `valid` 中，`all_four_pass=false` 的条目应在清单中标「部分通过：仅入口命中，详情/目录/正文待补全或客户端实测」，而不是改成 `rule_mismatch`。

### 2.4 三态清单与酷阅清单的关系

| 清单 | 依据 | 作用 |
|---|---|---|
| `lists.usable / review / unusable`（不变） | `disposition == ENABLE / REVIEW / QUARANTINE` | 既有启停建议；软失败绝不进 `unusable` |
| `lists.kuyue.four_stage_pass` | `stage_matrix.all_four_pass == true` | 四端全通（强证据） |
| `lists.kuyue.partial_pass` | `verdict == valid` 且 `all_four_pass == false`，或任一主入口 `passed` 但链路有 `failed`/`needs_client_test`/`skipped` | 部分通过（回答「搜索可用但正文不行」） |
| `lists.kuyue.unavailable` | 入口两分支均非 `passed` 且非 `needs_client_test`，或 S0/S1 硬失败 | 按酷阅口径不可用（诊断清单，不等于自动禁用） |

---

## 3. Python 离线引擎如何模拟酷阅链路（声明式部分）

### 3.1 模块划分与复用

新建 `scripts/validation/kuyue.py`（约 400–500 行），**全部复用现有标准库与已有模块**，零新增第三方依赖：

| 依赖模块 | 复用函数 | 扩展点 |
|---|---|---|
| `validation.models` | `ProbePolicy`, `Evidence`, `redact_url`, `digest_text`, `safe_headers`, `parse_concurrent_rate`, `rules_hash` | 新增 `KuyueSettings`, `StageCell`, `StageMatrix`, `KuyueOutcome`, `KUYUE_*_ERROR_KIND`, `STRUCTURAL_KEY_WHITELIST` |
| `validation.templates` | `classify_rule`, `is_script_rule`, `parse_search_url`, `analyze_s2`, `eval_page_expression` | 新增 `parse_rule_url(expr, base, keyword, page, allow_missing_key)`（发现页 URL 不强制 `{{key}}`）、`rule_kind_for(group, key)` |
| `validation.probe` | `http_get`, `RequestBudget`, `RootThrottle`, `css_tokens_count_typed`, `resolve_json_path`, `check_rule_match`, `make_evidence`, `root_of` | 新增 `extract_first_book()`, `extract_chapter_items()`, `extract_content_items()`（纯字符串/JSON 解析，不执行 JS） |

### 3.2 逐环节模拟算法

1. **`KuyueSettings.normalized()`**
   - 字段与默认：`timeout_ms`（默认 10000）、`thread_count`（默认 6）、`check_domain=False`、`quick_mode=False`、`write_source_comment=False`（工具恒 false）、`check_search/check_discovery/check_info/check_category/check_content=True`。
   - 钳位：`timeout_ms ∈ [MIN_TIMEOUT_MILLIS, MAX_TIMEOUT_MILLIS]` 且受 `policy.timeout*1000` 上限约束；`thread_count ∈ [MIN_THREAD_COUNT, MAX_THREAD_COUNT]` 且受 `policy.workers` 约束；`check_search or check_discovery` 为 False 时强制 `check_search=True`。
   - 归一化结果写入 `policy.kuyue_settings` 快照，保证可复现。

2. **域名预检 `check_domain_reachable(source, settings, policy, budget, throttle)`（默认关闭）**
   - 仅当 `check_domain=true` 且 URL 以 `http` 开头时执行；`uri = urlsplit(url.split('#')[0])`，`resolve_probe_port(scheme, port)` 显式端口优先，否则 https→443 / http→80（与 `BookSourceCheckRuleTest.kt:123-131` 一致）。
   - `socket.create_connection((host, port), timeout=min(1.6, policy.timeout))` + 总超时 2.0s（用 monotonic 截止_timestamp 实现，**不使用多线程取消**）；仅非超时的 DNS/连接失败产出 `域名失效`；超时/中断记 `unknown` 并由 `ensureActive` 等价逻辑标 `cancelled` → 不写分组。
   - 若用户取消/预算触顶：不判「域名失效」，对应列 `skipped`。

3. **搜索分支 `run_search_branch()` / 发现分支 `run_discovery_branch()`**
   - 搜索：`parse_rule_url(searchUrl, base, keyword=ruleSearch.checkKeyWord or "abc123", page=1)`；复用 `parse_search_url` 占位符替换（`{{key}}`/`{{page}}`/`{{page-1}}`/安全算术），尾部 `,{method,body,headers}` 选项块，仅白名单头。
   - 发现：`exploreUrl` 支持纯 URL 字符串与 JSON 数组（酷阅 `exploreKinds()` 的 `{title,url}` 列表），逐项取首个非空 URL；无可用 URL → `发现规则为空`。
   - 请求：`http_get(...)` 经 `RootThrottle`（单根域并发 1，间隔 ≥1000ms），响应体 ≤2MB；记录 `Evidence(stage="KUYUE_SEARCH"/"KUYUE_DISCOVERY")`。
   - **首条早停**：对 `ruleSearch.bookList` / `ruleExplore.bookList` 调 `check_rule_match`；命中后用声明式提取器 `extract_first_book(body, content_type, rule_group, base_url)` 从首个匹配元素中取 `bookUrl`（`rule*.bookUrl` CSS token href 或 JSONPath 字段）与 `tocUrl`（若规则提供），命中 ≥1 即不再解析后续条目（对应 `shouldBreak={it>0}`）。
   - 0 命中且非脚本 → `failed` + `kuyue_groups=["搜索失效"]` / `["发现失效"]`；脚本 → `needs_client_test` + `JS_RUNTIME_REQUIRED`，**不写「js失效」**（因为未观测到客户端异常）。

4. **详情 `run_info(book, source, ...)`**
   - 若 `book.tocUrl` 非空 → `passed`（pass-through，零请求，与 F3 一致）。
   - 否则请求 `book.bookUrl`，从响应中用 `ruleBookInfo.tocUrl`（CSS href / JSONPath）解析目录地址；`ruleBookInfo.name` 作辅助命中；若 `ruleBookInfo.init` 为脚本 → 该列 `needs_client_test` 且不发详情页请求（保守，不执行 init）。

5. **目录 `run_toc(book, source, ...)`**
   - `bookSourceType == 3`（file）→ `not_applicable`，酷阅 `checkBook` 提前 return。
   - 请求 `book.tocUrl`；`extract_chapter_items(body, content_type, ruleToc.chapterList, ruleToc.chapterName, ruleToc.chapterUrl)` 解析 `{title, url, is_volume}` 列表。
   - **卷标题过滤（对应 F3）**：`not (is_volume and url.startswith(title))`，其中 `is_volume` 来自 `ruleToc.isVolume` 声明式规则或启发式（标题含「卷/Volume/番外」且 URL 以标题开头）；过滤后 `take(2)`；`next_url = chapters[1].url if len(chapters) >= 2 else chapters[0].url`。0 章 → `failed` + `CONTENT/TOC_EMPTY`（`TOC_EMPTY`）+ `{搜索|发现}目录失效`。

6. **正文 `run_content(book, first_chapter, next_url, source, ...)`**
   - 请求 `first_chapter.url`；`extract_content_items(body, content_type, ruleContent.content)`：
     - `bookSourceType == 2`（漫画）：提取 `img[src]` / `data-src` 或 JSON 图片 URL 列表，非空即 `passed`；
     - 文本型：以 `check_rule_match` + CSS 文本 token 命中为准（只判存在性，不落盘正文）；
   - 0 内容/0 图片 → `failed` + `CONTENT_EMPTY` + `{搜索|发现}正文失效`。
   - `ruleContent.replaceRegex` / `content` 涉 `@js:`、需 `jsLib` 解密 → `needs_client_test`，不请求正文页或请求后仅标不可判定（统一采用**不请求**的保守策略，减少打扰源站）。

7. **脚本与不可判定处理（硬约束）**
   - 任一环节所需表达式命中 `@js:` / `<js>` / `@webjs>` / `jsLib` / `loginUrl` / 不可解析占位符 → 该列 `needs_client_test`，`error_kind=JS_RUNTIME_REQUIRED`，证据 `message_digest` 标注 `JS_UNOBSERVABLE: 酷阅 js失效 属客户端运行时异常，本工具不执行 JS，不可判定`。
   - `classify_rule` 的 `COMPOSITE`（声明式+脚本混合）同样按脚本处理，绝不尝试半执行。

8. **超时钳位、线程/请求数、取消与失败、respondTime**
   - **总超时**：单源链路总预算 `≤ min(settings.timeout_ms, policy.timeout * 1000)`；每步请求前检查剩余预算，不足则该列 `failed`（`KUYUE_TIMEOUT`）并标 `校验超时`；`policy.timeout` 已钳位 ≤30s。
   - **线程/请求数**：酷阅 `thread_count` 仅作为设置快照；执行仍受 `RequestBudget(policy.max_requests)` 与 `RootThrottle` 约束，单根域恒 1 并发、≥1000ms；触顶 → `unknown` + `BUDGET_EXHAUSTED`，不写失效分组。
   - **取消与失败区分**：显式取消（预算触顶/信号中断/外部中止）→ `cancelled`，不写任何失效分组（对应 F4 `ensureActive()`）；真实 HTTP/DNS 失败才写对应分组。
   - **respondTime**：`started = time.monotonic()`；成功 `kuyue_respond_time_ms = elapsed_ms`；失败 `= settings.timeout_ms + elapsed_ms`（与 F9 一致），仅写入报告诊断字段，**不修改源对象 `respondTime`**。

### 3.3 与既有 S0–S5 的集成策略

- 仅当 `s0_passed and s2_passed` 且 `policy.mode in ("probe", "full", "kuyue")` 时运行 `KuyueChainSimulator`；`static` 模式只产出静态推导的 `needs_client_test`/`not_applicable` 提示，不产出 `passed`/`failed`。
- `KuyueChainSimulator` 的 `Evidence` 追加进 `record.evidence`（stage 前缀 `KUYUE_`），但 `stage_results` 保持 S0–S5 不变，避免老前端与老消费者误读阶段集合。
- 命中缓存时：缓存记录若缺 `stage_matrix`（旧口径），不得直接沿用；按 `policy_fingerprint` 自动失效并重测。

---

## 4. 数据结构与接口契约

### 4.1 类图（增量模型，Markdown 内嵌；同步保存于 `kuyue-class-diagram.mermaid`）

```mermaid
classDiagram
    direction LR

    class KuyueStageStatus {
        <<enumeration>>
        passed
        failed
        skipped
        needs_client_test
        not_applicable
    }

    class KuyueSettings {
        +timeout_ms: int
        +thread_count: int
        +check_domain: bool
        +quick_mode: bool
        +write_source_comment: bool
        +check_search: bool
        +check_discovery: bool
        +check_info: bool
        +check_category: bool
        +check_content: bool
        +normalized() KuyueSettings
        +to_dict() dict
    }

    class StageCell {
        +status: KuyueStageStatus
        +error_kind: str
        +kuyue_groups: List~str~
        +latency_ms: int
        +evidence_stage: str
        +reason: str
        +to_dict() dict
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

    class KuyueOutcome {
        +matrix: StageMatrix
        +kuyue_groups: List~str~
        +kuyue_respond_time_ms: int
        +cancelled: bool
        +evidence: List~Evidence~
        +diagnostic_only: bool
    }

    class KuyueChainSimulator {
        +settings: KuyueSettings
        +policy: ProbePolicy
        +budget: RequestBudget
        +throttle: RootThrottle
        +run(source, analysis) KuyueOutcome
        +check_domain_reachable(source) StageCell
        +run_search_branch(source, analysis) StageCell
        +run_discovery_branch(source, analysis) StageCell
        +run_info(book, source) StageCell
        +run_toc(book, source) StageCell
        +run_content(book, chapters, source) StageCell
        +resolve_probe_port(scheme, port) int
        +first_book_from(body, rule_group) dict
        +filter_volume_then_take2(chapters) List~dict~
    }

    class KuyueGroupMapper {
        +check_failure_group(error) str
        +book_failure_group(type, error) str
        +kuyue_invalid_group_names(groups) List~str~
        +collect(matrix, verdict, error_kind) List~str~
    }

    class ValidationRecord {
        +source_id: str
        +identity_key: str
        +verdict: str
        +error_kind: str
        +disposition: str
        +stage_results: List~StageResult~
        +evidence: List~Evidence~
        +stage_matrix: StageMatrix
        +kuyue_groups: List~str~
        +kuyue_invalid_group_names: List~str~
        +kuyue_respond_time_ms: int
        +to_dict() dict
    }

    class ReportWriter {
        +build_report(records, policy) dict
        +write_report(report, path) None
        +kuyue_summary(records) dict
        +kuyue_lists(records) dict
    }

    class ValidationBridge {
        +run_cli(mode, tmp_path, policy) tuple
        +to_response(record) dict
        +policy_snapshot() dict
    }

    StageMatrix *-- StageCell : search/discovery/info/toc/content
    KuyueOutcome *-- StageMatrix : matrix
    KuyueChainSimulator ..> KuyueSettings : normalized
    KuyueChainSimulator ..> KuyueOutcome : produces
    KuyueGroupMapper ..> StageMatrix : reads
    KuyueGroupMapper ..> KuyueOutcome : labels
    ValidationRecord o-- StageMatrix : optional diagnostic
    KuyueChainSimulator ..> RequestBudget : throttled by
    KuyueChainSimulator ..> RootThrottle : per-root serial
    ReportWriter ..> ValidationRecord : serializes
    ValidationBridge ..> ValidationRecord : forwards
```

### 4.2 报告 JSON Schema 增量（向后兼容）

`records[]` 新增**可选**字段（旧消费者忽略即可）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `stage_matrix` | `object\|null` | 五列 `StageCell` + `entry_branch` + `all_four_pass` + `all_four_pass_reason`；`static` 模式为 `null` 或仅含静态提示 |
| `kuyue_groups` | `string[]` | 酷阅同款分组字符串（诊断标签，不写回源） |
| `kuyue_invalid_group_names` | `string[]` | 按 `getInvalidGroupNames()` 口径过滤后的分组（仅「酷阅会怎么判」的对照字段） |
| `kuyue_respond_time_ms` | `integer\|null` | 酷阅 respondTime 计算值；失败为 `timeout_ms + elapsed` |
| `kuyue_diagnostic_only` | `boolean` | 恒 `true`，显式声明上述字段不参与启停 |

`summary` 新增：`kuyue_group_counts: Record<string,int>`、`stage_status_counts: Record<"search"|"discovery"|"info"|"toc"|"content", Record<StageStatus,int>>`、`all_four_pass_count: int`、`kuyue_diagnostic_only: true`。既有 `verdict_counts` / `disposition_counts` / `error_kind_counts` 完全不变。

`lists` 新增嵌套对象 `kuyue: {four_stage_pass: string[], partial_pass: string[], unavailable: string[]}`；既有 `usable` / `review` / `unusable` 完全不变。

`policy` 新增：`four_stage: bool`、`kuyue_settings: KuyueSettings`；`mode` 允许 `"kuyue"`（同时保持 `static|probe|full`）。

`audit` 新增：`kuyue_group_writeback: false`、`kuyue_write_source_comment: false`、`kuyue_groups_affect_disposition: false`。

> **脱敏兼容**：新增结构键加入 `models.STRUCTURAL_KEY_WHITELIST`；`kuyue_group_counts` / `stage_status_counts` 为纯整数计数映射，沿用 `redact_deep` 的数值表原样保留逻辑，确保 BUG-B 不回归；`identity_key` 含 `?` 不重编码，确保 BUG-A 不回归。

### 4.3 CLI / API 契约

**CLI（`scripts/validate_sources.py`）**

```bash
# 方式一：新模式（等价 --four-stage + 酷阅默认设置）
python3 scripts/validate_sources.py --mode kuyue \
  --input /workspace/processed/normalized-all.json \
  --out /workspace/processed/kuyue-alignment/kuyue-report.json \
  --workers 8 --timeout 8 --max-retries 1 --max-requests 2200 --refresh

# 方式二：扩展既有 probe/full，附加五列链路
python3 scripts/validate_sources.py --mode probe --four-stage \
  --input /workspace/sources/manga.json --out <...>
```

| 参数 | 默认 | 语义 |
|---|---|---|
| `--mode kuyue` | — | `probe` + `--four-stage` + `KuyueSettings` 默认快照；`report.mode="kuyue"` |
| `--four-stage` | off | 在 `probe`/`full` 上启用五列矩阵与酷阅分组；`report.mode` 不变，`policy.four_stage=true` |
| `--kuyue-quick-mode` | off | 酷阅 `quickMode` 语义（任一主分支失败即停），默认顺序执行 |
| `--kuyue-check-domain` | off | 酷阅域名 TCP 预检，默认关闭 |
| `--kuyue-timeout-ms` / `--kuyue-threads` | 10000 / 6 | 经 `KuyueSettings.normalized()` 钳位；总耗时仍受 `--timeout` 与礼貌策略约束 |
| `--kuyue-check-search|discovery|info|category|content` | all on | 逐开关映射酷阅设置；归一化保证至少一个入口开启 |

退出码语义完全不变（`0` 完成、`1` 硬失败、`2` 参数错、`3` `--fail-on-soft`）。

**API（`server/app.py`）**

- `POST /api/validate/probe` 请求体新增可选字段：`mode: "probe"|"full"|"kuyue"`、`four_stage?: boolean`、`kuyue_settings?: Partial<KuyueSettings>`；`ValidationBridge.run_cli()` 透传对应参数；其他请求/响应格式（`{code,data,message}` 包装）不变。
- `reportDigest.policy` 附带 `four_stage` 与 `kuyue_settings` 快照；响应 `record` 在启用时含 `stage_matrix` / `kuyue_groups` / `kuyue_invalid_group_names` / `kuyue_respond_time_ms`。
- `GET /api/health` 仅 `backendVersion` 升为 `1.1.0`，不新增字段语义。

---

## 5. 程序调用流（sequenceDiagram；同步保存于 `kuyue-sequence-diagram.mermaid`）

```mermaid
sequenceDiagram
    autonumber
    actor Op as 主理人/CLI
    participant CLI as validate_sources.py
    participant S2 as RuleAnalyzer(S2)
    participant Sim as KuyueChainSimulator
    participant Net as HttpProbe/RootThrottle
    participant Map as KuyueGroupMapper
    participant Eval as evaluate_matrix
    participant Rep as ReportWriter

    Op->>CLI: --mode kuyue (或 --four-stage) --input <JSON> --out <report>
    CLI->>CLI: ProbePolicy + KuyueSettings.normalized()
    CLI->>S2: analyze_s2(source)
    S2-->>CLI: rule_kinds / template / rules_hash / needs_client_test
    CLI->>Eval: S0,S1,S2 + (既有 S3,S4,S5 若 mode=probe/full)
    Eval-->>CLI: record (verdict / disposition / error_kind)

    alt s0_passed and s2_passed and four_stage
        CLI->>Sim: run(source, analysis)
        opt settings.check_domain
            Sim->>Net: socket connect(host, resolveProbePort) <=2000ms
            Net-->>Sim: reachable / unreachable / cancelled
            Note over Sim: 取消不判「域名失效」
        end
        Sim->>Sim: run_search_branch (searchUrl 模板 + shouldBreak首条)
        Sim->>Net: http_get(search_url) 单根域串行 >=1000ms
        Net-->>Sim: 2xx body / 软失败 / 预算触顶
        Sim->>Sim: ruleSearch.bookList 命中 -> extract_first_book
        opt exploreUrl 或 ruleExplore 非空
            Sim->>Net: http_get(explore_url)
            Net-->>Sim: 2xx body
            Sim->>Sim: ruleExplore.bookList 命中 -> extract_first_book
        end
        alt 存在首条书
            Sim->>Sim: run_info (tocUrl 空才请求详情页)
            Sim->>Net: http_get(bookUrl)
            Net-->>Sim: detail body
            Sim->>Sim: ruleBookInfo.tocUrl -> tocUrl
            Sim->>Sim: run_toc: chapterList -> 过滤卷标题 -> take(2) -> nextUrl
            Sim->>Net: http_get(tocUrl)
            Net-->>Sim: toc body
            Sim->>Sim: run_content: ruleContent.content / 图片列表
            Sim->>Net: http_get(first_chapter.url)
            Net-->>Sim: chapter body
        end
        Note over Sim: @js:/<js>/@webjs:/jsLib 一律 needs_client_test，不执行
        Sim-->>Map: StageMatrix + 断点异常类型
        Map-->>CLI: kuyue_groups / kuyue_invalid_group_names / respondTime
        CLI->>Eval: 附加诊断字段（不修改 verdict/disposition）
        Eval-->>CLI: record + stage_matrix + kuyue_groups
    else 未启用或前序门禁未过
        Note over CLI: stage_matrix 列按门禁标 skipped / not_applicable / needs_client_test
    end

    CLI->>Rep: build_report(records, policy)
    Rep->>Rep: 既有三态清单 + summary 不变；新增 kuyue 统计与 lists.kuyue
    Rep-->>Op: report.json / report.md / lists/*
    Note over Rep: 绝不写回 sources/ 与 bookSourceGroup
```

---

## 6. 前端工具 UI 改动点（保持精简，零新增依赖）

| 文件 | 改动 | 约束 |
|---|---|---|
| `src/types.ts` | 新增 `StageColumnStatus`、`StageCell`、`StageMatrix`、`KuyueSettings`；`ValidationRecord` 增加可选 `stage_matrix?` / `kuyue_groups?` / `kuyue_invalid_group_names?` / `kuyue_respond_time_ms?` / `kuyue_diagnostic_only?`；`ProbePolicy` / `DEFAULT_PROBE_POLICY` 增 `four_stage?` | 既有字段零改动 |
| `src/pages/Report.tsx` | 在 S0–S5 管线卡片下新增「酷阅五列分项」卡片：5 个 Chip（✓/✗/?/–/○）+ `all_four_pass` 徽章 + `kuyue_groups` 诊断标签 + 一行铁律说明；在线探测按钮提供「按酷阅口径校验（五列）」入口（`runRemote('kuyue')`） | 仅用现有 MUI `Chip`/`Box`/`Stack`；不新增 npm 包 |
| `src/pages/Edit.tsx` | 右侧字段级提示区按 `stage_matrix` 映射到字段：`search`→`searchUrl`/`ruleSearch.bookList`；`discovery`→`exploreUrl`/`ruleExplore.bookList`；`info`→`ruleBookInfo`；`toc`→`ruleToc`；`content`→`ruleContent`。`needs_client_test` 显示「请在 KUreader 实测」，不显示「禁用」按钮 | 不改 `forbiddenSoftDisable` / `applyBatchOperation` |
| `src/lib/engine.ts` | 新增纯函数 `stageMatrixHints(source, analysis)`（离线仅推导 `needs_client_test`/`not_applicable`/`skipped`，**绝不伪造 `passed`/`failed`**）与 `formatStageMatrixMarkdown()`；`evaluateOffline` / `decideDisposition` / `forbiddenSoftDisable` 保持不变 | 保持前端离线降级语义 |
| `src/lib/agent.ts` + `src/components/AgentHelpPanel.tsx` | `buildAgentHelpMarkdown()` 在「2. 校验结果与失败证据」内追加「五列分项矩阵 + 酷阅分组（诊断）」小节；`AGENT_INSTRUCTIONS` 新增 `locate-kuyue-stage`（「帮我按五列分项定位是哪个环节失效」）；`OPTION_LABELS.validation_result` 文案更新 | 出口 `assertNoPlaintextSecrets` fail-closed 不变 |
| `src/state/store.tsx` + `src/lib/api.ts` | `runRemote(mode: 'probe'\|'full'\|'kuyue')` 与 `api.probe()` 的 mode 联合类型扩展；`recordsByKey` 结构兼容新增字段 | 不改变 stale 判定与写回守卫 |

---

## 7. 重测计划与预估

### 7.1 输入、策略与输出路径

| 项 | 值 |
|---|---|
| 输入 A | `/workspace/processed/normalized-all.json`（656 条；648 条 http(s)，631 个唯一 netloc，`exploreUrl` 483 条、`ruleExplore` 337 条） |
| 输入 B | `/workspace/sources/manga.json`（67 条；67 条 http(s)，66 个唯一 netloc，`exploreUrl` 62 条、`ruleExplore` 28 条） |
| 策略 | `workers=8`（硬上限 16）、**单根域并发 1**、间隔 `max(1000ms, concurrentRate)`、`timeout=8s`、`max_retries=1`、`check_domain=false`、`quick_mode=false`、`write_source_comment=false`、`--refresh` |
| 输出 | `/workspace/processed/kuyue-alignment/all/{kuyue-report.json,kuyue-report.md,lists/kuyue/*.json}` 与 `/workspace/processed/kuyue-alignment/manga/...`；差异对比 `/workspace/processed/kuyue-alignment/diff-vs-baseline.md` |
| 只读保障 | 不覆盖 `/workspace/sources/`、`/workspace/processed/validation-report.json`、`/workspace/processed/manga-repo-check/validation-report.json`；缓存按新 `policy_fingerprint` 隔离 |

### 7.2 耗时与请求数预估（基于既有真实运行数据推算）

既有基线：656 条 176 秒 / `max_requests=700`（实际以入口探测为主）；67 条 13 秒 / `max_requests=100`；既有 `valid` 分别为 154、26 条。

| 批次 | 主入口请求（搜索+发现首条早停） | 链路追加请求（仅入口通过者约 180 条 / 26 条） | 预估总请求 | 预估耗时 |
|---|---:|---:|---:|---|
| 656 条 | 约 2 × 656 ≈ 1300（发现分支仅 483 条尝试，实际约 1100–1300） | 约 3 × 180 ≈ 540（详情/目录/正文，脚本列不发请求） | **1800–2400** | **约 12–22 分钟**；631 个根域 × 1s 串行下限 ≈ 10.5 分钟，叠加超时尾巴与退避 |
| 67 条 | 约 1.9 × 67 ≈ 130 | 约 3 × 26 ≈ 78 | **200–260** | **约 2–4 分钟**；66 个根域 × 1s 下限 ≈ 1.1 分钟 |

- 分批处理：先跑 `manga.json`（快速验证口径与 UI），再跑 `normalized-all.json`；大批量按 `--max-requests 1200` 分两批并通过 `--refresh` 缓存续跑，触顶条目为 `unknown`，绝不伪判。
- 脚本型收敛：656 条中 `ruleContent.content` 涉脚本 175 条、`ruleToc.chapterList` 96 条、`ruleSearch.bookList` 50 条，这些列直接 `needs_client_test` 不发请求，实际请求数低于上界。

### 7.3 验收比对维度

1. 五列状态分布与 `all_four_pass_count`；既有 154 + 26 `valid` 中「四端全通」与「部分通过」的拆分。
2. `kuyue_group_counts` 与 `prior_tags`（135 校验超时、70 搜索失效、44 发现失效等）的一致性/差异，解释「历史标签是否仍与现状一致」。
3. 不变量断言：`verdict_counts`/`disposition_counts` 不因酷阅分组改变；软失败自动禁用数 = 0；`identity_key` 集合与基线逐条相等；脱敏出口断言通过。

---

## 8. 待明确事项（Anything UNCLEAR）

| # | 事项 | 当前假设 / 需确认 |
|---:|---|---|
| U1 | `CheckSourceSettings.kt` 不在源码快照中，`MIN/MAX_TIMEOUT_MILLIS`、`MIN/MAX_TIMEOUT_SECONDS`、`MIN/MAX_THREAD_COUNT` 及 `DEFAULT_*` 精确数值未知 | 已知 `600000ms` 与 `1000` 线程越界被钳位；设计按配置常量实现，落地前由主理人/上游核对精确值后填入 `KuyueSettings` |
| U2 | `exploreKinds()` 的确切解析语法（JSON 数组、换行分隔、`&` 分隔等变体）在快照中仅有调用点 | 先支持纯 URL 字符串与 `[{title,url}]` JSON 数组两种形态；其余保守标 `needs_client_test`，不误判「发现规则为空」 |
| U3 | `WebBook.getContentAwait(..., false)` 末参语义与漫画图片列表的抽取规则 | 按「首章 + 下一章 URL、非预取、漫画型图片 URL 非空即通过」实现；若需与客户端图片解密完全一致，需客户端实测 |
| U4 | 是否把 `lists.kuyue.unavailable` 暴露为面向小白的「不可用」措辞 | 建议措辞「按酷阅分组口径不可用（诊断）」，避免与 `lists.unusable`（隔离建议）混淆；待主理人确认 |
| U5 | 发现页 URL 中 `{{key}}` 之外的酷阅占位符（如 `{{java.xxx}}`） | 静态不可求值一律 `needs_client_test`，不执行 |

---

# Part B：实施计划

## 9. 依赖包

**无新增第三方依赖**（Python 仅标准库 `socket/urllib/json/re/hashlib/threading`；前端仅复用已有 React 18 + MUI 5 + TypeScript 5）。

已有依赖保持不变：
```
- python3 >= 3.11: 标准库即可（沿用 requests-free 的 urllib 礼貌 HTTP 层）
- react@^18.3.1 / @mui/material@^5.16.0 / typescript@^5.5.0: 已安装，不升级
- gson-2.11.0.jar（可选）: 既有 S1 Gson LENIENT 兼容检查，非本次新增
```

## 10. 任务列表（按依赖排序，共 5 个任务）

### T01 · 契约与配置基础设施（P0）
- **源文件**：`scripts/validation/models.py`、`scripts/validation/cache.py`、`scripts/validate_sources.py`、`server/app.py`、`src/types.ts`（5 个）
- **内容**：新增 `KuyueSettings` / `StageCell` / `StageMatrix` / `KuyueOutcome` 数据类与诊断 `error_kind` 常量；`STRUCTURAL_KEY_WHITELIST` 增补新键；`policy_fingerprint` 纳入 `four_stage`/`kuyue_settings`；CLI 新增 `--mode kuyue` / `--four-stage` / `--kuyue-*` 参数并归一化钳位；API 放宽 `mode` 白名单并透传；前端类型扩展。
- **依赖**：无

### T02 · 酷阅声明式链路引擎（P0）
- **源文件**：`scripts/validation/kuyue.py`（新建）、`scripts/validation/probe.py`、`scripts/validation/templates.py`、`scripts/validation/__init__.py`（4 个）
- **内容**：实现 `KuyueChainSimulator`（域名预检、双分支首条早停、info/toc/content 三环节、卷标题过滤与前 2 章、漫画图片列表、respondTime、取消与超时区分）；扩展 `parse_rule_url` 与声明式抽取器；脚本规则一律 `needs_client_test`，不执行 JS。
- **依赖**：T01

### T03 · 判定聚合、报告与回归单测（P0）
- **源文件**：`scripts/validation/templates.py`、`scripts/validation/report.py`、`scripts/validate_sources.py`、`scripts/test_validation_report.py`（4 个）
- **内容**：`evaluate_matrix` 附加 `stage_matrix`/`kuyue_groups`/`kuyue_invalid_group_names`（不修改 verdict/disposition）；`build_report`/`write_report` 新增酷阅统计、`lists.kuyue` 与 Markdown 分组表；单测覆盖分组映射、五列状态、`all_four_pass`、BUG-A/BUG-B 与软失败不自动禁用。
- **依赖**：T01、T02

### T04 · 前端五列分项 UI 与求助模板（P1）
- **源文件**：`src/pages/Report.tsx`、`src/pages/Edit.tsx`、`src/components/AgentHelpPanel.tsx`、`src/lib/agent.ts`、`src/lib/engine.ts`、`src/lib/api.ts`、`src/state/store.tsx`（7 个）
- **内容**：报告页五列打勾与 `all_four_pass` 徽章、酷阅分组诊断标签；修改页字段级分项提示；Agent 求助模板附带分项矩阵与新指令；离线引擎仅产出静态提示，不伪造通过。
- **依赖**：T01

### T05 · 重测脚本、回归与验收（P1）
- **源文件**：`scripts/kuyue_retest.py`（新建批量重测与 diff 脚本）、`scripts/regression.mjs`、`README.md`、`docs/kuyue-alignment-design.md`（验收清单回写）（4 个）
- **内容**：按 §7 策略对 656 与 67 两条输入分批执行并产出 `processed/kuyue-alignment/`；扩展前端回归断言；核对不变量（主键集合、统计计数、软失败自动禁用数=0、脱敏断言、不覆盖 `sources/`）。
- **依赖**：T03、T04

## 11. 共享知识（Shared Knowledge）

1. **铁律**：`SOFT_VERDICTS = {timeout, unreachable, auth_required, needs_client_test, unknown}` 绝不自动禁用；`decide_disposition()` 只接受 `verdict`，**禁止**读取 `kuyue_groups` / `kuyue_invalid_group_names` / `all_four_pass`。
2. **酷阅分组是诊断标签**：分组字符串逐字对齐酷阅（`校验超时`、`js失效`、`网站失效`、`域名失效`、`搜索失效`、`发现失效`、`搜索链接规则为空`、`发现规则为空`、`{搜索|发现}目录失效`、`{搜索|发现}正文失效`），仅作对照与统计，`writeSourceComment=false`，不写 `bookSourceGroup`。
3. **绝不执行脚本**：`@js:` / `<js>` / `@webjs>` / `jsLib` / `loginUrl` / `COMPOSITE` 一律 `needs_client_test`；酷阅 `js失效` 的运行时异常不可静态判定，明确标注 `JS_UNOBSERVABLE`。
4. **主键与计数不可误伤**：`identity_key` 保留 `#`/`##` 与 `?` 查询不重编码（BUG-A）；纯数值统计表键名不被掩码（BUG-B）；新增 `STRUCTURAL_KEY_WHITELIST` 覆盖 `stage_matrix`、`kuyue_groups` 等键；出口 `assert_no_plaintext_secrets` fail-closed。
5. **礼貌访问**：单根域并发恒 1，间隔 `max(1000ms, concurrentRate)`，`workers ≤ 16`，`timeout ≤ 30s`，`max_retries ≤ 3`；`RequestBudget` 触顶一律 `unknown`，不写失效分组。
6. **缓存隔离**：`policy_fingerprint` 包含 `mode`、`four_stage`、`kuyue_settings`；旧 `probe` 缓存不得复用于五列结论。
7. **报告契约兼容**：`reports` 既有字段一字不改，新字段全部可选；`lists.usable/review/unusable` 语义不变，酷阅清单放 `lists.kuyue`。
8. **不覆盖基线**：任何环节不得写入 `/workspace/sources/` 或改写源对象 `respondTime` / `bookSourceGroup` / `bookSourceComment`。

## 12. 任务依赖图

```mermaid
graph LR
    T01["T01 契约与配置基础设施<br/>models / cache / CLI / API / types"]
    T02["T02 酷阅声明式链路引擎<br/>kuyue / probe / templates"]
    T03["T03 判定聚合与报告清单<br/>templates / report / CLI / 单测"]
    T04["T04 前端五列 UI 与求助模板<br/>Report / Edit / AgentHelpPanel / engine"]
    T05["T05 重测脚本与回归验收<br/>kuyue_retest / regression / README"]
    T01 --> T02
    T01 --> T04
    T02 --> T03
    T01 --> T03
    T03 --> T05
    T04 --> T05
```

## 13. 交付验收清单

- [x] `python3 -m unittest discover -s scripts -p 'test_*.py'` 全绿，含新增酷阅映射/五列/BUG-A/BUG-B 用例。
- [x] `node scripts/regression.mjs` 全绿，前端软失败守卫未回归。
- [x] `--mode static` 不发起网络请求；涉脚本规则零执行。
- [x] `--mode kuyue` 输出 `stage_matrix` / `kuyue_groups` / `all_four_pass`，且 `verdict`/`disposition`/`lists.usable|review|unusable` 与同输入 `probe` 口径一致（软失败不因「校验超时」分组被禁用）。
- [ ] 对 656 与 67 重测后，`identity_key` 集合与基线完全一致，`sources/` 文件 SHA-256 不变（下一轮单独执行并计时；`scripts/kuyue_retest.py` 已就绪）。
- [x] 能明确回答「搜索 / 发现 / 详情 / 目录 / 正文」逐项结论，并输出「四端全通 / 部分通过 / 不可用」清单与酷阅同款分组统计。
