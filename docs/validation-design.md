# 书源校验体系重新设计（分层 · 可复现 · 可解释）

| 项 | 值 |
|---|---|
| 文档角色 | 架构设计与实施计划（Architect Deliverable） |
| 架构师 | 高见远（Gao） |
| 团队 / 工作流 | `software-booksource` / 部分工作流：校验体系重新设计 |
| 回传对象 | 主理人 齐活林（Qi） |
| 日期 | 2026-12-27 |
| 目标仓库 | `qishangjh/manga-sources`（当前 7 文件精简态） |
| 产出路径 | `/workspace/docs/validation-design.md`、`class-diagram.mermaid`、`sequence-diagram.mermaid` |
| 本次范围 | **仅设计与计划**；不写实现代码、不改仓库、不推送、不发起在线书源探测、不写入任何凭据 |

---

## 0. 设计输入与问题重述

### 0.1 现状基线（只读核对结果）

| 资产 | 事实 |
|---|---|
| `sources/all.json` | 394 条，`enabled=true`；类型分布 `0:304 / 2:67 / 3:13 / 1:7 / 4:3` |
| `sources/books.json` | 246 条；`sources/manga.json` 67 条（全为 `bookSourceType=2`） |
| `/workspace/excluded/` | 389 条独立排除集合：L0 15、L1 27、L2 266、L3 81；`excluded-index.json`、`excluded-report.md` |
| `scripts/validate_json.py` | 仅 S0 契约校验；第 80 行 `elif expected_type is not None and source_type != expected_type` 导致 `--expected-type -1` 失效；第 206 行帮助文案声称 `-1` 可跳过 |
| `scripts/CheckGsonCompat.java` | 仅 Gson 2.11.0 `Strictness.LENIENT` 反序列化兼容；依赖外部 `gson-2.11.0.jar` |
| 备份分支 `probe_sources.py` | 有 `{{key}}`/`{{page}}`/尾部 JSON 选项块解析、CSS token 命中，但硬编码 `bookSourceType = 2`、把 JS/JSON 规则一律降级、无重试/证据模型/分级判定 |
| L2 状态标签 | 247 条含失效标签共 333 处（校验超时 118、搜索失效 70、发现失效 44、搜索目录失效 35、待验证 21、发现目录失效 20、搜索正文失效 14、发现正文失效 6、已禁用 3、发现规则为空 2）+ 19 条原始 `enabled=false` |

### 0.2 本次必须根除的四个缺陷

1. **纯静态无实测** → 引入 S3/S4/S5 在线证据分级，且按缓存与频率上限受控执行。
2. **历史状态标签当判决** → 标签降级为 `prior_tags`（先验排序提示），**不再作为禁用判决**，L2 全部进入在线复验队列。
3. **`--expected-type -1` Bug** → 修正为 `expected_type <= 0` 或 `None` 跳过类型一致性校验，并补全回归用例。
4. **不能回答「到底能不能用」** → 引入 `ValidationRecord` 不可变证据模型、8 类 `Verdict`、错误分类、有限重试、置信度与三类清单。

> 核心公理：**「超时」≠「失效」；软失败绝不自动禁用，只影响排序或标记待复核。**

---

# Part A：系统设计

## 1. 实现方案

### 1.1 核心难点与设计原则

| 难点 | 具体表现 | 设计应对 |
|---|---|---|
| 历史误杀与标签语义污染 | 「校验超时」118 处、「待验证」21 处与「搜索失效」70 处被同等置 `enabled=false`；番茄小说因此被误排除 | 状态标签与分类标签彻底解耦，标签只做排队先验 `prior_tags`，不作判决；状态标签不得写回 `bookSourceGroup` |
| 超时与失效不可混淆 | `respondTime=371102`、`Timed out waiting for 180000 ms` 属网络/签名耗时，非结构失效 | `CONN_TIMEOUT` / `READ_TIMEOUT` 经有限重试（2 次退避）后落 `timeout`，映射 `REVIEW`，永不映射 `invalid` |
| JS / 加密规则不可脚本判定 | 番茄小说 `ruleSearch.bookList` / `ruleToc.chapterList` / `ruleContent.content` 为 `@js:`，依赖 `jsLib` 中 x-argus/x-ladon 签名与 CM DH 通道解密及 `loginUrl` 设备池 | S2 标注 `JS_INLINE + JS_LIB_DEP`，S4 输出 `needs_client_test`；**不执行任意 JS**，以客户端实测证据升级 |
| 在线探测的副作用与礼貌性 | 394 + 266 条若并发直打，易触发封禁与法律/合规风险 | 单根域并发 1、间隔 ≥1000ms（尊重 `concurrentRate`）、全局 workers ≤8、请求预算上限、TTL 缓存 |
| 身份歧义 | 番茄小说 `https://fanqienovel.com`(type=0) 与 `🍅番茄漫画(APP)` `https://fanqienovel.com##漫画版`(type=2) 同根键但不同源；另有 2 处同根键碰撞 | `root_key` 保留 S0 去重语义；`identity_key = (完整 bookSourceUrl 含 # 后缀, bookSourceType)` 作为缓存/队列/报告主键 |
| 精简仓库约束 | 曾膨胀至 24 文件；用户要求保持精简 | **不恢复** `probe_sources.py` / `clean_book_sources.py` 等旧脚本；新增一个统一入口 + 轻量 `validation/` 包，复用现有两脚本 |
| 可复现与可审计 | 旧探测只输出中文 verdict 字符串，无时间戳/证据/状态码 | 每阶段产出 `Evidence`（含 `checked_at`、`latency_ms`、`http_status`、`error_kind`、脱敏摘要），报告含 `tool_version` + `policy` 快照 |

**设计原则**：分层门禁（前层硬失败不进入后层）、纯函数判定矩阵（同一输入必得同一 verdict）、不可变证据（只追加缓存不覆写历史）、读源不写源（所有输出为 sidecar 报告与建议清单）。

### 1.2 技术选型与理由

| 层/职责 | 选型 | 理由 |
|---|---|---|
| S0 契约校验 | Python 3.11+ 标准库（`json`/`argparse`/`dataclasses`），复用并修复 `validate_json.py` | 零依赖、与现有 CI 命令兼容；S0 同时暴露可导入函数供统一入口调用 |
| S1 反序列化兼容 | 保留 `CheckGsonCompat.java` + Gson 2.11.0 `Strictness.LENIENT` | 唯一能对齐 KUreader `BookSourceViewModel.parseBookSourceImport` 的实证手段；不重写为 Python 近似实现 |
| S2 规则静态分析 | Python `re` + `urllib.parse` + `hashlib` | 只做语法分类与模板解析，绝不执行 JS；`rules_hash` 用规范化规则子集计算 |
| S3/S4/S5 在线层 | `requests>=2.31,<3`（缺失时降级 `urllib.request`）+ `concurrent.futures.ThreadPoolExecutor` | 复用备份分支已验证的传输能力，补齐超时、重试、单 host 限速、响应体上限与安全头过滤 |
| 缓存与报告 | JSONL 缓存 + JSON/Markdown 报告（标准库），SQLite 非必需 | 避免新增数据库依赖；JSONL 天然可审计、可 diff、可人工复核 |
| 测试 | `unittest`（标准库，可选 `pytest>=8`） | 判定矩阵、模板解析、bug 回归、番茄小说静态分支均可离线单测 |
| **明确不引入** | Node.js / QuickJS / Rhino / 任何 JS 引擎；Playwright / Selenium；Cookie 注入库 | 安全边界（第 1.7 节）：不执行 `@js:`/`<js>`，不写入个人凭据 |

### 1.3 架构模式与关键决策

**架构模式**：`分层流水线（Pipeline） + 策略/判定矩阵（Policy） + 门面（UnifiedValidator） + 不可变证据记录（Evidence-First）`。

| 决策 ID | 决策 | 理由 / 影响 |
|---|---|---|
| D1 | 软失败绝不自动禁用；硬失败只产出「隔离建议」，不自动改写 `sources/*.json` | 杜绝再次误杀；启用/禁用始终由人确认 |
| D2 | S2/S4 不执行任何 `@js:`/`<js>`/`<js>`/`@webjs:`/`jsLib` | 沙箱安全与合规；JS 规则统一 `needs_client_test` |
| D3 | 统一 `validate_sources.py` + 轻量包，不恢复 24 文件旧态 | 单一入口、单一判定矩阵，避免脚本间语义漂移 |
| D4 | 缓存键 = `identity_key + rules_hash + checked_at` | 规则一变（如番茄小说 2.0 更新）立即失效；时间用于新鲜度与审计 |
| D5 | `--expected-type <= 0` 或 `None` 跳过类型一致性校验；默认仍为 `2` | 修复 bug 且保持 `manga.json` 现有 CLI 兼容 |
| D6 | 成人向/非书源工具分类基线只读引用 `all.json - books.json - manga.json` 81 条 | 不覆盖人工已确认分类；`--exclude-adult` 仅过滤探测队列 |
| D7 | `CheckGsonCompat.java` 缺 jar 时：`static` 模式降级告警，`full` 模式报配置错误退出 2 | 不因环境缺依赖而伪造 S1 通过 |

