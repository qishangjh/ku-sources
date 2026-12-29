# 书源制作「查库复用 + 相似框架 + 现场提取」实现说明

对应讨论稿：`改进单-书源制作查库复用与现场提取择优-v0.6`，按审阅后的修订口径实施 M1–M4。基线：`main@c5c2134`。

## 1. 相对 v0.6 的口径修订（已落实）

| 讨论稿条目 | 修订口径 | 原因 |
| --- | --- | --- |
| §5.1「从数据库删除」A/B 候选 | 仅对未受保护源开放二次确认删除；受保护成功源显示「库删除(受保护)」禁用按钮 | `/api/library/delete` 保护 `last_validated_at_ms !== null` 的成功源，不突破成功基线保护策略 |
| §4「统一校验」 | 在 `/api/extract` 内直接逐个调用 `checkSource`，只返回不写库 | `/api/validate` 有 `singleValidating` 互斥锁（并发 409）且可写库 |
| §5.3 `lookupSimilarSources` | 复用 `listForFilter()` 轻量投影预筛，仅对命中行按 id 取 `source_json` | 避免全量解析 682 条源，抵消 PR #24 的性能下沉 |
| §4.2 同根域候选 | 在查库层补齐真正的注册主域匹配（`same_root_domain`）；0.7 仅作用于 `similar_url` / `similar_name` | 现有 `findSimilar.exact_root` 实为 `origin+pathname`，不覆盖跨子域（如 `www`↔`wap`） |
| §4.3「可由配置决定」 | 定为：同分优先库内复用，仅复用源未通过时现场提取胜出；仍同分并列展示 | 不引入配置项，避免静默随机 |
| §6 E2 GBK charset | 标记已实现并扩展到 onclick / JSON API 全路径，统一只附加一次 | `detectSearchForm` 原已处理表单路径 |
| §6 E5 模板入口 | 提取流程不再调用 `matchTemplate`；`useTemplate` 仅保留参数兼容；`templates.js` 保留作历史资料 | 统一以书源库为准 |

## 2. 后端模块与接口

- `tools/db/candidateLookup.js`：`lookupCandidateSources(store, url, { threshold = 0.7 })`。
  - **A 精确复用**：仅 `hostOf` 完全一致；排序为成功/`ENABLE` → 最近校验通过 → 规则完整度 → id，并列全列（上限 6）。
  - **B 相似框架**：仅成功源，轻量预筛（同根域 / 同 host / 名称相似 ≥0.7）后取完整书源跑 `findSimilar`，并补入 `same_root_domain`；以相似源为骨架，仅替换 `bookSourceUrl`（上限 5）。
- `tools/mvp/src/candidates.js`：`buildCandidates({ url, html, lookup, strategy, timeoutMs, maxCandidates })`。
  - `strategy`：`auto`（A+B+C）/ `extract`（仅 C）/ `library`（仅 A+B）；C **始终执行、跑完整链路**，与 A/B 共用 `fetch.js` 同根域 1 并发、≥1000ms、2MB 礼貌层。
  - 统一 `validateS0` + `checkSource`；S0 失败或校验异常转为结构化诊断，脏 URL 不进入请求；超 `maxCandidates` 的候选标记 `budget_exceeded`，不参与推荐。
  - 推荐顺序：`all_four_pass` → 通过环节数 → 结构化错误少 → 同分库内复用优先 → 仍同分并列展示（`recommended_ids`、`tied`）。
- `tools/web/server.js`：
  - `POST /api/extract`：返回 `candidates[]`、`selected`、`selected_reason`、`recommended_ids`、`tied`、`lookup_meta`、`strategy`，保留 `source` / `notes` / `s0` 兼容字段。
  - `POST /api/extract/retry`：按 `origin`（A/B/C）或 `source` 单条重新提取/重校验，不写库。
  - `POST /api/candidate-drafts`：`action=save|load|delete|list`，内存态草稿 TTL 6 小时，不写入 `sources/*.json` 或主导入文件。
- `tools/mvp/src/cli.js`：`--strategy auto|extract|library`，输出候选摘要（来源/结论/五列通过数/请求数/耗时）。

## 3. 前端交互（M2）

`tools/web/public/js/candidates.js` + `#s2-candidates-card`：

- 纵向候选卡片（可折叠/展开），推荐标记、五列状态、失败原因、请求数与耗时；
- 拖拽排序仅影响本次展示顺序（不持久化）；
- 从对比列表删除（不影响库记录）；从数据库删除（A/B 未受保护源，二次确认展示名称与地址，调用 `/api/library/delete`）；
- 单条重新提取（`/api/extract/retry`）；
- 字段差异视图（高亮候选间不同的契约字段）；
- 字段级「采用此值」→ 自动触发一次重新校验（不写库）；
- 多候选另存草稿 / 载入草稿 / 删除草稿。

## 4. 提取器增强（M3，E1–E5）

详见 `tools/mvp/README.md` 与离线 fixture `tools/mvp/test/fixtures/faloo/`（GBK 搜索页、详情页、免费+VIP 目录页、正文页）。

## 5. 回归与验证

- 新增单测：`candidates.test.js`、`candidateLookup.test.js`、`candidatesApi.test.js`、`falooFixture.test.js` 及 `extract.test.js` / `ui-regression.test.js` 增补。
- 浏览器双视口（390×844 / 1280×800）回归：多候选渲染、推荐标记、字段差异、草稿保存/载入、删除交互，零控制台报错、无横向溢出。
- 安全边界：不执行书源 JS、不放宽 `urlGuard` / 凭据头 / 响应体上限 / 沙箱策略；不改 `sources/*.json` 与 `reports/**`。