### 1.4 分层校验流水线（S0–S5）

**门禁原则**：每层输入为「通过前序门禁的源 + 原始 BookSource 引用」；前层硬失败短路后续层，避免无意义打扰源站。

| 层 | 输入 | 判定项 | 耗时预算（单源） | 失败语义 | 输出 |
|---|---|---|---:|---|---|
| **S0 契约校验** | JSON 文件 / BookSource 对象 | JSON 语法（UTF-8-sig）；顶层数组或单对象；`bookSourceName`/`bookSourceUrl` 非空且 http(s)；`bookSourceType` 整数；`weight`/`lastUpdateTime`/`respondTime`/`customOrder` 为数值（排除 bool）；5 个布尔字段为 bool；5 个规则对象为 dict；`ruleSearch.bookList`、`ruleToc.chapterList`、`ruleContent.content` 非空字符串；`ruleBookInfo.name` 建议（strict 时升级）；根键唯一；`--expected-type >= 0` 时类型一致 | ≤ 20 ms | `invalid`（硬失败：`JSON_SYNTAX`/`FIELD_TYPE`/`REQUIRED_KEY`/`ROOT_DUPLICATE`） | `StageResult` + 规范化的 `BookSource` |
| **S1 客户端反序列化** | S0 通过的 JSON 文件 | `JsonReader(Strictness.LENIENT)` 逐元素 `GSON.fromJson(..., Src.class)`；顶层对象 `sourceUrls` 分支；字段类型与 `JsonObject` 规则对象兼容 | ≤ 100 ms（JVM 冷启动另计） | `invalid`（`GSON_INCOMPAT`）；缺 jar 按 D7 处理 | `StageResult` + 反序列化条数 |
| **S2 规则静态可执行性** | S0/S1 通过的 BookSource | 规则语法分类（CSS / JSONPath / XPath / `@js:` / `<js>` / `@webjs:` / 复合）；`searchUrl` 模板解析（`{{key}}`、`{{page}}`、`{{page-1}}`、`{{ (page-1)*10 }}` 等算术表达式、尾部 `,{method,body,headers}` 选项块）；必需规则键非空；`header` JSON 可解析性；`rules_hash` 计算；`prior_tags` 提取 | ≤ 30 ms | 模板不可解析且含 JS → `needs_client_test`（软）；模板非法 URL / 缺必需键 → `invalid`（硬）；含 `@js:`/`jsLib` 依赖 → `needs_client_test` 标记 | `RuleAnalysis`（含 `RequestTemplate`、`RuleKind` 映射、`rules_hash`） |
| **S3 在线连通性** | `RequestTemplate` + `ProbePolicy` | 根域 `base + "/"` 与解析后的搜索端点请求；方法/头/体模板替换；仅注入非凭据安全头；超时（连接/读分离）与有限重试；HTTP 状态码分类（2xx/3xx/401/403/404/429/5xx）；响应体上限与最小长度 | 单次请求 `timeout=10s`，重试 2 次 + 退避 1s/3s，单源上限约 36s | 超时耗尽 → `timeout`（软）；DNS/TLS/连接拒绝/持续 5xx → `unreachable`（软）；401/403/登录或签名要求 → `auth_required`（软）；429 按 `Retry-After` 退避后仍失败 → `unreachable` | `Evidence`（root + search，含 `http_status`、`latency_ms`、`retry_count`、`error_kind`） |
| **S4 规则命中验证** | S3 的 2xx 响应体 + `ruleSearch.bookList` | CSS token（复刻 `class.x`/`id.x`/`.x`/`#x` 提取）或 JSONPath 路径命中；命中计数与 token 明细；JS/加密规则分类标注 | ≤ 50 ms（响应体截断 ≤ 2 MB） | 命中 ≥1 → `valid`；CSS/JSON 明确 0 命中且非 JS → `rule_mismatch`（硬，仅隔离建议）；JS/加密 → `needs_client_test`（软，不判失败） | `MatchResult` + `Evidence.matched_tokens` |
| **S5 可选链路抽检** | S4 判定 `valid` 的候选源，按 `--sample` 比例 | **三段式**：① 搜索结果 → 详情 URL（`ruleSearch.bookUrl` / `bookUrlPattern`）；② 详情 → 目录 URL（`ruleBookInfo.tocUrl` / `ruleToc`）；③ 目录 → 正文内容（`ruleToc.chapterList` + `ruleContent.content`）。仅做 URL 提取与可达/非空检查，不执行 JS | 每段 ≤ `timeout`，总计 ≤ `3 * timeout + 2s`，仅对抽样源执行 | 断点为超时/401 → 降级 `needs_client_test`/`auth_required`；断点为明确 0 命中 → `rule_mismatch`；三段全过 → `valid` 且 `confidence ≥ 0.9` | 3 个 `StageResult` + 高置信标记 |

> 说明：用户所称「搜索→详情→目录→正文三段式」实现为以搜索结果为起点的 3 次链路跳转（搜索→详情、详情→目录、目录→正文），共覆盖 4 个数据节点。

### 1.5 结果模型、状态机与判定矩阵

#### 1.5.1 核心数据结构（摘要，完整定义见第 3 节类图）

```json
{
  "source_id": "9f2c1a3b7e4d5c60",
  "identity_key": "https://fanqienovel.com|0",
  "root_key": "https://fanqienovel.com",
  "book_source_name": "番茄小说",
  "book_source_type": 0,
  "rules_hash": "sha256:73ab...",
  "checked_at": "2026-12-27T08:00:00Z",
  "expires_at": "2026-12-30T08:00:00Z",
  "latency_ms": 10412,
  "http_status": 403,
  "verdict": "auth_required",
  "error_kind": "HTTP_403",
  "retry_count": 2,
  "confidence": 0.62,
  "prior_tags": ["校验超时"],
  "disposition": "REVIEW",
  "cache_key": "sha256:...",
  "source_origin": "excluded/L2-status-disabled.json#raw[4]",
  "stage_results": [],
  "evidence": [
    {
      "stage": "S3",
      "checked_at": "2026-12-27T08:00:00Z",
      "latency_ms": 10412,
      "http_status": 403,
      "url": "https://api.fanqiesdk.com/api/novel/channel/homepage/search/search/v1/?q=abc123&offset=0",
      "final_url": "https://api.fanqiesdk.com/...",
      "content_type": "application/json",
      "body_len": 128,
      "matched_tokens": {},
      "error_kind": "HTTP_403",
      "message_digest": "signature required",
      "raw_excerpt": "{...redacted...}"
    }
  ]
}
```

字段约束：`checked_at` / `expires_at` 为 ISO 8601 UTC（`Z`）；`latency_ms` 为整数毫秒；`http_status` 为整数或 `null`；`retry_count` 为已执行的重试次数（不含首次请求）；`confidence ∈ [0,1]`；`evidence` 中不含完整响应体、Cookie 或 Token。

#### 1.5.2 Verdict 语义与软/硬失败

| Verdict | 中文含义 | 触发层 | 典型 ErrorKind | 失败性质 | 是否自动禁用 |
|---|---|---|---|---|---|
| `valid` | 证据充分，规则命中 | S4/S5 | — | 通过 | 否（进入启用建议） |
| `timeout` | 有限重试后仍连接/读超时 | S3/S5 | `CONN_TIMEOUT`, `READ_TIMEOUT` | **软** | **绝不** |
| `unreachable` | 根域或端点不可达/持续 5xx | S3 | `DNS_FAILURE`, `TLS_FAILURE`, `HTTP_404`, `HTTP_429`, `HTTP_5XX` | **软** | **绝不** |
| `auth_required` | 需登录/Cookie/签名鉴权 | S3/S4 | `HTTP_401`, `HTTP_403` | **软** | **绝不** |
| `rule_mismatch` | 响应可达但规则明确 0 命中 | S4/S5 | `CSS_TOKEN_MISS`, `JSON_PATH_MISS`, `CHAIN_BREAK` | 硬（仅建议隔离） | **不自动改 `enabled`**，人工确认后隔离 |
| `invalid` | 契约或 Gson 反序列化失败 | S0/S1/S2 | `JSON_SYNTAX`, `FIELD_TYPE`, `REQUIRED_KEY`, `ROOT_DUPLICATE`, `GSON_INCOMPAT`, `TEMPLATE_UNRESOLVABLE` | 硬（建议隔离） | **不自动改 `enabled`** |
| `needs_client_test` | 含 JS/加密/登录态依赖，脚本层不可判定 | S2/S4/S5 | `JS_RUNTIME_REQUIRED`, `RULE_UNSUPPORTED` | 不确定（软） | **绝不** |
| `unknown` | 未执行（缓存不足/缺依赖/被频率保护跳过） | 任意 | `null` | 不确定 | **绝不** |

#### 1.5.3 判定矩阵（多层结果 → 启停策略）

记 `S0..S5` 为各层通过与否，`T` 为超时软失败，`A` 为鉴权软失败，`U` 为不可达软失败，`J` 为需客户端实测。

| # | S0 | S1 | S2 | S3 | S4 | S5（如执行） | Verdict | Disposition | 清单 | 排序/说明 |
|---:|:--:|:--:|:--:|:--:|:--:|:--:|---|---|---|---|
| 1 | ✗ | — | — | — | — | — | `invalid` | `QUARANTINE` | 不可用 | 硬失败，不进入在线层 |
| 2 | ✓ | ✗ | — | — | — | — | `invalid` | `QUARANTINE` | 不可用 | Gson 导入必失败 |
| 3 | ✓ | ✓ | ✗(非法模板/缺键) | — | — | — | `invalid` | `QUARANTINE` | 不可用 | 与 JS 相关不可解析归 #8 |
| 4 | ✓ | ✓ | ✓ | `T`（重试耗尽） | — | — | `timeout` | `REVIEW` | 待复核 | **不禁用**；先验标签「校验超时」提升队列优先级 |
| 5 | ✓ | ✓ | ✓ | `U` | — | — | `unreachable` | `REVIEW` | 待复核 | **不禁用**；3 天后缓存失效可再测 |
| 6 | ✓ | ✓ | ✓ | `A` | — | — | `auth_required` | `REVIEW` | 待复核 | **不禁用**；提示需登录/Cookie，禁止脚本破解签名 |
| 7 | ✓ | ✓ | ✓ | ✓(2xx, 非空) | CSS/JSON 命中 ≥1 | 未执行 / 通过 | `valid` | `ENABLE` | 可用 | S5 通过则 `confidence ≥ 0.9`，排序置顶 |
| 8 | ✓ | ✓ | ✓(含 JS/加密) | 任意 | `J` 或 S3 为 `A`/`T` | 不执行 | `needs_client_test` | `REVIEW` | 待复核 | **不禁用**；可由客户端实测证据升级 |
| 9 | ✓ | ✓ | ✓ | ✓(2xx, 非空) | CSS/JSON 明确 0 命中 | — | `rule_mismatch` | `QUARANTINE` | 不可用 | 建议隔离，需人工确认后生效 |
| 10 | ✓ | ✓ | ✓ | ✓ | `valid` | 链路明确断点 | `rule_mismatch`/`auth_required`/`timeout` | `REVIEW`（软）/ `QUARANTINE`（硬） | 按 verdict | 不因抽检失败直接禁用 |
| 11 | 任意 | 任意 | 任意 | 未执行 / 缓存/限速跳过 | — | — | `unknown` | `REVIEW` | 待复核 | 不参与可用性判决 |

**状态机（Disposition 流转）**：

```mermaid
stateDiagram-v2
    [*] --> UNKNOWN: 入队(历史标签仅 prior_tags)
    UNKNOWN --> REVIEW: 软失败 timeout/unreachable/auth_required/needs_client_test
    UNKNOWN --> ENABLE: S0..S4 通过且 confidence >= 0.8
    UNKNOWN --> QUARANTINE: S0/S1/S2 硬失败 或 S4 明确 rule_mismatch
    REVIEW --> ENABLE: 客户端实测证据 或 重测 S0..S4 通过 + 人工确认
    REVIEW --> QUARANTINE: 连续 2 个独立 TTL 周期硬失败 + 人工确认
    QUARANTINE --> REVIEW: rules_hash 变化(规则更新) 或 人工申诉
    ENABLE --> REVIEW: 缓存过期后重测出现软失败
    ENABLE --> QUARANTINE: 缓存过期后重测出现硬失败 + 人工确认
    note right of REVIEW
      软失败绝不自动禁用
      仅影响排序或标记待复核
    end note
```

#### 1.5.4 历史分组状态标签的新定位

| 维度 | 旧方式 | 新方式 |
|---|---|---|
| 语义 | 含「校验超时/搜索失效/待验证」即 `enabled=false` | 仅 `prior_tags` 先验提示，**不参与 verdict/disposition 计算** |
| 作用 | 禁用判决 | 排队优先级 + 报告解释上下文（标注「历史标签与实际结果是否一致」） |
| 写回 | 写入 `bookSourceGroup` / `bookSourceComment` 的失效标记 | 只写报告字段 `prior_tags`；不改写 `bookSourceGroup`，保留人工确认的分类标签（如 `正版书城`） |

#### 1.5.5 「番茄小说」完整新流程走查

**身份与静态事实**（来自 `excluded/excluded-index.json#fanqienovel`，原始第 4 条；本设计未发起任何在线请求）：

- `identity_key = "https://fanqienovel.com|0"`；与 `all.json` 中 `🍅番茄漫画(APP)`（`https://fanqienovel.com##漫画版`, type=2）的 `identity_key` 不同，不会被误合并或误认为已恢复。
- `concurrentRate = "1/1000"`、`respondTime = 371102`、`bookSourceGroup = "正版书城,校验超时"`、`bookSourceComment` 含 `// Error: Timed out waiting for 180000 ms` 与 2026.10.16 APP 2.0 更新公告。

| 层 | 实际静态事实 / 预期分支 | 结果 |
|---|---|---|
| S0 | 所有必需规则键与字段类型合规；`expected_type` 跳过（type=0 与多数 type=2/0 混合）；在单条输入中根键唯一 | **PASS** |
| S1 | Gson LENIENT 字段类型兼容；`header`/`loginUi`/`jsLib` 均为字符串，规则对象为 dict | **PASS** |
| S2 | `searchUrl` 含 `{{key}}` 与 `{{ (page - 1) * 10 }}` 算术占位符 → 可解析为 `q=abc123&offset=0`；`ruleSearch.bookList` / `ruleToc.chapterList` / `ruleContent.content` / `ruleBookInfo.init` 均为 `@js:`，依赖 `jsLib`（x-argus/x-ladon 签名 + CM DH 通道解密）与 `loginUrl` 设备池 → `RuleKind=JS_INLINE`，`needs_client_test=true` | **PASS（标注需客户端实测）** |
| S3 | 根域可独立检查；搜索端点 `https://api.fanqiesdk.com/...` 受 `concurrentRate=1/1000` 限速串行请求，仅注入非凭据 UA/Referer，不执行签名 JS。按静态信息推断的可能分支：① 签名缺失返回 `401/403` → `auth_required`；② 响应耗时超过 `timeout=10s` 且 2 次重试耗尽 → `timeout`；③ 极少数情况下返回可解析 2xx 正文 | **软失败 `auth_required` 或 `timeout`（预期），非 `invalid`** |
| S4 | 若 S3 为 2xx：`bookList` 为 `@js:` → `needs_client_test`，**绝不判 `rule_mismatch`**；若 S3 软失败则不执行 | **不判失效** |
| S5 | 未达 `valid`，不抽检 | 跳过 |
| 判定 | `timeout` 或 `auth_required` → `REVIEW`（待复核清单）；`confidence` 视证据 0.5–0.7；`prior_tags=["校验超时"]` 仅使其排入 **P0 首批复验** | **不再被静默禁用** |

**恢复启用的充分条件（全部满足，AND）**：
1. S0/S1/S2 通过且 `rules_hash` 与当前条目一致；
2. 具备**新的可审计证据**：任一为 (a) 客户端（KUreader/Legado）导入该条并完成搜索→详情→目录→正文的实测记录（含时间戳、成功截图或日志摘要，不含 Cookie/Token），或 (b) 未来版本书源改为静态 CSS/JSON 规则且自动化 S3+S4 返回 `valid`；
3. 人工/主理人审核确认 `confidence ≥ 0.8`，随后才可将 `enabled=true` 并入可行版，并剥离 `bookSourceGroup` 中「校验超时」状态标签（在注释保留 `[原校验状态]` 供回溯）。

**保持待复核的条件（任一命中）**：仅有历史 180000 ms 超时标签而无新证据；S3 仍落 `timeout`/`auth_required`；`@js:` 签名规则未在客户端实测。此时它既不进入「可用」，也**不进入「不可用」**，更不会被自动置 `enabled=false`。

### 1.6 历史状态标签迁移与增量缓存策略

#### 1.6.1 队列构造与分批

| 来源 | 条数 | 迁移处理 | 优先级 |
|---|---:|---|---|
| `excluded/L2-status-disabled.json`（247 状态禁用 + 19 原禁用） | 266 | **全部重新排队**：从 `_excludeReason` / `bookSourceComment` 的 `[原校验状态]` / `excluded-index.json` 解析 `prior_tags`；不采信文件中与 `_excludeReason` 不一致的 `enabled` 字段（实测 L2 文件 228 条 `enabled=true`、38 条 `enabled=false`，番茄小说本身 `enabled=true` 但被记为清洗后禁用） | 见下表 |
| `sources/all.json` | 394 | 纳入常规增量巡检；与 L2 先按 `identity_key` 去重（3 处同根键碰撞保留为独立条目） | P2 |
| `excluded/L0` / `excluded/L1` | 15 / 27 | 默认**不入队**：L0 结构硬隔离、L1 已合并替代；仅在规则修复或人工申诉时单独入队 | 跳过 |
| `excluded/L3` 与分类差集 | 81 | 全部已在 `all.json`，按 `all.json` 增量巡检；`--exclude-adult` 时从探测队列过滤，不删改分类 | P2 |

**先验优先级（只决定排队先后，不决定 verdict）**：

| `prior_tags` 类别 | 覆盖标签 | 优先级 | 说明 |
|---|---|---|---|
| `soft_prior` | 校验超时（118）、待验证（21）、发现规则为空（2） | **P0** | 最可能因「超时≠失效」被误杀，首批复验（含番茄小说） |
| `hard_prior` | 搜索失效（70）、发现失效（44）、搜索目录失效（35）、发现目录失效（20）、搜索正文失效（14）、发现正文失效（6） | P1 | 需在线证据确认站点改版后是否已恢复 |
| `manual_prior` | 已禁用（3）、原始 `enabled=false`（19） | P2 | 尊重人工禁用意图，默认不批量启用；仅 `--include-manual-disabled` 时入队 |

**批次与节流**：每批 ≤50 条、每日 ≤2 批；P0 完成后再进入 P1/P2；每次运行输出批次清单与进度，可中断续跑（依赖缓存）。

#### 1.6.2 增量缓存与失效规则

- **主键**：`identity_key = bookSourceUrl.strip().lower() + "|" + bookSourceType`（**保留 `#` / `##` 后缀**，避免 3 处同根键碰撞误判）。
- **缓存键**：`cache_key = sha256(identity_key + "|" + rules_hash + "|" + checked_at_day_bucket)`；按题目要求以 `bookSourceUrl + rules_hash + checked_at` 三元组做失效依据。
- **失效条件**（任一命中即重测）：
  1. `rules_hash` 变化（规则对象 + `searchUrl` + `jsLib` 摘要变化）→ 立即失效，无需等 TTL；
  2. `now - checked_at > TTL`：`valid` 7 天、`timeout`/`unreachable`/`auth_required`/`needs_client_test` 3 天、`unknown` 1 天；
  3. 显式 `--refresh`；
  4. `cache` 文件缺失或记录 schema 版本不匹配。
- **存储**：`reports/.cache/validation.jsonl`（追加写，保留历史 `ValidationRecord` 供审计），读取时取同 `identity_key + rules_hash` 最新一条；`--prune-days 90` 清理历史。

#### 1.6.3 频率 / 并发 / 超时上限（避免打扰源站）

| 参数 | 默认值 | 硬上限 | 说明 |
|---|---:|---:|---|
| `--workers` | 6 | 16 | 线程池上限；打印超限告警 |
| 单根域并发 | 1 | 1 | 按 `root_key` 加锁/分桶串行，绝不并发打同一 host |
| 同根域请求间隔 | ≥1000 ms | — | 取 `1000ms` 与 `concurrentRate`（如番茄 `1/1000`）解析值的较大者 |
| 全局 RPS | 1/根域 | — | 每个根域独立令牌桶 |
| `--timeout` | 10 s | 30 s | 连接超时 5 s / 读超时 `timeout`；响应体上限 2 MB |
| `--max-retries` | 2 | 3 | 仅对 `CONN_TIMEOUT`/`READ_TIMEOUT`/`HTTP_429`/`HTTP_5XX` 重试；退避 1s/3s + jitter；遵循 `Retry-After` |
| `--max-requests` | 200 / 次 | 500 / 次 | 含根域与搜索端点请求；触顶后剩余标记 `unknown` 并输出续跑提示 |
| 单源总预算 | ≤36 s | ≤120 s | 含 3 次尝试与退避 |

### 1.7 安全与合规边界

1. **不执行任意代码**：S2/S4/S5 只做字符串与结构化解析，绝不执行 `@js:`、`<js>`、`@webjs:`、`jsLib`、`loginUrl`、`<js>` 块或任何规则内脚本；不引入 JS 引擎。
2. **不写入/提交凭据**：不读取、不生成、不落盘 Cookie、Authorization、GitHub PAT、API Token、登录 Token；源 `header` 仅白名单放行 `User-Agent`、`Referer`、`Accept`、`Accept-Language`，**显式忽略** `Cookie`、`Authorization`、`X-Token` 等；若需登录态，一律归 `auth_required` 待人工在客户端处理。
3. **脱敏落盘**：`ReportWriter.redact()` 对 URL 查询串与 `raw_excerpt` 中的 `cookie`、`token`、`sessionid`、`openudid`、`sign`、`x-argus`、`x-ladon`、`password`、`authorization` 等做掩码（如 `openudid=***`），并限制摘要长度 ≤200 字符；`Evidence` 不保存完整响应体。
4. **分类隔离**：以 `all.json - books.json - manga.json` 的 81 条（成人向非漫画 77、非书源工具 3、AO3 1）为只读分类基线；`--exclude-adult` 仅过滤探测队列，不输出成人向条目标题明细到公开报告（只输出计数与原始索引引用），**不覆盖人工已确认的分组分类**。
5. **礼貌访问与法律边界**：遵守 robots 与 `Retry-After`；不绕过付费墙/DRM、不构造签名逆向或鉴权绕过（签名失效即 `auth_required` 终点）；默认 UA 明确；不使用代理池规避速率限制；报告仅作技术存档，与仓库免责声明一致。
6. **可审计**：`report.json` 必含 `tool_version`、`generated_at`、完整 `policy` 快照、逐条 `checked_at`/`latency_ms`/`http_status`/`evidence`/`retry_count`/`confidence`；`report.md` 汇总分层通过率与软硬失败计数。

### 1.8 工具与输出契约

#### 1.8.1 `scripts/validate_json.py` Bug 修复方案

| 位置 | 现状 | 修复 |
|---|---|---|
| 第 80 行 | `elif expected_type is not None and source_type != expected_type:` | `elif expected_type is not None and expected_type >= 0 and source_type != expected_type:` |
| 第 206 行帮助文案 | `"期望的 bookSourceType，默认 2（图片/漫画）；传 -1 跳过类型一致性校验"` | `"期望的 bookSourceType，默认 2（图片/漫画）；传 <=0（含 -1）或 Python API 传 None 跳过类型一致性校验"` |
| 函数签名 | `expected_type: int` | `expected_type: int \| None`（保持默认 `2` 以兼容 `manga.json` 现有命令；`None` 与 `<=0` 均跳过） |
| 回归测试 | 无 | 新增 `tests/test_validation.py`：断言 `--expected-type -1` / `-99` / `None` 对 `all.json`（混合类型）0 报错，对 `--expected-type 2` 仍报 type=0 不匹配 |

#### 1.8.2 统一校验入口 CLI

```bash
python3 scripts/validate_sources.py \
  --mode static|probe|full \
  --input sources/all.json excluded/L2-status-disabled.json \
  --out reports/report.json \
  --workers 6 --timeout 10 --sample 0.05 --exclude-adult \
  [--refresh] [--fail-on-soft] [--max-requests 200] [--include-manual-disabled]
```

| 参数 | 默认 | 语义 |
|---|---|---|
| `--mode static` | — | 仅 S0 + S1 + S2（纯离线，无网络请求，可用于 CI 门禁） |
| `--mode probe` | — | S0→S1→S2 门禁 + S3 + S4（在线连通与命中，不含 S5） |
| `--mode full` | — | S0→S4 + S5 按 `--sample` 抽检（高置信认证） |
| `--input` | 必填 | 一个或多个 JSON 文件；同时支持 `excluded/excluded-index.json`（自动展开 L2 定位） |
| `--out` | `reports/report.json` | 结构化报告路径；同目录派生 `report.md` 与 `lists/{usable,review,unusable}.json` |
| `--workers` | 6 | 并发线程数，上限 16（单 host 恒为 1） |
| `--timeout` | 10 | 单次读超时秒数，上限 30 |
| `--sample` | 0.05 | S5 抽检比例 `[0,1]`，仅对 `valid` 候选生效；`1` 为全量 |
| `--exclude-adult` | off | 从探测队列过滤成人向/非书源工具分类基线，不改写分类 |
| `--refresh` | off | 忽略缓存强制重测 |
| `--fail-on-soft` | off | 使软失败也返回非 0 退出码（默认软失败不阻断 CI） |

**退出码语义**：

| 码 | 含义 |
|---:|---|
| `0` | 运行完成且无硬失败；存在软失败但未开 `--fail-on-soft`（软失败只进待复核清单） |
| `1` | 存在硬失败（`invalid` 或确认的 `rule_mismatch`） |
| `2` | 参数/配置/输入错误（文件不存在、非法 `--mode`、`full` 模式缺少 `gson-2.11.0.jar`、非法 `--sample`） |
| `3` | 开启 `--fail-on-soft` 且存在软失败（`timeout`/`unreachable`/`auth_required`/`needs_client_test`/`unknown`） |

#### 1.8.3 报告 JSON Schema（精简契约）

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "ValidationReport",
  "type": "object",
  "required": ["generated_at", "tool_version", "mode", "policy", "summary", "records", "lists", "audit"],
  "properties": {
    "generated_at": {"type": "string", "format": "date-time"},
    "tool_version": {"type": "string"},
    "mode": {"enum": ["static", "probe", "full"]},
    "policy": {"type": "object", "description": "完整 ProbePolicy 快照，保证可复现"},
    "summary": {
      "type": "object",
      "required": ["total", "cache_hits", "verdict_counts", "disposition_counts", "error_kind_counts"],
      "properties": {
        "total": {"type": "integer"},
        "cache_hits": {"type": "integer"},
        "verdict_counts": {"type": "object", "additionalProperties": {"type": "integer"}},
        "disposition_counts": {"type": "object", "additionalProperties": {"type": "integer"}},
        "error_kind_counts": {"type": "object", "additionalProperties": {"type": "integer"}}
      }
    },
    "records": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["source_id", "identity_key", "rules_hash", "checked_at", "latency_ms", "http_status",
                     "verdict", "error_kind", "evidence", "retry_count", "confidence", "prior_tags", "disposition"],
        "properties": {
          "verdict": {"enum": ["valid", "timeout", "unreachable", "auth_required", "rule_mismatch",
                               "invalid", "needs_client_test", "unknown"]},
          "disposition": {"enum": ["ENABLE", "REVIEW", "QUARANTINE"]},
          "confidence": {"type": "number", "minimum": 0, "maximum": 1},
          "retry_count": {"type": "integer", "minimum": 0},
          "http_status": {"type": ["integer", "null"]},
          "evidence": {"type": "array", "items": {"type": "object"}}
        }
      }
    },
    "lists": {
      "type": "object",
      "required": ["usable", "review", "unusable"],
      "properties": {
        "usable": {"type": "array", "items": {"type": "string"}, "description": "ENABLE 的 source_id 或 identity_key"},
        "review": {"type": "array", "items": {"type": "string"}, "description": "软失败与待客户端实测"},
        "unusable": {"type": "array", "items": {"type": "string"}, "description": "硬失败建议隔离，需人工确认"}
      }
    },
    "audit": {
      "type": "object",
      "description": "输入文件哈希、redaction 清单、限频中断说明、客户端实测证据引用"
    }
  }
}
```

**输出文件**：
- `reports/report.json`：完整结构化证据与统计；
- `reports/report.md`：人类可读摘要（模式、时间窗口、分层通过率、软/硬失败分布、番茄小说等焦点条目、审计说明）；
- `reports/lists/usable.json`（可用）、`review.json`（待复核）、`unusable.json`（不可用/建议隔离）：仅含 `identity_key`、`source_id`、`verdict`、`prior_tags`、`evidence_digest`，**不覆盖人工已确认的分组分类**，也不直接修改 `sources/*.json`。

### 1.9 对当前精简仓库的落地影响与推荐文件树

**结论：不恢复 `probe_sources.py`、`clean_book_sources.py`、`fetch_yiove.py` 等旧脚本；新增 1 个统一入口 + 轻量 `scripts/validation/` 包。**

| 方案 | 优点 | 缺点 | 采纳 |
|---|---|---|---|
| A. 恢复旧 24 文件形态 | 复用旧探测代码 | 回到臃肿态；`probe_sources.py` 硬编码 `bookSourceType=2`、无重试/证据/判定矩阵，多脚本语义冲突 | ✗ |
| B. 完全重写为一个 1000 行单文件 | 文件数最少 | 职责混杂、难单测、判定逻辑不可独立复用 | ✗ |
| **C. 统一入口 + 轻量包（推荐）** | 单一判定矩阵、可离线单测、复用现有 `validate_json.py`/`CheckGsonCompat.java`，受控文件数 15 | 需规范包导入路径 | **✓** |

**推荐文件树**（只读 `sources/` 三个文件不变）：

```
.gitignore                          # 增补 reports/、.cache/、*.jar
README.md                           # 增补分层校验说明与新命令
sources/all.json                    # 394（只读，不由校验器改写）
sources/books.json                  # 246（只读）
sources/manga.json                  # 67（只读）
scripts/requirements.txt            # requests>=2.31,<3（可选 pytest）
scripts/validate_json.py            # 修复 S0 bug，同时作为 S0 可导入模块
scripts/CheckGsonCompat.java        # 保留，S1
scripts/validate_sources.py         # 新增：统一 CLI 入口
scripts/validation/__init__.py      # 包元信息与版本号
scripts/validation/models.py        # Verdict/ErrorKind/Disposition/Evidence/ValidationRecord
scripts/validation/rules.py         # S2：规则分类、模板解析、rules_hash
scripts/validation/probe.py         # S3/S4/S5：HTTP、重试、限频、命中、抽检
scripts/validation/policy.py        # 判定矩阵、缓存键、先验优先级、confidence
scripts/validation/cache.py         # JSONL 增量缓存与 TTL
scripts/validation/queue.py         # 历史标签迁移队列与分类基线
scripts/validation/report.py        # report.json / report.md / 三类清单 / 脱敏
tests/test_validation.py            # 离线单测：bug 回归、矩阵、番茄小说静态分支
```

共 15 个受控文件（其中 8 个为新增校验模块），比 24 文件旧态少 9 个，且 `reports/` 与 `.cache/` 由 `.gitignore` 排除，不污染发布包。

---

## 2. 文件列表（相对路径）

| # | 路径 | 类型 | 职责 |
|---:|---|---|---|
| 1 | `.gitignore` | 修改 | 忽略 `reports/`、`.cache/`、`*.jar`、`__pycache__/` |
| 2 | `README.md` | 修改 | 分层校验体系、CLI 与退出码、免责声明补充说明 |
| 3 | `scripts/requirements.txt` | 新增 | 声明 `requests>=2.31,<3`（测试可选 `pytest>=8`） |
| 4 | `scripts/validate_json.py` | 修改 | S0 契约校验；修复 `--expected-type <=0` bug；暴露可导入 API |
| 5 | `scripts/CheckGsonCompat.java` | 微调 | S1 Gson LENIENT 兼容；错误信息结构化便于 S1 采集 |
| 6 | `scripts/validation/__init__.py` | 新增 | 包元信息、`TOOL_VERSION` |
| 7 | `scripts/validation/models.py` | 新增 | 枚举与不可变数据类、序列化 |
| 8 | `scripts/validation/rules.py` | 新增 | S2 规则静态分析、模板解析、规则分类、`rules_hash` |
| 9 | `scripts/validation/policy.py` | 新增 | 判定矩阵、先验优先级、缓存键/TTL、置信度、软硬失败 |
| 10 | `scripts/validation/probe.py` | 新增 | S3/S4/S5 传输、重试、限频、CSS/JSON 命中、三段式抽检 |
| 11 | `scripts/validation/cache.py` | 新增 | JSONL 增量缓存读写与裁剪 |
| 12 | `scripts/validation/queue.py` | 新增 | 历史标签迁移队列、分批与分类基线 |
| 13 | `scripts/validation/report.py` | 新增 | 报告与三类清单输出、脱敏 |
| 14 | `scripts/validate_sources.py` | 新增 | 统一 CLI 入口与流水线编排 |
| 15 | `tests/test_validation.py` | 新增 | 离线单元测试与番茄小说回归用例 |

> `sources/all.json`、`sources/books.json`、`sources/manga.json` 与 `/workspace/excluded/` 全程只读，不在修改清单内。

## 3. 数据结构与接口

以下类图同时独立保存于 `/workspace/docs/class-diagram.mermaid`。

```mermaid
classDiagram
    direction LR

    class Verdict {
        <<enumeration>>
        VALID
        TIMEOUT
        UNREACHABLE
        AUTH_REQUIRED
        RULE_MISMATCH
        INVALID
        NEEDS_CLIENT_TEST
        UNKNOWN
    }

    class ErrorKind {
        <<enumeration>>
        JSON_SYNTAX
        FIELD_TYPE
        REQUIRED_KEY
        ROOT_DUPLICATE
        GSON_INCOMPAT
        TEMPLATE_UNRESOLVABLE
        RULE_UNSUPPORTED
        DNS_FAILURE
        TLS_FAILURE
        CONN_TIMEOUT
        READ_TIMEOUT
        HTTP_401
        HTTP_403
        HTTP_404
        HTTP_429
        HTTP_5XX
        EMPTY_BODY
        CSS_TOKEN_MISS
        JSON_PATH_MISS
        JS_RUNTIME_REQUIRED
        CHAIN_BREAK
    }

    class Disposition {
        <<enumeration>>
        ENABLE
        REVIEW
        QUARANTINE
    }

    class RuleKind {
        <<enumeration>>
        CSS
        JSONPATH
        XPATH
        JS_INLINE
        JS_BLOCK
        JS_WEBVIEW
        COMPOSITE
    }

    class BookSource {
        +bookSourceUrl: str
        +bookSourceName: str
        +bookSourceGroup: str
        +bookSourceType: int
        +enabled: bool
        +weight: int
        +lastUpdateTime: int
        +respondTime: int
        +customOrder: int
        +header: str
        +jsLib: str
        +loginUrl: str
        +searchUrl: str
        +bookSourceComment: str
        +ruleSearch: dict
        +ruleBookInfo: dict
        +ruleToc: dict
        +ruleContent: dict
        +ruleExplore: dict
        +identity_key() str
        +root_key() str
        +prior_tags() List~str~
    }

    class Evidence {
        +stage: str
        +checked_at: str
        +latency_ms: int
        +http_status: int
        +url: str
        +final_url: str
        +content_type: str
        +body_len: int
        +matched_tokens: dict
        +error_kind: ErrorKind
        +message_digest: str
        +raw_excerpt: str
        +redact() Evidence
    }

    class StageResult {
        +stage: str
        +passed: bool
        +verdict: Verdict
        +error_kind: ErrorKind
        +evidence: Evidence
        +duration_ms: int
        +retry_count: int
        +skipped: bool
    }

    class ValidationRecord {
        +source_id: str
        +identity_key: str
        +root_key: str
        +book_source_name: str
        +book_source_type: int
        +rules_hash: str
        +checked_at: str
        +expires_at: str
        +latency_ms: int
        +http_status: int
        +verdict: Verdict
        +error_kind: ErrorKind
        +stage_results: List~StageResult~
        +evidence: List~Evidence~
        +retry_count: int
        +confidence: float
        +prior_tags: List~str~
        +disposition: Disposition
        +cache_key: str
        +source_origin: str
        +to_dict() dict
        +is_soft_failure() bool
    }

    class RequestTemplate {
        +url: str
        +method: str
        +body: str
        +headers: dict
        +placeholders: List~str~
        +blocking_reason: str
        +is_requestable() bool
    }

    class RuleAnalysis {
        +rule_kinds: dict
        +template: RequestTemplate
        +required_keys_ok: bool
        +syntax_issues: List~str~
        +rules_hash: str
        +needs_client_test: bool
        +prior_tags: List~str~
    }

    class MatchResult {
        +kind: RuleKind
        +hit_count: int
        +matched_tokens: dict
        +verdict: Verdict
        +confidence: float
    }

    class ProbePolicy {
        +timeout_s: float
        +connect_timeout_s: float
        +max_retries: int
        +retry_backoff_s: List~float~
        +workers: int
        +rps_per_host: float
        +min_host_interval_ms: int
        +max_body_bytes: int
        +min_search_len: int
        +sample_ratio: float
        +exclude_adult: bool
        +max_requests: int
        +cache_ttl_days: int
        +refresh: bool
    }

    class ContractValidator {
        <<S0>>
        +validate_file(path, expected_type, strict) StageResult
        +validate_source(source, index, expected_type, strict) StageResult
        +is_number(value) bool
        +root_key(url) str
    }

    class GsonCompatValidator {
        <<S1>>
        +jar_available() bool
        +check(files) StageResult
        +parse_document(raw) int
    }

    class RuleAnalyzer {
        <<S2>>
        +analyze(source) RuleAnalysis
        +parse_search_url(expr, base) RequestTemplate
        +classify_rule(expr) RuleKind
        +compute_rules_hash(source) str
        +extract_prior_tags(source) List~str~
        +extract_css_tokens(rule) List~str~
    }

    class HttpProbe {
        <<S3>>
        +request(template, policy) Evidence
        +check_root(base, policy) Evidence
        +classify_status(code, body) ErrorKind
        +with_retry(template, policy) Evidence
        +safe_headers(source) dict
    }

    class RuleMatcher {
        <<S4>>
        +match_book_list(rule, body) MatchResult
        +match_json_path(rule, body) MatchResult
        +is_js_or_encrypted(rule) bool
    }

    class ChainSampler {
        <<S5>>
        +should_sample(policy) bool
        +verify_chain(source, policy) List~StageResult~
        +verify_search_to_detail(evidence) StageResult
        +verify_detail_to_toc(evidence) StageResult
        +verify_toc_to_content(evidence) StageResult
    }

    class CacheStore {
        +path: str
        +get(identity_key, rules_hash) ValidationRecord
        +put(record) None
        +is_fresh(record, policy) bool
        +compute_key(identity_key, rules_hash, checked_at) str
        +prune(days) int
    }

    class VerdictEngine {
        +evaluate(stage_results, analysis, policy) ValidationRecord
        +decide_disposition(record) Disposition
        +is_soft_failure(verdict) bool
        +apply_prior_priority(record) int
        +confidence_of(stage_results) float
    }

    class MigrationQueue {
        +from_excluded(index_path, l2_path) List~BookSource~
        +from_sources(paths) List~BookSource~
        +dedupe_by_identity(items) List~BookSource~
        +classify_baseline(all_path, books_path, manga_path) dict
        +priority_of(item) int
        +build_batch(policy) List~BookSource~
    }

    class ValidationReport {
        +generated_at: str
        +tool_version: str
        +mode: str
        +policy: ProbePolicy
        +summary: dict
        +records: List~ValidationRecord~
        +lists: dict
        +audit: dict
    }

    class ReportWriter {
        +write_json(report, path) None
        +write_markdown(report, path) None
        +write_lists(report, out_dir) None
        +redact(evidence) Evidence
    }

    class UnifiedValidator {
        +policy: ProbePolicy
        +cache: CacheStore
        +run(mode, inputs, policy) ValidationReport
        +run_static(inputs) List~StageResult~
        +run_probe(inputs, policy) List~ValidationRecord~
        +run_full(inputs, policy) List~ValidationRecord~
    }

    Verdict <|.. ValidationRecord : verdict
    Disposition <|.. ValidationRecord : disposition
    ErrorKind <|.. Evidence : error_kind
    ErrorKind <|.. StageResult : error_kind
    Verdict <|.. StageResult : verdict
    ValidationRecord *-- Evidence : contains
    ValidationRecord *-- StageResult : stage_results
    RuleAnalysis *-- RequestTemplate : template
    RuleAnalysis ..> RuleKind : classifies
    MatchResult ..> RuleKind : kind
    ValidationReport *-- ValidationRecord : records

    ContractValidator ..> StageResult : produces
    GsonCompatValidator ..> StageResult : produces
    RuleAnalyzer ..> BookSource : reads
    RuleAnalyzer ..> RuleAnalysis : produces
    HttpProbe ..> RequestTemplate : consumes
    HttpProbe ..> Evidence : produces
    RuleMatcher ..> MatchResult : produces
    ChainSampler ..> StageResult : produces
    CacheStore ..> ValidationRecord : stores
    VerdictEngine ..> ValidationRecord : builds
    VerdictEngine ..> Disposition : decides
    MigrationQueue ..> BookSource : loads
    ReportWriter ..> ValidationReport : serializes

    UnifiedValidator o-- ContractValidator : S0
    UnifiedValidator o-- GsonCompatValidator : S1
    UnifiedValidator o-- RuleAnalyzer : S2
    UnifiedValidator o-- HttpProbe : S3
    UnifiedValidator o-- RuleMatcher : S4
    UnifiedValidator o-- ChainSampler : S5
    UnifiedValidator o-- CacheStore : cache
    UnifiedValidator o-- VerdictEngine : verdict
    UnifiedValidator o-- ReportWriter : report
```

**关键接口约定**：
- `RuleAnalyzer.parse_search_url(expr, base)` 返回 `RequestTemplate`；当存在 `@js:`/`<js>` 或不可解析占位符时，`blocking_reason` 非空且 `is_requestable()` 返回 `False`，由 `VerdictEngine` 映射 `needs_client_test` 而非 `invalid`（除非 URL 语法确属非法）。
- `HttpProbe.safe_headers(source)` 只白名单非凭据头；`RequestTemplate.headers` 中若含敏感键亦在发送前剔除。
- `VerdictEngine.evaluate()` 为**纯函数**：仅依赖 `stage_results`、`analysis`、`policy`，不读时钟、不发请求；`checked_at` 由调用方注入，保证测试可复现。
- `ReportWriter.redact()` 在写盘前对 `Evidence.url`、`raw_excerpt`、`message_digest` 统一脱敏。

## 4. 程序调用流

以下时序图同时独立保存于 `/workspace/docs/sequence-diagram.mermaid`。

```mermaid
sequenceDiagram
    autonumber
    actor Op as 主理人/CI
    participant CLI as validate_sources.py
    participant MQ as MigrationQueue
    participant UV as UnifiedValidator
    participant S0 as ContractValidator
    participant S1 as GsonCompatValidator
    participant S2 as RuleAnalyzer
    participant S3 as HttpProbe
    participant S4 as RuleMatcher
    participant S5 as ChainSampler
    participant VE as VerdictEngine
    participant CS as CacheStore
    participant RW as ReportWriter
    participant FS as 本地文件(只读 sources/excluded)

    Op->>CLI: --mode full --input ... --out report.json --sample 0.05
    CLI->>UV: run(mode, inputs, policy)
    UV->>MQ: from_excluded / from_sources / build_batch(policy)
    MQ->>FS: 读取 excluded-index.json, L2-status-disabled.json, sources/*.json
    FS-->>MQ: BookSource[] + prior_tags + 分类基线
    MQ-->>UV: 按 identity_key 去重并排序的待校验队列

    loop 每个 BookSource (受 workers 与 rps_per_host 限制)
        UV->>CS: get(identity_key, rules_hash)
        alt 缓存新鲜且未指定 refresh
            CS-->>UV: 复用 ValidationRecord(checked_at)
        else 需要执行校验
            UV->>S0: validate_source(source, index, expected_type=-1)
            alt S0 硬失败
                S0-->>UV: StageResult(INVALID, JSON_SYNTAX/FIELD_TYPE/REQUIRED_KEY)
            else S0 通过
                UV->>S1: check(files) 对齐 Gson LENIENT
                alt S1 通过或 jar 缺失降级
                    UV->>S2: analyze(source)
                    S2-->>UV: RuleAnalysis(template, rule_kinds, rules_hash, needs_client_test)
                    opt mode = probe 或 full
                        UV->>S3: request(template, policy) + check_root(base, policy)
                        loop 最多 max_retries 次，仅超时/429/5xx 退避重试
                            S3->>S3: with_retry + safe_headers + 单根域限速
                        end
                        alt S3 返回 2xx 且响应非空
                            S3-->>UV: Evidence(http_status, latency_ms, body_len)
                            UV->>S4: match_book_list(ruleSearch.bookList, body)
                            alt 规则含 @js 或加密签名依赖
                                S4-->>UV: MatchResult(NEEDS_CLIENT_TEST, JS_RUNTIME_REQUIRED)
                            else CSS/JSONPath 命中数大于等于 1
                                S4-->>UV: MatchResult(VALID, hit_count)
                            else CSS/JSONPath 明确 0 命中
                                S4-->>UV: MatchResult(RULE_MISMATCH, CSS_TOKEN_MISS)
                            end
                            opt mode = full 且命中 sample 且当前为 VALID
                                UV->>S5: verify_chain(source, policy)
                                S5-->>UV: 三段 StageResult(搜索到详情 / 详情到目录 / 目录到正文)
                            end
                        else 重试耗尽仍超时
                            S3-->>UV: Evidence(CONN_TIMEOUT/READ_TIMEOUT, TIMEOUT)
                        else 401/403 签名或登录态要求
                            S3-->>UV: Evidence(HTTP_401/HTTP_403, AUTH_REQUIRED)
                        else DNS/TLS/连接拒绝/持续 5xx
                            S3-->>UV: Evidence(DNS_FAILURE/TLS_FAILURE/HTTP_5XX, UNREACHABLE)
                        end
                    end
                else S1 反序列化失败
                    S1-->>UV: StageResult(INVALID, GSON_INCOMPAT)
                end
            end
            UV->>VE: evaluate(stage_results, analysis, policy)
            VE-->>UV: ValidationRecord(verdict, disposition, confidence, evidence, checked_at, retry_count)
            UV->>CS: put(record)
        end
    end

    UV->>RW: write_json / write_markdown / write_lists(report)
    RW->>RW: redact(evidence) 剔除 Cookie/Token/openudid 等敏感字段
    RW->>FS: 写 reports/report.json, report.md, lists/usable|review|unusable.json
    RW-->>CLI: 汇总统计与 exit_code
    CLI-->>Op: 退出码(0/1/2/3) 与三类清单路径
```

**关键调用约束**：
- 初始化阶段 `MigrationQueue` 只读 `/workspace/excluded/` 与 `/workspace/sources/`，不写回。
- `--mode static` 时 `opt mode = probe 或 full` 分支不执行，**零网络请求**。
- `S0` 修复后以 `expected_type=-1` 调用，处理 `all.json`/`books.json` 的混合 `bookSourceType`；对 `manga.json` 仍可由 CLI 显式 `--expected-type 2` 做类型门禁。
- 超时分支必须走完 `loop` 重试预算后才能落 `timeout`；`401/403`、`DNS_FAILURE` 不重试。

## 5. 待明确事项（Anything UNCLEAR）

| # | 待明确问题 | 本次设计采用的假设 | 需主理人/用户确认 |
|---:|---|---|---|
| U1 | 番茄小说 `jsLib` 含 x-argus/x-ladon 签名与 CM DH 通道解密，脚本层不执行 JS；是否接受「客户端实测证据」作为恢复启用的等价凭证？ | 接受带时间戳与脱敏日志/截图摘要的客户端实测，由人工审核后置 `ENABLE` | 确认证据形式与审核人 |
| U2 | L2 文件中 `enabled` 字段与 `_excludeReason` 不一致（228 true / 38 false，番茄小说本身 `enabled=true` 却被记为清洗后禁用），迁移以何者为准？ | 以 `_excludeReason`、`[原校验状态]`、`excluded-index.json` 为准，`enabled` 仅参考 | 确认是否需要先生成一份 L2 状态字段校正清单（只读输出） |
| U3 | `CheckGsonCompat.java` 需外部 `gson-2.11.0.jar`；运行环境中是否可提供？ | `static` 模式缺 jar 降级告警，`full` 模式退出码 2 | 确认 jar 获取方式（本地提供，不入库） |
| U4 | 含大 `respondTime`（番茄 371102 ms）的源是否按源声明自适应延长超时？ | **不自适应**：统一默认 10s + 2 次重试；`concurrentRate` 只影响间隔，不影响超时 | 确认是否为超时型源单独设 `--timeout 20` 的二轮复验 |
| U5 | 成人向/非书源工具 81 条的机器可读分类基线如何长期维护？ | 以 `all.json - books.json - manga.json` 差集为初始基线，输出分类标记但不改写现有 JSON | 确认后续分类变更是否由人工维护一份白名单/黑名单 |
| U6 | 沙箱网络与手机运营商/DNS 环境差异导致的探测结果偏差如何解释？ | 报告 `audit` 注明探测网络环境；`needs_client_test` 与软失败均提示以客户端校验为准 | 确认报告是否需要记录出口 IP 归属/网络标签（不含凭据） |
| U7 | 是否允许校验器在人工确认后自动写回 `sources/*.json` 的 `enabled`？ | **默认绝不自动写回**，只产出三类建议清单 | 确认是否需要独立的 `apply-decisions` 人工确认流程（本次不在范围内） |
| U8 | 状态标签从 `bookSourceGroup` 剥离后，`bookSourceComment` 的 `[原校验状态]` 备注是否保留？ | 保留以供审计追溯，仅剥离分组中的状态词 | 确认注释留存规范 |

---

# Part B：实施计划

## 6. 依赖包

```
- Python >= 3.11                 : 运行时（标准库 argparse/json/dataclasses/re/hashlib/urllib.parse/concurrent.futures/unittest）
- requests>=2.31,<3              : S3/S4/S5 HTTP 传输（连接池、超时、重定向）；缺失时降级 urllib.request
- Gson 2.11.0 (gson-2.11.0.jar)  : S1 对齐 KUreader parseBookSourceImport，编译/运行期本地提供，不入库
- pytest>=8 (可选，开发期)        : 单元测试运行器；也可直接用 python3 -m unittest
```

> 明确不引入：Node.js / QuickJS / Rhino 等 JS 执行引擎；SQLite / 数据库驱动；Cookie 管理或登录自动化库。

## 7. 任务列表（按依赖排序，共 5 个任务）

| Task ID | 任务名称 | Source Files | Dependencies | Priority |
|---|---|---|---|---|
| **T01** | 项目基础设施与 S0 契约校验修复 | `.gitignore`, `scripts/requirements.txt`, `scripts/validate_json.py`, `scripts/CheckGsonCompat.java`, `scripts/validation/__init__.py` | — | P0 |
| **T02** | 结果模型、判定矩阵与 S2 规则静态分析 | `scripts/validation/models.py`, `scripts/validation/policy.py`, `scripts/validation/rules.py`, `tests/test_validation.py` | T01 | P0 |
| **T03** | S3/S4/S5 在线探测引擎与增量缓存 | `scripts/validation/probe.py`, `scripts/validation/cache.py`, `tests/test_validation.py` | T02 | P0 |
| **T04** | 统一 CLI、报告契约与文档集成 | `scripts/validate_sources.py`, `scripts/validation/report.py`, `README.md`, `tests/test_validation.py` | T02, T03 | P0 |
| **T05** | 历史标签迁移队列与番茄小说回归验收 | `scripts/validation/queue.py`, `tests/test_validation.py`, `README.md` | T02 | P1 |

### 任务详情

**T01 — 项目基础设施与 S0 契约校验修复（P0）**
- 修复 `validate_json.py` 第 80 行：加入 `expected_type >= 0` 守卫；将签名扩展为 `int | None`；更新第 206 行帮助文案；暴露 `validate_source` / `validate_file` 供包内复用。
- 新增 `scripts/requirements.txt`、`.gitignore` 增补 `reports/`、`.cache/`、`*.jar`；`scripts/validation/__init__.py` 定义 `TOOL_VERSION`。
- `CheckGsonCompat.java` 微调异常输出结构（阶段标识 + 错误类型），不改变 LENIENT 语义。
- 验收：`python3 scripts/validate_json.py --input sources/all.json --expected-type -1` 与 `--expected-type -99` 均 0 错误；`--input sources/manga.json --expected-type 2` 通过；对混合文件 `--expected-type 2` 仍检出 type≠2。

**T02 — 结果模型、判定矩阵与 S2 规则静态分析（P0）**
- `models.py`：8 个 `Verdict`、20 个 `ErrorKind`、3 个 `Disposition`、`RuleKind`、`Evidence`、`StageResult`、`ValidationRecord`、`ProbePolicy`、`RuleAnalysis`、`RequestTemplate`、`MatchResult`、`ValidationReport`。
- `policy.py`：纯函数判定矩阵（第 1.5.3 节 11 行）、软硬失败划分、先验标签优先级、缓存键与 TTL、置信度计算。
- `rules.py`：规则语法分派、`{{key}}`/`{{page}}`/算术表达式/尾部选项块解析、`rules_hash`、`prior_tags` 提取、CSS token 提取。
- `tests/test_validation.py` 建立离线单测基线：矩阵全覆盖、模板解析、番茄小说 S0/S1/S2 静态分支（含 `{{ (page - 1) * 10 }}` 与 `@js:` 标注）。
- 验收：`pytest`/`unittest` 全绿；`evaluate()` 为纯函数（同输入同输出）；S2 无 JS 执行依赖。

**T03 — S3/S4/S5 在线探测引擎与增量缓存（P0）**
- `probe.py`：`HttpProbe`（连接/读超时、有限重试与退避、429/5xx 分类、单 host 串行与 ≥1000ms 间隔、安全头白名单、响应体上限）、`RuleMatcher`（CSS token / JSONPath 命中，JS 规则返回 `needs_client_test`）、`ChainSampler`（三段式抽检）。
- `cache.py`：JSONL 追加写、`identity_key + rules_hash + checked_at` 新鲜度判断、按 verdict 分档 TTL、`prune`。
- 扩展 `tests/test_validation.py`：用 `unittest.mock` 模拟 200/401/403/404/429/500/超时/DNS 失败与重试次数，断言**超时必落 `timeout` 且 disposition=`REVIEW`**，绝不产生 `invalid`。
- 验收：零真实网络请求下完成全部单测；单根域并发 1 与频率上限可验证；`Evidence` 不含 Cookie/Token。

**T04 — 统一 CLI、报告契约与文档集成（P0）**
- `validate_sources.py`：`--mode static|probe|full` 及全部参数、退出码 0/1/2/3、静态门禁与在线编排、缓存读取与写回。
- `report.py`：`report.json`（符合第 1.8.3 节 Schema）、`report.md`、三类清单 `usable/review/unusable.json`、`redact()` 脱敏、`policy` 快照与 `audit`。
- `README.md` 更新分层校验说明、命令示例、退出码语义与免责声明；扩展单测覆盖 CLI 参数校验、报告 Schema 与脱敏。
- 验收：`--mode static` 零网络请求可跑通 `sources/*.json`；`--out` 产出四份文件；`--fail-on-soft` 退出码正确；报告无敏感字段。

**T05 — 历史标签迁移队列与番茄小说回归验收（P1）**
- `queue.py`：只读解析 `excluded-index.json` 与 `L2-status-disabled.json` 的 `prior_tags`/`_excludeReason`/`_sourceOrigin`，按 `identity_key` 与 `all.json` 去重（保留 3 处同根键碰撞），计算分类基线（81 条），P0/P1/P2 分批（每批 ≤50、每日 ≤2 批）。
- 扩展 `tests/test_validation.py`：266 条 L2 全量入队断言、番茄小说 `identity_key` 与漫画版不混淆、「校验超时」仅影响优先级不影响 verdict、恢复启用/保持待复核两组条件测试、分类基线不覆盖人工分组。
- `README.md` 补充迁移操作与人工审核流程（说明仅生成建议清单、不自动改写 `sources/` 与 `excluded/`）。
- 验收：离线全量队列构造与优先级断言通过；番茄小说在给定模拟证据下按第 1.5.5 节流程分别落 `REVIEW` 与 `ENABLE`；未发起任何在线探测。

## 8. 共享知识（Shared Knowledge）

1. **身份与键**：`identity_key = bookSourceUrl.strip().lower() + "|" + bookSourceType`（**保留 `#`/`##` 后缀**）；`source_id = sha256(identity_key)[:16]`；`root_key` 沿用旧定义仅用于 S0 文件内重复提示与单 host 分桶。3 处同根键碰撞（番茄小说/番茄漫画、腾讯漫画两版、画本/话本）必须保留为不同条目。
2. **时间与编码**：所有 `checked_at`/`expires_at`/`generated_at` 用 ISO 8601 UTC（`Z`）；所有输出 JSON 为 UTF-8、`ensure_ascii=False`、`indent=2`、末尾换行。
3. **失败语义铁律**：`CONN_TIMEOUT`/`READ_TIMEOUT` 经重试耗尽 → `timeout` → `REVIEW`；**任何软失败（timeout/unreachable/auth_required/needs_client_test/unknown）绝不自动禁用**。硬失败 `invalid`/`rule_mismatch` 只产出「隔离建议」，不自动改写 `sources/*.json`。
4. **纯函数判定**：`VerdictEngine.evaluate()` 不读时钟、不发请求、不改状态；`checked_at` 与 `policy` 由调用方注入。
5. **类别解耦**：`bookSourceGroup` 中的人工分类标签（如 `正版书城`）永不被校验器改写；历史状态标签只进 `prior_tags`，只影响排序。
6. **HTTP 安全基线**：默认头仅 UA + `Accept-Language` + 源声明的非凭据头白名单（`User-Agent`/`Referer`/`Accept`/`Accept-Language`）；任何 `Cookie`/`Authorization`/`Token` 类头在发送与落盘前均剔除；报告脱敏键见第 1.7 节。
7. **限频基线**：单根域并发 1、间隔 ≥1000ms（与 `concurrentRate` 取大）、默认 `--workers 6`（上限 16）、`--timeout 10`（上限 30）、重试 ≤2、`--max-requests 200`。
8. **缓存基线**：`cache_key = sha256(identity_key + "|" + rules_hash + "|" + checked_at_day)`；TTL：valid 7d / 软失败 3d / unknown 1d；`rules_hash` 变化立即失效；JSONL 追加写保留审计历史。
9. **S2/S4 不执行 JS**：`@js:`、`<js>`、`@webjs:`、`jsLib`、`loginUrl` 一律静态标注，统一 `needs_client_test`，不作通过/失败判决。
10. **输出契约**：三类清单 + 结构化报告 + Markdown 摘要；`report.json` 必含 `policy` 快照与逐条证据；退出码 `0/1/2/3` 语义固定；`--mode static` 恒为零网络请求。

## 9. 任务依赖图

```mermaid
graph LR
    T01["T01 基础设施 + S0 Bug 修复<br/>5 files · P0"]
    T02["T02 模型 / 判定矩阵 / S2<br/>4 files · P0"]
    T03["T03 S3/S4/S5 + 缓存<br/>3 files · P0"]
    T04["T04 统一 CLI + 报告 + README<br/>4 files · P0"]
    T05["T05 迁移队列 + 番茄回归<br/>3 files · P1"]

    T01 --> T02
    T02 --> T03
    T02 --> T04
    T03 --> T04
    T02 --> T05
    T04 -. "最终联调与全量离线验收" .-> T05
```

> T05 主要依赖 T02 的模型与判定矩阵，可与 T03/T04 并行推进；仅在最终全量离线验收时与 T04 汇合。任务数 5、每任务 ≥3 文件，满足分解约束。

---

## 附录：可复现性核对清单（交付验收用）

- [ ] 同一输入 + 同一 `policy` 快照 + 同一 `checked_at`，`VerdictEngine.evaluate()` 输出完全一致。
- [ ] `--mode static` 全程零网络请求；`--expected-type -1` 与 `-99` 均能跳过类型校验。
- [ ] 所有模拟超时用例的最终 verdict 为 `timeout`、`disposition=REVIEW`，不存在由超时导致的 `invalid`。
- [ ] 番茄小说在「无新证据」下进入 `review.json`，不进入 `unusable.json`，且 `prior_tags=["校验超时"]` 仅影响 P0 排序。
- [ ] 番茄小说与 `🍅番茄漫画(APP)` 的 `identity_key` 不同，3 处同根键碰撞均不被误合并。
- [ ] 全部 `Evidence` 与报告文本经脱敏检查，无 Cookie / Token / PAT / openudid 明文。
- [ ] `sources/*.json` 与 `/workspace/excluded/` 哈希前后一致（全程只读）。
