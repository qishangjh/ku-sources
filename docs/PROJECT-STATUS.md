# 项目进度总览（2026-12-28）

> 仓库：`qishangjh/ku-sources`（原 `manga-sources`，已改名） ｜ 目标：面向小白的「书源傻瓜制作-校验-修改」工具 + 分类完成的可用书源库

## 一、一句话现状

已完成 **670 条最初书源的全量清洗/去重/分类/校验**、**仓库 67 条漫画源补测**、**对齐酷阅客户端的分层校验体系**，并做出 **Node.js 单条执行 MVP**（网页提取书源 → 酷阅口径校验 → 逐环节日志 → 可复制 AI prompt）与 **本地源库 Web 工具**；安全 P0 已通过 PR #1 合入 `main`（`fd57c4f`），后端事务/迁移/备份恢复/持久化任务升级已通过 PR #2 合并入 `main`（`backend-upgrade` 分支已完成历史使命），所有产物与报告已归档在本仓库。

## 二、已完成内容

| 阶段 | 内容 | 状态 | 关键数字 |
|---|---|---|---|
| 1. 书源清洗 | 对最初 670 条书源规范化、状态标签剥离、凭据脱敏、两级去重、9 类主分类 | ✅ | 670 = 656 + 3(根键) + 11(镜像)；状态标签 403 处；脱敏 0 残留 |
| 2. 仓库精简 | 删除报告/旧源/辅助脚本，仅保留 2 个校验脚本 + 总/书源/漫画源 3 个可行版 | ✅ | `all.json` 395、`books.json` 246、`manga.json` 67；备份分支 `backup/before-cleanup-20261227` |
| 3. 分级剔除清单 | 15 条结构失效 / 27 条重复 / 266 条状态禁用 / 81 条分类剔除，独立存档 | ✅ | `excluded-389.json` + 索引/报告 |
| 4. 校验体系重设计 | S0–S5 分层、8 verdict、3 态、11 行判定矩阵、「超时≠失效、软失败绝不自动禁用」 | ✅ | 详见 `docs/validation-design.md` |
| 5. 自包含在线引擎 | Python `scripts/validate_sources.py` + `validation/` 包，Gson 2.11.0 LENIENT、礼貌限频、TTL 缓存、策略指纹 | ✅ | 单根域 1 并发 ≥1000ms；QA 106/106 |
| 6. 670 全量在线探测 | 656 条真实探测（176 秒），含番茄小说专项 | ✅ | **历史快照**（PR #6 重跑前）：ENABLE 154 / REVIEW 399 / QUARANTINE 103；现行权威口径见 §4.2 与 `reports/670-validation-report.json`（223 / 269 / 164） |
| 7. 仓库漫画源补测 | `manga.json` 67 条全部探测（13 秒），含 31 条仓库独有源 | ✅ | ENABLE 26 / REVIEW 24 / QUARANTINE 17 |
| 8. 酷阅口径对齐 | 逐行参考 `qishangjh/CalibreMD3`（酷阅）`BookSourceCheckRepository.kt` 等 8 个文件，实现双分支 × 详情/目录/正文五列矩阵、10 组酷阅分组 | ✅ | 五列重测 326 秒；QA 107/107 + 9/9 |
| 9. 单条 MVP（Node.js） | `tools/mvp/`：网页提取草稿 → 单条书源校验 → 逐环节日志 → 可复制 AI prompt；cheerio + `node:vm` 沙箱 | ✅ | 晋江 `https://m.jjwxc.net/free` 实测：搜索/详情/目录/正文四端全通，发现 `@js:` 待客户端实测 |
| 10. Web 工具原型 | `/workspace/studio`（未入库，Vite+React+TS+FastAPI）：5 页向导、Agent 求助引导、diff 写回 | 🟡 本地已完成 | 不在本仓库，仅保留 MVP 核心与文档 |
| 11. 单条 MVP Web 界面（P0-1） | `tools/web/`：3 步向导接入 MVP 提取→校验→日志→prompt，内置客户端证据登记；零额外依赖、仅 127.0.0.1 | ✅ | 本地 mock 端到端 1/1 通过 |
| 12. 客户端实测证据闭环（P0-2） | `scripts/client_evidence.py` + `data/client-verifications.json`：绑定 `identity_key+rules_hash`，脱敏 fail-closed，`--confirm` 人工确认升级与追加审计 | ✅ | 离线 QA 6/6；软失败绝不自动禁用 |
| 13. 酷阅口径可行版候选与写回（P0-3） | `scripts/build_kuyue_sources.py`：按三态生成 all/books/manga 候选、字段级 diff、备份写回与 `--rollback`；默认 dry-run | ✅ | **历史快照**（PR #6 前）：候选 154 / 119 / 13 条；现行候选 223 / 162 / 14，`writeback_performed=false`，主导入文件未改写 |
| 14. 网页提取增强与规则修复（P1-4） | POST 多字段/隐藏字段、分页 `{{page}}`、JSON API 草稿、编码与候选选择器；修复 `rules.js` cheerio 1.x 集合判定与 `id.` 前缀偏移 | ✅ | 离线 QA 6/6；JSON 草稿按 REVIEW 处理 |
| 15. 契约校验回归修复（P1-6） | `validate_json.py` 修复 `--expected-type -1`，新增 `--allow-root-collisions` 对齐 `identity_key` 口径 | ✅ | 主文件与候选集 6/6 全部通过 |
| 16. 站点提取模板库首条（P2 预演） | `tools/mvp/src/templates.js`：晋江手机版实测模板，命中后从 URL 抓取即四端全通；`--template off` 可回退通用提取 | ✅ | 晋江 CLI + Web 全流程实测通过 |
| 17. 发现页 `@js:` 沙箱求值（P0 补强） | `jsSandbox.js` 补齐只读 `java.getElement(...).attr()` 等绑定，`check.js` 对发现页 `@js:` 字段在沙箱内求值；晋江模板 `enabledExplore=true` | ✅ | 晋江五列全通过、`valid / ENABLE`；沙箱事件 0 |
| 18. 全量书源已校验/未通过拆分 | `scripts/split_verified.py`：按 `identity_key` 去重，产出 `sources/verified.json`（223）与 `sources/not-passed.json`（575）+ 逐条诊断索引 | ✅ | 现行全量规范化去重源池 **656** 条（早期「798 条」为去重前旧口径）；契约校验与离线 QA 通过 |
| 19. 工具专用本地源库 | `tools/db/`（Node 内置 SQLite，默认只存不导出）：抓取入库、多选导出、校验全部、校验三天内未校验成功、导出已校验成功；成功自动记录当前时间点、规则变更失效 | ✅ | Web/CLI 晋江实测与离线 QA 通过 |
| 20. 安全 P0 加固（SSRF / 响应体流控 / JS 沙箱） | 统一 `urlGuard`（协议白名单、IPv4/IPv6 私网与元数据拒绝、DNS 预解析锁定防 Rebinding、逐跳重定向校验、跨源剥离凭据）、`fetch` 2MB 流式上限（压缩前后/不信任 Content-Length）、独立低权限 JS 沙箱进程（nobody 降权、最小 env、权限模型 + `--disallow-code-generation-from-strings` 阻断宿主构造器逃逸）；经 PR #1 合并入 `main` | ✅ | 安全回归 19 项；全量 80→100 项通过；报告见 `docs/security/P0-SECURITY-AUDIT.md` |
| 21. 后端升级（事务/迁移/备份/持久化任务/统一 API） | 三类数据边界（种子库只读、运行库 `.runtime/library.sqlite`、备份目录 `.runtime/backups`）；`withTransaction`（`BEGIN IMMEDIATE` + SAVEPOINT + BUSY 重试）与 `replaceGroupWithMerged` 原子化/幂等；版本化 Migration `001~003`（checksum 漂移拒绝、迁移前自动备份、失败回滚停止）；原生 `VACUUM INTO` 备份/校验/保留策略/二次确认恢复/失败保护原库；`JobManager` 持久化任务（状态机、取消/重试/并发上限/幂等键/重启恢复防重复写入、`merged` 中间态）；统一 API 信封、参数校验、2MB 体限制、`X-Request-Id`、`/api/v1` 别名、旧接口全兼容；CLI 新增迁移/备份/恢复/任务命令 | ✅ 已通过 PR #2 合并入 `main` | 新增 DB 15 项 + Web 5 项；全量基线 100/100（MVP 53 + DB 32 + Web 15），升级后 141/141，第二轮对齐后 149/149；见 `docs/backend/BACKEND-UPGRADE.md` |

## 三、书源资产清单

| 文件 | 条数 | 口径与用途 |
|---|---:|---|
| `sources/all.json` | 394 | **推荐总集**：启用且按旧可行版口径筛出的全量（含成人向与工具） |
| `sources/books.json` | 246 | **常规书源**：非漫画、非成人向、非工具，适合首次导入 |
| `sources/manga.json` | 67 | **漫画源**：`bookSourceType=2`，原实测 44 + 清洗包 35 去重合并 |
| `sources/full-670-normalized.json` | 656 | 最初 670 条清洗/去重/分类后的全量（含禁用源，供复核与再处理） |
| `sources/excluded-389.json` | 389 | 被清洗/剔除的分级集合（L0 结构失效 15 / L1 重复 27 / L2 状态禁用 266 / L3 分类剔除 81），每条带 `_excludeLevel`/`_excludeReason` |
| `sources/verified.json` | 223 | **已校验通过**：全量 656 条规范化去重源池中权威 `disposition == ENABLE`，可直接导入 |
| `sources/not-passed.json` | 575 | **未通过自动校验**：REVIEW 269 / QUARANTINE 164 / UNVALIDATED 142，复核清单（非失效删除清单），逐条诊断见 `reports/verified-split/index.json` |

> 三个主导入文件（`all/books/manga.json`）保持原样，不影响既有 KUreader 网络导入直链。扩展集合位于 `sources/` 但**不建议整批导入漫画阅读器**（混合类型）。

## 四、校验口径与实测数据

### 4.1 两套口径并存
- **权威判定**：`verdict`（8 类）+ `disposition`（ENABLE / REVIEW / QUARANTINE）+ 11 行判定矩阵；软失败（timeout / auth_required / needs_client_test / unknown）绝不自动禁用。
- **诊断标签**：酷阅五列矩阵（`search`/`discovery`/`info`/`toc`/`content`、`all_four_pass`）+ 10 组酷阅失效分组，仅作诊断，不进入启停判决。
- 历史状态标签降级为 `prior_tags`（仅排队优先级），不再一刀切禁用。

### 4.2 实测记录（真实时间）
| 记录 | 时间 | 结果 |
|---|---|---|
| 670 全量探测（PR #6 前历史快照） | 176 秒（17:18:55→17:21:51） | 656 条覆盖，ENABLE 154 / REVIEW 399 / QUARANTINE 103；**现行权威口径**：223 / 269 / 164（见 §4.3） |
| 漫画源补测 | 13 秒（17:35:09→17:35:22） | 67 条覆盖，ENABLE 26 / REVIEW 24 / QUARANTINE 17 |
| 酷阅五列重测 | 326 秒（18:25:56→18:31:22） | 656 批四端全通 5 条、67 批 5 条；ENABLE 131 / 25 |
| 晋江单源 MVP | 3.2 秒（19:29:08Z） | 搜索/详情/目录/正文通过，发现 `@js:` 待客户端实测，正文 2753 字 |
| 晋江从网页抓取全流程复测 | 3.6 秒（20:54 GMT+8） | `--url https://m.jjwxc.net/free` → 命中站点模板 → `enabledExplore=true`，发现页 `@js:` 在沙箱内求值并命中「桥头楼上」，搜索/发现/详情/目录/正文五列全通、正文 2753 字、`valid / ENABLE`、沙箱事件 0 |

离线回归：Python `unittest discover` **34/34**（该阶段快照；PR #8 新增凭据形态扫描器后现行为 **47/47**）、契约校验 6/6 保持通过；当前 Node 全量 `npm test` = **187/187**（`tools/mvp` 122 + `tools/db` 32 + `tools/web` 33，含实测找茬报告 P0/P1 回归 6 项）；根 `npm test` 可一键离线复跑。

> **现行口径与四套数据边界（2026-12-28 更新，以 `docs/MASTER-TASK-BOOK.md` §2.2 为准）**：`reports/670-validation-report.json` 为唯一权威判定，656 条 → ENABLE 223 / REVIEW 269 / QUARANTINE 164、`INTERNAL_ERROR 0`；`sources/verified.json` / `not-passed.json` = 223 / 575；主导入 `all/books/manga.json` = 394 / 246 / 67（旧可行版口径，未写回）；酷阅候选 223 / 162 / 14（`writeback_performed=false`）；Web 只读种子库 2338 条 / 424 成功（2027-01-01 导入 aoaostar/legado 去重后）。权威判定与用户可见数据口径尚未收敛，须用户决策后写回。

详见 `reports/` 与 `docs/PROJECT-STATUS.md` 同目录文档。

### 4.3 关键决策
1. **安全边界**：工具不执行不可信 `@js:`/`<js>` **联网**脚本；JS 脚本在独立低权限子进程中运行（nobody 降权、最小 env、只读白名单仅限 `tools/mvp`、禁用字符串生成代码与宿主构造器逃逸），网络访问只允许公网 http/https 且流式限制 2MB；`Jsoup.connect` 等宿主网络 API 仍拒绝。
2. **Python 礼貌层是唯一网络出口**：单根域 1 并发、≥1000ms 间隔、2MB 响应上限、gb18030 解码。
3. **脱敏 fail-closed**：PAT/Bearer/JWT/Cookie 全量掩码，结构主键与统计计数加入白名单，断言失败即阻断输出。
4. **平台选型**：开发最简 = Node.js + cheerio + `node:vm`；用户最方便 = 对话内直接用（发链接/JSON 即得日志 + 可复制 prompt），外部小白 = 双击桌面端。

## 五、未来要做

### 已完成（原 P0/P1 清单）
- ✅ 原 P0-1「把 MVP 接到网页界面」→ `tools/web/` 3 步向导（输入 → 预览/修改 → 日志/求助）。
- ✅ 原 P0-2「客户端实测证据闭环」→ `scripts/client_evidence.py` + Web 登记入口 + 审计日志。
- ✅ 原 P0-3「酷阅口径可行版」→ `scripts/build_kuyue_sources.py` 已产出候选与字段级 diff；**主导入文件按安全原则保留，待人工确认后执行 `--confirm-write`**。
- ✅ 原 P1-4「网页提取增强」→ POST/分页/JSON API/编码/候选选择器 + 中文原因。
- ✅ 原 P1-6「回归与兼容」→ `validate_json.py` 修复与全量契约校验通过。

### 下一阶段优先级建议
0. **P0 · 验收 Node 规则引擎模板解析对齐 PR（TASK-2026-12-28-03）**：分支 `node-template-parsing-alignment` 已对齐 `searchUrl`/`exploreUrl` 模板解析与请求前预检，656 条静态扫描 0 脏 URL；等待用户验收与授权合并。
1. **P0 · 人工确认候选集写回**：先复核 `reports/kuyue-candidates/diff.md`（223/162/14 条），确认后运行 `python3 scripts/build_kuyue_sources.py --confirm-write`，并保留备份以便回滚。
2. **P0 · 补交逐条酷阅五列报告**：当前仓库只有 `kuyue-retest-meta.json` 汇总，缺逐条五列明细；把 `/workspace/processed/kuyue-alignment/*/kuyue-report.json` 归档后以 `--kuyue-report` 重跑生成器，即可实现真正的「五列矩阵 + 三态」联合筛选（`all_four_pass` 仅诊断，不参与启停）。
3. **P1 · 校验历史与缓存新鲜度展示**：在 `tools/web/` 步骤 3 展示 `checked_at`/`expires_at`/`rules_hash`，规则变动即时标记「需重新校验」（Python `cache.py` 已有 TTL 与策略指纹，主要补 UI 与单条刷新入口）。
4. **P1 · 规则引擎路线选择（需决策）**：
   - **方案 A（推荐，低成本）**：继续完善现有 Node + cheerio + `node:vm` 引擎，补齐 JSONPath 与常见 `@js:` 只读绑定；不引入 JVM 依赖，保持零配置、可离线运行。
   - **方案 B（高保真）**：按 `docs/WEB-TOOL-DESIGN.md` 实现 Jsoup + Rhino JVM 引擎（8 个 Java 类 + 3 个 Maven jar），客户端一致性最高，但需 Java 运行时与较长开发周期。
5. **P2 · 桌面端打包与模板库**：用 Electron/Tauri 或单文件启动器封装 `tools/web/` + `tools/mvp/`，供不与 AI 对话的普通用户双击使用；再扩展站点提取模板库与可视化看板。

## 六、已知限制
- 「四端全通」仅 5+5 条属声明式解析器与脚本安全边界所致，**不等于**只有 5 条可用；仅依赖只读 DOM 绑定的 `@js:` 已可在沙箱内自动校验，含联网/客户端专有对象的 `@js:` 仍需客户端实测。
- `sources/all.json` 中番茄小说占位条目问题：`all.json` 当前 394 条（文档旧记 395 条已修正）；番茄小说与 L2 `identity_key` 重复的历史记录见 `reports/excluded-report.md`。
- 仓库缺少逐条酷阅五列报告（仅归档汇总 `kuyue-retest-meta.json`），因此当前候选集按权威三态报告生成，酷阅五列仅为诊断维度。
- 未做 100% 客户端等价（不嵌入 Rhino/Jsoup JVM 引擎）；若需要，可作为后续可选升级（见第五节方案 B）。
- 后端任务调度为单进程内并发控制（`maxConcurrent` 默认 2），多实例部署需外部选主；周期备份目前为拉取式接口/CLI，需宿主定时触发；备份仅本地存储且未加密；旧同步校验/合并接口仍同步等待任务完成（内部已走持久化 Job）。详见 `docs/backend/BACKEND-UPGRADE.md`「剩余风险」。

## 七、免责声明
1. 本仓库仅收录公开网络上流传的第三方书源规则与排查记录，不 hosting、不分发、不代言任何作品内容，也不保证第三方站点的合法性或版权状态。
2. 不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；请勿在调试时填入 Cookie/登录信息并提交到公开仓库。
3. 成人向站点规则仅作技术存档，不面向未成年人，请勿在受限环境或面向公众的场景分发。
4. 按「现状」提供，不提供在线可用性承诺或技术支持保证；站点随时可能改版、失效或变更访问策略。

## 2026-12-28 · Node 规则引擎生产升级（第一轮，Issue #4）

- 分支：`node-rules-engine-upgrade`（基线 `main@91d0356`，已合并 `main@3409802`），**PR #5 已验收通过并合并入 `main@e181cdf`**；Issue #4 内容已完成，需用户手动关闭（当前令牌无 issues 写权限）。
- 上游语义基准：`HapeLee/legado-with-MD3@0fa3bcb`（2026-12-28 切换）；酷阅（`qishangjh/CalibreMD3`）当前 `main` 快照与上游逐字节一致，校验基准以上游为准。
- 已完成：P0-1 `!n` 排除与 `class.x.N` 索引、P0-2 `return` 包装 ASI、P0-3 `jsLib`（2MiB payload / 256MB 堆、上游 `SharedJsScope` 语义、分阶段诊断）、P0-4 生产路径 `scriptProbe` 全面独立低权限进程（fail-closed，零 `sandbox_compat`）；P1-5 `@webjs:` 显式诊断、P1-6 六个高频 Java API、P1-7 `JAVA_API_UNSUPPORTED` 结构化诊断；P2-8 性能对照、P2-9 19 条真实语料离线回归、P2-10 三口径报告；PR #5 验收意见 B1–B4 修订完成。
- 实测：基线 100/100 → 升级后 134/134 → 验收修订后 **141/141 通过**（MVP 94 + DB 32 + Web 15）；POC 双引擎对照 **12/12 通过**；隔离脚本 median 152–159ms，同进程对照 0.42–0.67ms（仅对照，不作生产路径）。
- 文档：`docs/rules-engine/NODE-ENGINE-UPGRADE.md`、`docs/rules-engine/perf-2026-12-28.json`、`docs/rules-engine/THIRD-PARTY-NOTICES.md`、`docs/rules-engine/COMPATIBILITY-AUDIT.md`。

## 2026-12-28 · Python 权威校验引擎模板解析修复与报告重建（TASK-2026-12-28-02）

- 分支：`fix/validator-template-parsing`（基线 `main@e181cdf`），**PR #6 已验收并合并入 `main@46b2f3d`**；语义基准 `HapeLee/legado-with-MD3@0fa3bcb`，酷阅快照仅作对照。
- 修复：P0-1 `parse_search_url` 尾部 `,{...}` 选项块（多行/嵌套/`{{key}}`/单引号受限安全解析，非法选项剥离并给 `blocking_reason`）、`<a,b,c>` 分页括号与 `{{key}}`/`{{page}}`/`{{page-1}}`/`encodeURIComponent(key)` 替换；P0-2 `parse_explore_urls` 支持 JSON 数组 / `title::url` 多行 / 纯 URL 并展开分页括号与选项剥离；P0-3 `http_get` URL 预检 + `InvalidURL`/`UnicodeError` 结构化 `INVALID_URL`；P0-4 离线回归与全量静态扫描；P1-6 解析说明 `docs/validation/PARSER-FIX.md`；P1-7 跨引擎差异仅记录，未改 Node。
- 静态扫描：`sources/full-670-normalized.json` 656 条 `analyze_s2` + `parse_explore_urls` **0 异常、0 脏 URL**（修复前 187 条 `searchUrl` 尾部 `{{...}}` 选项、159 条 `::` 发现 URL、44 条 `<,` 发现 URL）。
- 测试：Python `python3 -m unittest discover -s scripts -p "test_*.py"` **34/34 通过**（原 22 + 新增 12）；Node `npm test` **141/141 通过**（未改 Node）；POC **12/12**。
- 受控重跑：`python3 scripts/validate_sources.py --input sources/full-670-normalized.json --out reports/670-validation-report.json --mode probe --workers 8 --timeout 8 --max-retries 1 --max-requests 700 --min-host-interval-ms 1000 --refresh`，耗时 **3m25.91s**（205.91s），`max_requests=700`，`audit.notes` 仅 S1 Gson skipped。
  - `INTERNAL_ERROR`：**146 → 0**；`unknown` 146 → 5；`valid` 154 → 223；`rule_mismatch` 77 → 142；`needs_client_test` 144 → 152；`timeout` 20 → 29；`unreachable` 59 → 44；`auth_required` 30 → 39；`invalid` 26 → 22。
  - 三态：ENABLE 154 → 223，REVIEW 399 → 269，QUARANTINE 103 → 164；判决/分类变化的 `identity_key` 共 **217** 条（主要 `unknown→valid` 55、`unknown→rule_mismatch` 52、`unknown→needs_client_test` 14）。
- 派生：`python3 scripts/split_verified.py` 重建 `sources/verified.json` **223** / `sources/not-passed.json` **575**；`validate_json.py` 223/223 通过；`build_kuyue_sources.py` 仅 dry-run，候选 223/162/14；`sources/all.json|books.json|manga.json` 未改。
- 备份：重跑前 `/workspace/backups/task-2026-12-28-02-20261228T092337Z/`；`split_verified.py` 自动备份 `reports/verified-split/backup-20261228T092743Z/`（两份内容 md5 完全相同的旧中间态快照 154/644 已于 2026-12-29 去重归档至 `/workspace/.backup-20261229T051405Z/reports/verified-split/backup-20261228T092743Z/`，可随时拷回；当前 `sources/verified.json` 223 / `not-passed.json` 575 未变）。

## 2026-12-28 · Node 规则引擎模板解析对齐（第二轮，TASK-2026-12-28-03）

- 分支：`node-template-parsing-alignment`（基线 `main@46b2f3d`，**已合并入 `main@8e6fb4c`**；该阶段记录中的「PR 保持 open」为当时快照，现已过时）；语义基准 `HapeLee/legado-with-MD3@0fa3bcb`。
- 修复：新增 `tools/mvp/src/templateParser.js` 统一 `searchUrl`/`exploreUrl` 模板解析；`rules.js` 的 `fillTemplate` 委托该模块；`check.js` 全分支经 `guardedHttpRequest`/`guardedHttpGet` 请求前预检。非法选项块不再静默回退 GET，改为 `TEMPLATE_UNRESOLVABLE`；支持 `<{{page}}>`/`<1>` 归一化、`encodeURIComponent(key)`、`{{(page-1)*22}}` 等 page 算术；`parseExploreUrls` 三种格式统一走 `resolveItem`。
- 真实语料对照（656 条，`fillTemplate(expandPageBrackets(...))` 口径）：可请求脏搜索 URL 21→**0**、脏发现 URL 53→**0**、受影响书源 38→**0**；结构化阻断 51 条；新增 8 项对齐测试（含 656 条静态扫描、12 条真实样本、fetch 打桩断言生产路径不传脏 URL）。
- 测试：Node `npm test` **149/149 通过**（MVP 102 + DB 32 + Web 15）；Python `unittest discover` **34/34**；POC 对照 **12/12**；敏感信息扫描干净。
- 文档：`docs/rules-engine/NODE-TEMPLATE-ALIGNMENT.md`（新增）、`docs/validation/PARSER-FIX.md` §4（更新差异状态）、本文档过时数字已修正。
- 未修改：`scripts/**`、`sources/**`、`reports/**`、`data/**`、`tools/mvp/src/{urlGuard,fetch,sandboxProcess,sandboxWorker,jsSandbox,scriptHttpWorker,jsRuntimeCore}.js`、`tools/web/**`、`tools/db/**`、`poc/rules-engine/**`。

## 2026-12-29 · 种子库替换飞卢与番茄书源

- 对象：`tools/db/data/library.sqlite`（仓库种子库，GitHub 随仓库分发；运行时副本 `.runtime/library.sqlite` 首次启动会从种子库复制）。
- 番茄小说（#4，`https://fanqienovel.com|0`）：**原地替换**为修复版——恢复 `sources/excluded-389.json` 中未脱敏、保留换行的原始 `jsLib`（781 行、0 处 `***`），保留原客户端校验结论 `valid / ENABLE`。
- 飞卢：删除两条重复的 `wap.faloo.com` 源（#134、#252），新增 `https://www.faloo.com` 源（#799，`飞卢小说网(www)`，正版书城），保留 `tongren.faloo.com` 同人站（#89）；新源经 Node 四链实测与 Python 权威引擎双通过，写入 `valid / ENABLE / all_four_pass=true` 及本次实测日志。
- 统计：种子库 **682 → 681 条**（成功 422 → 421：本地实测 59 → 60，客户端证据 309 → 307，复测异常 54 不变，未通过 260 不变）。
- 同步：更新 `tools/web/test/quality-baseline.test.js`、`report-fixes.test.js`、`serverPagination.test.js` 的数量断言，以及 `README.md` 统计数字；备份原种子库至 `/workspace/backups/seed-db-20261229-20261229T054420Z/`。

## 2026-12-29 · 失效源修复示范：#99 行轻小说（`s.sfacg.com`）

- 原状态：`rule_mismatch / QUARANTINE`（`SEARCH_EMPTY`），`ruleSearch.bookList` 依赖表单内表格序号 `tag.form@tag.table.-2@tag.ul`，无稳定 class token，权威引擎无法静态核验；`checkKeyWord` 缺失导致探针词 `abc123` 命中空结果页；`enabledCookieJar=false` 且 `loginUrl` 指向过期登录页，正文阶段被误判 `JS_UNOBSERVABLE`。
- 修复内容：`ruleSearch.bookList` 改为 `class.comic_cover@tag.ul`，补 `checkKeyWord: 我的`，启用 `enabledCookieJar`，清空过期 `loginUrl`，更新 `bookSourceComment`；`group_name` 清除过期失败标签。
- 双引擎验证：固化离线 fixture `tools/mvp/test/fixtures/sfacg/`（搜索/详情/目录/正文），Node `checkSource` 与 Python 权威引擎在离线四链均为 `valid / ENABLE / all_four_pass=true`；新增 `tools/mvp/test/sfacgRepair.test.js` 回归锚点。
- 在线结论：权威引擎搜索/详情/目录均通过；正文需站点阅读 Cookie（`sf_reading_book`），权威引擎按合规边界不注入 Cookie，故如实写入 `needs_client_test / REVIEW`（`COOKIE_REQUIRED_CLIENT_TEST`），不冒充成功基线。种子库总数 681、成功 421 不变，仅 #99 的 `source_json` 有变更；备份见 `/workspace/.backup-20261229T073818Z/library.sqlite`。

## 2026-12-29 · 失效源修复示范②：#382 星星小说2（`m.xiifan.com`）

- 原状态：`unknown / REVIEW`（`CONTENT_EMPTY` + 目录 `<js>` 不可静态判定），`ruleToc.chapterList` 为 `<js>` 正则脚本 + `$.[*]`，权威引擎无法静态求值；在线链路回退到详情页后正文 `id.chapterContent` 未命中。
- 修复内容：目录改为声明式 `class.bookshelf-list@tag.li@tag.a`（`chapterName: text`、`chapterUrl: href`），补 `ruleSearch.checkKeyWord: 我的`，更新 `bookSourceComment`，清除过期失败分组标签。
- 引擎语义修正：`scripts/validation/kuyue.py` 的 `_extract_first_href` 跳过 `javascript:` 等伪链接；`ruleBookInfo.tocUrl` 为空时按 Legado 语义回退到详情页 `bookUrl`，不再误取页面首个 `<a>`。新增 `scripts/test_kuyue_href.py` 回归锚点。
- 双引擎验证：固化离线 fixture `tools/mvp/test/fixtures/xiifan/`（搜索/详情/目录/正文），Node `checkSource` 与 Python 权威引擎离线五列均为 `valid / ENABLE / all_four_pass=true`；新增 `tools/mvp/test/xiifanRepair.test.js`。
- 在线结论：站点 POST 搜索端点间歇 502 / `READ_TIMEOUT`，按软失败纪律如实写入 `unknown / REVIEW`，不冒充成功基线。种子库总数 681、成功 421 不变，仅 #382 的 `source_json` 有变更；备份见 `/workspace/.backup-20261229T082003Z/library.sqlite`。

## 2026-12-29 · 主流平台覆盖盘点与失效源修复③：#6 创世中文（`chuangshi.qq.com`）

- 覆盖目标：种子库需包含所有主流小说平台可用源。盘点结果：番茄、七猫、飞卢、书旗、掌阅、晋江、纵横、塔读、话本、磨铁、网易云、百度、豆瓣阅读、云起/潇湘、猫耳与主流漫画平台均有可用源；**起点中文、创世中文、17K、刺猬猫、腾讯漫画全失效**，红袖添香、知乎盐选、微信读书、懒人听书缺失，列为后续补齐清单。
- 原状态：#6 创世中文 `unknown / REVIEW`（`PARTIAL_CHAIN`，仅目录失败）；旧 `ruleToc.chapterList=class.index_area@a`、`ruleBookInfo.tocUrl` 面向旧版页面；旧 `exploreUrl` 重定向首页，发现分支首条书误取站点导航链接。
- 修复内容：搜索补 `checkKeyWord: 我的`；发现改绑现行榜单页 `/rank/{id}`（`ruleExplore.bookList=@css:.book-simple`）；`ruleBookInfo` 改取 `og:novel:*` 元信息并清空 `tocUrl` 以回退详情页；目录改为声明式 `@css:ul.catalogue>li.catalogue-list@tag.a`；正文由旧 `div.bookreadercontent` 改为 `id.article@html`；更新 `bookSourceComment`。
- 引擎语义修正：`scripts/validation/kuyue.py` 的 `extract_first_book` 在 `bookUrl` 使用「祖先 class + 子 a」时，从 `bookList` 命中的首个列表项片段内取链接，避免整页回退到站点导航；`scripts/validate_sources.py` 的 S3 在默认词 `abc123` 返回 `HTTP_410` / `SEARCH_EMPTY` 时按 `checkKeyWord` 与常用中文词复核，避免误判站点失效。新增 `scripts/test_kuyue_href.py` 回归锚点。
- 双引擎验证：固化离线 fixture `tools/mvp/test/fixtures/chuangshi/`（搜索/榜单/详情/正文/目录 API），Node `checkSource` 与 Python 权威引擎离线及在线均 `valid / ENABLE / all_four_pass=true`；新增 `tools/mvp/test/chuangshiRepair.test.js`。
- 在线结论：Node 与 Python 权威引擎均 `valid / ENABLE`，已写回种子库；同步更新 Web 真实库基线测试与 README 统计。种子库总数 **681 不变**，成功 **421 → 422**，审核标记 153 不变。

## 2026-12-29 · 主流平台覆盖④：#7 17K 小说（`api.17k.com` / `www.17k.com` / `h5.17k.com`）

- 原状态：#7 17K 小说 `unknown / REVIEW`（`PARTIAL_CHAIN`，详情与目录失败）；旧 `ruleBookInfo.tocUrl` 指向 `api.17k.com/book/{id}/volumes`（读超时），旧 `ruleToc` 依赖不可静态求值的 `chapterUrl` JSON 模板，旧 `ruleContent` 指向已废弃的 `id.Context`（PC 章节页）。
- 修复内容：搜索/发现 API 保持可用，首条书 `bookUrl` 改绑 PC 详情页 `https://www.17k.com/book/{{$.id}}.html`；`ruleBookInfo.tocUrl=dt.read a@href` 从详情页取 `/list/{id}.html`；目录改声明式 `@css:dl.Volume>dd>a` + `@css:span.ellipsis@text`，`chapterUrl` 用 `href##^/chapter/##//h5.17k.com/chapter/##` 指向含完整正文的 H5 章节页；正文改 `id.Context@tag.article@html`；清理过期失败标签。
- 引擎语义修正：`scripts/validation/kuyue.py` 补齐 Legado JSON URL 模板 `{{$.id}}` 插值、`##regex##replacement##` 替换、组合选择器祖先片段定位、`dl/dt/dd` 等容器 token 定位、章节列表跳过 `javascript:` 伪链接；新增 3 项回归测试。`scripts/test_kuyue_href.py` 现 53 项 Python 单测。
- 双引擎验证：固化离线 fixture `tools/mvp/test/fixtures/17k/`（搜索/榜单/详情/目录/正文）与 `tools/mvp/test/17kRepair.test.js`；Node `checkSource` 与 Python 权威引擎离线及在线均 `valid / ENABLE / all_four_pass=true`。
- 入库与回库：Node `LibraryStore.updateSource(7)` + `recordValidation` 写回；种子库 **681 条不变**，成功 **422 → 423**，审核标记 153 不变；同步更新 Web 真实库基线断言与 README 统计。

## 2026-12-29 · Web UI 以上游 shadcn/ui（New York v4 · Blue）改造

- 上游依据：`github.com/shadcn-ui/ui` 的 `apps/v4/app/globals.css` 与 `apps/v4/registry/themes.ts`（blue），以及 `apps/v4/registry/new-york-v4/ui/` 下 button / badge / input / card / table / tabs / dialog / alert / progress 的 `data-slot` 与变体规范。
- 令牌层：新增 `tools/web/public/tokens.css`，落地 oklch 语义变量（light/dark 双模式 + Blue 主题 primary、chart-1..5、sidebar-*、radius、selection），并提供旧业务变量兼容别名；`style.css` 删除重复 `:root` 与 78 处硬编码颜色，全站改为语义令牌；混色统一用 `in oklab` 避免 Chromium 在 `in oklch` 中与白色插值产生色相漂移（粉红），并加 `color-scheme: light/dark` 修复深色原生控件。
- 组件对齐：Button（rounded-md / hover:primary 90% / destructive 实心 / focus-visible 3px ring）、Card、Badge（rounded-full）、Input、Tabs（line 底部 2px 指示条）、Table（muted/50 表头与行 hover）、Popover/Dialog/Sheet、Progress、Callout、Toast、Sidebar 均对齐上游；静态容器标注 `data-slot`，运行时由 `js/theme.js` 补齐组件级 `data-slot`（实测 138 处）。
- 主题切换：新增 `tools/web/public/js/theme.js`（light / dark / system 三态循环、localStorage 持久化、跟随系统变化监听），`index.html` 顶栏加入切换按钮与首屏防闪烁内联脚本，`server.js` 白名单放行 `tokens.css` 与 `js/theme.js`。
- 验证：新增 `tools/web/test/shadcn-theme.test.js` 4 项回归；无头 Chromium 截图复核浅色/深色两套主题无 JS 报错、无粉色漂移、深色复选框正常；全量门禁 Node 245/245、Python 53/53 通过；种子库 681 条与成功 423 不变。

## 2027-01-01 · 修复漫画源 #673 🍅番茄漫画(APP) 正文出图

- 原状态：种子库 #673 为手机客户端校验通过（`valid / ENABLE`），但正文实际不可用——`ruleContent` 走 `FQ_mgHtmlQuiet → FQ_mgText`，两条路径都依赖 CM 通道（`novelfm-hl.snssdk.com/novelfm/playerapi/full/mget/v1`）；实测该接口现返回 **HTTP 200 空 body**（`content-length: 0`），`JSON.parse('')` 抛错，最终抛「该章节暂无图片」。
- 修复内容：`jsLib` 补入番茄阅读 DH 通道（`FQ_DHP` / `FQ_DHU` / `FQ_hget` / `FQ_dhGet`，与番茄小说源同源）及 `FQ_mgDhPics`（解析 `picInfos[].picUrl` 去重）/ `FQ_mgImgs`（生成 `<img>` 标签）；`FQ_mgHtmlQuiet` 与 `FQ_mgHtml` 改为 **DH 优先、CM 回退**；更新 `bookSourceComment`。
- 实测（Rhino 1.9.3 + 真实网络）：搜索「非人哉」10 条、漫画频道发现 20 本、详情《我在精神病院学斩神》、目录 322 话、正文「预告」73 图 / 第 1 话 48 图 / 第 2 话 27 图；签名图片 URL 实测 `HTTP 200`、532,762 字节可下载。
- 入库：`tools/db/data/library.sqlite` #673 原地更新 `source_json` / `source_hash` / `notes`，保留原客户端校验结论；种子库 **681 条 / 成功 423 不变**。备份原种子库至 `/workspace/backups/seed-db-20270101-20270101T150829Z/`。
- 回归：新增 `tools/mvp/test/fanqieMangaRepair.test.js`（3 项：身份与 jsLib 完整性、DH 优先/CM 回退/双失败空串、picInfos 解析与 img 生成）；顺带修复 `tools/db/test/import-existing.test.js` 固定日期导致的时间敏感失败（改用当前时间戳）。`npm test` **249/249 通过**（MVP 160 + DB 35 + Web 54）。

## 2027-01-01 · 修复主流平台源 #77 起点中文（`m.qidian.com`）

- 原状态：#77 `unknown / REVIEW`（`PARTIAL_CHAIN`，发现 HTTP 403）；旧发现地址为 `/majax/rank/*` 需 `_csrfToken`（`cookie.getKey` 模板在双引擎无法取值）；搜索旧哈希类名（`_searchBookAuthor_otrkq_613` 等）已失效；`ruleBookInfo.tocUrl` 指向 `vipreader.qidian.com` ajax（现返回 202 WAF 挑战）；正文选择器 `class.read-content` 在移动端章节页不存在。
- 修复内容：发现改为移动端 SSR 榜单页（月票/畅销/阅读/书友/更新/签约/新书/新人 8 榜，`div.y-list__item` 声明式，不再依赖 majax/csrfToken）；搜索改结构化选择器（`tag.h2@text`、`tag.p.0/1/2/4`、`tag.img@data-src`），`bookUrl` 由 `/chapter/{bid}/0/` 映射到 `/book/{bid}/`；详情取 `og:novel:*`、`class.detail__summary__content@text`、`#details-menu` 目录地址；目录改用 `/book/{bid}/catalog/` 页（`div.y-list__item@tag.a`，声明式全量章节）；正文用 `@js:` 从章节页 `<script id="vite-plugin-ssr_pageContext">` 的 `chapterInfo.content` 提取，并兼容 Legado `result` 与 Node 沙箱 `java.getString` 两种入参。
- 双引擎验证：Node `checkSource(scriptProbe:true)` 在线 **valid / ENABLE / all_four_pass=true**（搜索 20 条、发现 20 本、详情、目录 391 章、正文 3702 字）；Python 权威引擎 `--mode kuyue` **valid / ENABLE**（search/discovery/info/toc passed，content `JS_RUNTIME_REQUIRED` 按脚本源如实标记）。新增离线 fixture `tools/mvp/test/fixtures/qidian/`（搜索项/榜单项/详情/目录/章节）与 `tools/mvp/test/qidianRepair.test.js`（6 项）。
- 入库：种子库 #77 原地更新（`起点中文`，正版书城，清理失败标签），写入 Node 实测日志；总数 **681 不变**，成功 **423 → 424**（本地实测 62 → 63），审核标记 153 不变；同步更新 Web 真实库基线测试与 README 统计。备份原种子库至 `/workspace/backups/seed-db-20270101-qidian-20270101T152006Z/`。

## 2027-01-01 · 清理重复起点源 #794（`https://m.qidian.com#正版发现`）

- 原因：与 #77 起点中文同规则同站点，仅以 `#正版发现` 后缀区分身份；#77 修复后 #794 仍为 `unknown / REVIEW`（未通过:反爬拦截），属历史重复项。
- 处理：从种子库删除 #794；种子库总数 **681 → 680**，成功 **424 不变**，未通过 **257 → 256**；同步更新 Web 真实库基线断言与 README 统计。备份原种子库至 `/workspace/backups/seed-db-20270101-rm794-20270101T152723Z/`。

## 2027-01-01 · 导入 aoaostar/legado 书源（去重后 1658 条）

- 来源：`https://github.com/aoaostar/legado` 的 `sources/b778fe6b.json`（全量书源 3907 条，2027-01-01 同步）。
- 去重与过滤口径：① 丢弃 1 条结构不合法；② 按 `identity_key`（bookSourceUrl|type）对种子库与导入集去重（1129 条）；③ 按归一化根 URL（去 `#` 后缀与尾斜杠）+ type 对种子库与导入集去重（1075 条）；④ 同 host + 同名去重（17 条）；⑤ 命中明文凭据脱敏断言 27 条跳过（不入库、不落明文）。最终新增 **1658 条**（type 0: 1566 / 1: 24 / 2: 54 / 3: 14）。
- 入库：`origin=import:aoaostar-legado`，`notes=导入自 aoaostar/legado 全量书源 b778fe6b.json（2027-01-01，已去重）`，保留原 `bookSourceGroup`；未做在线校验，`verdict/disposition` 为空（未校验），不冒充成功基线。
- 结果：种子库 **680 → 2338 条**，成功 **424 不变**，未通过 **256 → 1914**；同步更新 Web 真实库基线断言与 README 统计。备份原种子库至 `/workspace/backups/seed-db-20270101-aoaostar-20270101T153523Z/`。

## 2027-01-01 · README 全量同步至最新主线

- README 同步至 `main@a0546de` 口径：移除已退出的站点模板流程，补齐 PR #29 的 A/B/C 候选池与纵向对比编辑（含 E1–E5、新接口与 CLI `--strategy`）；更新源库统计、审核标记、近期主流平台源修复与 `aoaostar/legado` 批量导入记录。
- 统计口径统一：种子库 **2338 = 424 校验成功 + 256 历史未通过 + 1658 新导入未在线校验**（此前「未通过 1914」为含未校验源的统称，非全部已判定失败）；审核标记 **151** 条；门禁基线 **Node 255/255**（MVP 166 + DB 35 + Web 54）、**Python 53/53**、契约校验 **223/223**。
- 本机运行库 `.runtime/library.sqlite` 由旧版 682 / 422 刷新为最新种子库 2338 / 424（schema_version 3），旧库已备份至 `/workspace/backups/runtime-db-20270101T154757Z/`。

## 2027-01-02 · 修复番茄小说 #4 发现规则（及 #673 番茄漫画失效发现入口）

- 问题：`#4` 的发现榜单/频道入口经 `FQ_pickBooks` / `FQ_tabBooks` 调用的 `bookmall/cell/change/v1` 与 `bookmall/tab/v` 接口参数已失效——`cat/algo/tab_type/offset` 均被忽略，20 个榜单分类入口与 4 个频道入口全部返回同一批 16 本书且翻页为空；`#673` 的 `t=manga&tt=9` 同样返回小说而非漫画。
- 修复（#4）：`exploreUrl` 改为 5 个 fanqiesdk 榜单（`rank_list/v2`，`side_type=10/11/12/13/15`）+ 15 个 fanqiesdk 分类（`new_category/book_list/v1`，按分类分别取 `gender=0/1`），URL 使用 `{{(page-1)*N}}` 翻页；`ruleExplore` 改为声明式 JSONPath：`bookList=$.data.result||$.data.data`、`name=$.book_name`、`author=$.author`、`intro=$.abstract`、`coverUrl=$.thumb_url`、`kind=$.category`、`bookUrl=https://fanqienovel.com/page/{{$.book_id}}#{{$.book_id}}`。
- 修复（#673）：未找到可用的番茄漫画发现接口，关闭发现入口（`enabledExplore=false`、清空 `exploreUrl`/`ruleExplore.bookList`），保留搜索/详情/目录/正文（客户端成功基线保留）。
- 引擎增强：Node `jsonPath.js` 与 Python `validation/probe.py` 的 JSONPath 解析支持 Legado 语义的 `||` 备选路径（空结果继续尝试下一候选）；新增两端单测。
- 验证：Node 引擎 20/20 发现入口解析通过、翻页前后首本不同；Python `--mode kuyue` 校验 #4 为 `valid / ENABLE`（discovery passed）；`npm test` **256/256**（MVP 167 + DB 35 + Web 54）、Python `unittest discover` **54/54**。
- 入库：运行库 `.runtime/library.sqlite` #4 与 #673 已更新（保持 `valid / ENABLE`），备份于 `/workspace/backups/runtime-db-20270101T165901Z/`；种子库待确认后写回。

## 2027-01-02 · 1658 条新源在线校验、删除网站失效源并写回种子库

- 对 aoaostar/legado 导入的 1658 条未校验源完成在线校验（Node CLI，8/10 并发）：新增 `valid / ENABLE` **140** 条，`invalid` 473、`rule_mismatch` 486、`unknown` 457、`needs_client_test` 102。
- 删除带 `未通过:网站失效` 标签的 **570** 条（全部为新增源、无成功基线）→ 运行库总数 **2338 → 1768**，成功 **424 → 564**。
- 种子库由运行库 `VACUUM INTO` 重新生成（清空 `backup_records`，`integrity_check=ok`）：**1768 条 / 成功 564**（local 203 / client 307 / diagnostic 54），审核标记 151 条；原种子库备份至 `/workspace/backups/seed-db-20270102-full-20270101T171031Z/`。
- 同步 Web 真实库基线测试断言（1768 / 564 / 203 / 510 / 分页 36 页）与 README 统计；`npm test` **256/256**、Python `unittest discover` **54/54**。

## 2027-01-02 · 礼貌层并发/超时修复与 S0 失败不再受成功基线保护

- **问题 1**：`fetch.js` 超时定时器在取得同域锁之前启动，同域排队会消耗自身超时（健康站点 300ms × 同域并发 3 × 超时 1500ms，第 2/3 个被误判 `REQUEST_ABORTED`）。修复：超时定时器移到取得同域锁并等满间隔之后启动。
- **问题 2**：403/429/503 重试与重定向绕过了「同域 1 并发 + ≥1000ms 间隔」（实测 403 重试间隔 405ms，跨域重定向不锁目标域）。修复：新增 `withHostSlot(host, fn)` 统一封装「取锁→等满间隔→发包→记录完成时间→释放锁」，重定向每一跳与每次重试都走该槽位；`hostLocks` 释放后立即删除、`hostLast` 独立存储并带 TTL 清理。
- **问题 3**：`store.recordValidation` 的成功基线保护未区分 S0 确定性失败，564 条 `valid+ENABLE` 中有 10 条 S0 不通过（7 条 `bookSourceUrl` 非 http(s)、2 条缺必需规则键、1 条「书库」）。修复：`isS0Failure()` 命中 `CONTRACT_INVALID`/`s0_errors` 时无视 `preserveSuccess` 直接写 `invalid / QUARANTINE`；`replaceGroupWithMerged` 的基线保护同样要求 `validateS0(source)` 通过。
- 清理：运行库中 10 条 S0 失败的成功源已降级为 `invalid / QUARANTINE`（分组追加 `未通过:CONTRACT_INVALID`，清除成功时间），成功 564 → **554**（local 203 / client 297 / diagnostic 54）；种子库由运行库 `VACUUM INTO` 重建（1768 条 / 成功 554 / invalid 487），同步测试断言与 README 统计。
- 新增回归：`fetch.test.js` 4 项（排队不消耗超时、403 重试间隔、跨域重定向同域锁、hostLocks 清理）、`store.test.js` 1 项（S0 失败不受保护 + 合并路径校验）。

## 2027-01-02 · 搜索失败严格口径、去掉旧基线并清理受影响成功源

- 背景：KUreader 导出的 171 条校验不通过源中，46 条在我库 `stage.search.status='failed'` 却因发现分支通过仍判 `valid/ENABLE`；另有 54 条 legacy/受保护旧基线未经本地实测。确认引擎判定口径比客户端宽松。
- 引擎（`tools/mvp/src/check.js`）：`allFourPass` 改为要求 `search passed`（仅当搜索入口 `not_applicable` 时才由发现分支作主分支）；搜索分支失败时硬失败（规则未命中/空结果/HTTP 异常）判 `rule_mismatch / QUARANTINE`，反爬/限流/超时/连接类软失败判 `unknown / REVIEW`（不自动禁用）。同步更新 `putGetCompat` 测试期望。
- 数据清理：54 条旧基线（legacy/diagnostic）按最近一次校验结果降级（`needs_client_test` 15 / `unknown` 35 / `rule_mismatch` 4）；53 条「搜索失败仍通过」的本地成功源按新口径在线复测并写回（`rule_mismatch` 26、`unknown` 15、`needs_client_test` 1、搜索恢复 `valid` 11）。成功 **554 → 458**（local 161 / client 297 / diagnostic 0），总数 1768 不变；种子库由运行库 `VACUUM INTO` 重建。
- 同步 Web 测试断言（458 / 161 / diagnostic 0 / 导出 458）与 README 统计；`npm test` **261/261**、Python **54/54**。
- 备份：运行库 `/workspace/backups/runtime-db-strict-20270102T030850Z/`。

## 2027-01-02 · 客户端标签清理与性能优化（keep-alive / 沙箱常驻 worker / API 记忆化）

- 客户端标签清理：297 条 `client:bookSource.json` 客户端标签成功源全部按当前引擎重新在线校验并写回（85 `valid/ENABLE` 转本地实测成功、51 `rule_mismatch`、74 `needs_client_test`、87 `unknown`），`successful_client` 归零；成功 **458 → 246**（local 246 / client 0 / diagnostic 0），种子库由运行库 `VACUUM INTO` 重建。备份 `/workspace/backups/runtime-db-clientclean-20270102T031622Z/`。
- 礼貌层 keep-alive：`fetch.js` 按 host 复用 `http.Agent`/`https.Agent`（`keepAlive:true, maxSockets:1`），同域多请求不再重复 TCP/TLS 握手；新增连接复用测试（同 host 两次请求仅 1 次 connection）。
- 沙箱常驻 worker：`sandboxWorker.js` 支持 `--resident` NDJSON 协议，`sandboxProcess.js` 异步求值改为常驻低权限 worker 池（默认 4，最多 8，空闲 60s 回收，超时/资源超限杀进程重建，SIGXCPU/SIGKILL 归类 `JS_SANDBOX_TIMEOUT`，OOM/SIGABRT 归类 `JS_SANDBOX_RESOURCE_LIMIT`），每次求值仍新建 vm context。
- API 记忆化与信封瘦身：`store` 新增写事务提交即递增的 `dataVersion()`；`/api/library` 分页/筛选、`/ids`、`/options`、`/groups`、`/stats` 按版本号记忆化（上限 200 条）；`/api/v1` 只返回统一信封，不再复制 data 顶层旧版字段（旧 `/api` 保持兼容）。
- 测试：`npm test` **263/263**（MVP 172 + DB 36 + Web 55）、Python **54/54**；同步 README 统计与测试断言。

## 2027-01-02 · 修复看漫画发现/目录规则与漫画源诊断

- 漫画源（type=2）共 90 条，修复前仅 7 条 `valid/ENABLE`；scriptProbe 全量复测后 9 条通过。
- 修复 #223/#695 看漫画 M：`ruleToc.chapterList` 原为 `-$.data.[*]`（`-` 前缀 + `.[` 写法无法解析）→ 改为 `$.data`。
- 引擎补齐：`check.js` JSON 目录解析支持 `ruleToc.chapterUrl` 的 `{{$.field}}` 模板展开（`chapter_newid`）；正文阶段支持 `JSONPath 前缀 + @js:` 时先把前缀结果作为 `result` 传入脚本；`jsRuntimeCore.js` 尾表达式提取不再把箭头函数 `=>` 误判为赋值。
- 结果：#223/#695 复测 `valid/ENABLE`，成功 **246 → 248**（local 248 / client 0）；种子库 `VACUUM INTO` 重建。备份 `/workspace/backups/runtime-db-manga-20270102T062331Z/`。
- 其余漫画源诊断：腾讯漫画 #72/#795 正文解密规则失效（新章节页无 `data:`/`picture` 结构，图片走异步加载）；极速漫画 #296、动漫之家 #691、漫画人 #693 正文 `eval(...)` 解密匹配失效（目录去掉前导 `-` 后可解析）；快看 #278/#671 脚本/客户端运行时依赖；知音漫客 #327 站点连接失败；包子 #674/#692 站点 502/不可达；搜索失效类需逐站重写选择器。

## 2027-01-02 · 修复「仅搜索失效」书源（引擎对齐 checkKeyWord + 空结果判定修正）

- 范围：全库 44 条「详情/目录/正文通过、仅搜索失败」源（漫画源中无此类）。
- 引擎改进（`tools/mvp/src/check.js`）：
  - 对齐客户端：`ruleSearch.checkKeyWord` 优先作为首个搜索探测词（`probeKeys = [checkKeyWord, ...PROBE_KEYS]`），解决「我的/小说」在部分站点无结果被误判。
  - 空结果判定延后到 `extractFirstBook` 失败之后：结果页侧栏/推荐位常含「没有找到」等文案，解析前判定会把有结果的页面误判为 `EMPTY_SEARCH_RESULT` 并换词（#526/#527 因换词带 Cookie 后被站点重定向首页）。
- 规则修复 24 条（运行库已写回并复测 `valid/ENABLE`）：
  - 清理无副作用 cookie 脚本前缀：`#95/#101/#1762/#206/#190`；
  - 补 `ruleSearch.checkKeyWord`：`#526/#527/#559/#190/#101`；去掉错误 `charset`：`#554`（恢复 GBK）；
  - 表格型站点（JIEQI）`tbody@tr!0` → `class.grid@tr!0` / `id.author@tr!0`：`#815/#1146/#1288/#1300/#2454`；
  - 搜索列表新结构：`#805`（`class.item`）、`#1884`（`class.bookbox`）、`#1149/#1392`（`class.info`，域名迁移 `ixs7.com` / `88xiaoshuo.net`）；
  - 搜索入口/参数迁移：`#249`（POST `/sosoa6be2.html`）、`#1181`（`/searcha6.html?searchkey=`）；
  - 无需改规则（引擎修复/站点恢复）：`#83/#90/#554/#579/#603/#1508`。
- 结果：成功 **248 → 272**（local 272 / client 0），总数 1768 不变；种子库 `VACUUM INTO` 重建，审核标记 151 → 149。
- 未修 20 条：站点搜索关闭/返回首页（`#520/#1327/#1896/#1944`）、站点禁止搜索（`#1184`）、JS 签名/模板接口（`#375/#1578/#1518`）、搜索 404/迁移后无搜索入口（`#108/#1807/#1833/#1561/#1380/#1594/#1078` 等）、站点超时（`#579/#1678`）、验证码/CF 挑战（`#1649/#2091`）。
- 新增回归：`tools/mvp/test/searchProbe.test.js` 3 项（checkKeyWord 优先、结果页含侧栏文案不误判空结果、真空结果仍判 EMPTY_SEARCH_RESULT）。
- 测试：`npm test` **266/266**（MVP 175 + DB 36 + Web 55）、Python **54/54**。

## 2027-01-02 · 新增书源修复经验笔记

- 新增 `docs/REPAIR-NOTES.md`：沉淀修复标准流程、引擎口径经验（checkKeyWord、空结果判定时机、搜索严格口径、JSONPath/模板/尾表达式、礼貌层与性能）、站点案例库（飞卢/番茄/起点/看漫画/表格站/编码/域名迁移等）、常见坑与排查技巧、未修清单与引擎/工具链迭代建议、修复检查清单。
- README 目录说明补充 `REPAIR-NOTES.md` 入口。

## 2027-01-02 · 效率优化二轮（列表缓存/摘要解析/v1 前端/jsLib 缓存/并发上限）

- **Web/DB 读路径**：
  - `/api/library` 分页缓存键去掉 `page`，按 `scope/days/sort/filters` 缓存 scoped 与 matched 全量结果，翻页只切片；筛选变化复用 scoped 缓存（实测翻页 100ms → 4ms，筛选切换 24–52ms）。
  - `store.listForFilter({ summary: true })`：SQLite `json_extract` 提取 report 摘要字段（verdict/disposition/error_kind/all_four_pass/failed_stages/kuyue_groups/baseline_protected/stage_matrix 等），不再对 1768 条全量 `JSON.parse` 大 `report_json`；`/api/library` 分页、`/ids`、`/options` 使用摘要模式。
  - `/api/library/ids` 与分页共享 `matched` 缓存。
  - 前端 `utils.js` 的 `api()` 统一走 `/api/v1` 并解包统一信封（响应 110KB → 55KB），旧 `/api` 保持兼容。
- **校验/沙箱**：
  - 常驻沙箱 worker 按 sha1 hash 缓存 jsLib：同一 worker 仅首次传输（1.4MB），后续只传 hash；实测含 1.4MB jsLib 脚本求值 26ms → 5.4ms/次。
  - 常驻 worker 池默认 4 → 8（上限 16，`KU_SANDBOX_WORKERS` 可覆盖）。
  - CLI `validate --workers` 上限 10 → 24（跨域源批量校验可继续提速）。
- **测试**：新增 `sandboxJsLibCache.test.js` 2 项、`store.test.js` 摘要一致性 1 项、`serverPagination.test.js` 分页缓存与前端 v1 断言 2 项；`npm test` **271/271**（MVP 177 + DB 37 + Web 57）、Python **54/54**。

## 2027-01-02 · P1 修复与 SQL 读写优化（jsLib 缓存一致性 / memo 清理 / 语句缓存）

- **P1 修复**：
  - 常驻沙箱 worker 与父进程的 jsLib 缓存统一为容量 4 的 LRU 并同序淘汰；worker 未命中时显式返回 `jsLibMiss`，父进程重发完整 jsLib 重试一次，避免静默在无 jsLib 环境下求值。
  - `memoLibrary` 按数据版本整表清理旧条目（不再按 `version|key` 累积），写入触发版本递增后释放旧版本全量缓存，修复内存随写次数线性增长。
  - `/api/library/reorder` 响应不再回传全量书源 brief（前端保存后自行 `refreshLib()`），响应由 ~1.4MB 降至仅重排统计；`dedupe`/`update` 改用 `listForFilter({ summary: true, withSource: true })` 窄投影，`merge-client` 改用 `listLite()`。
- **SQL/DB 优化**：
  - `store` 增加 `_prepare` 语句缓存；连接初始化补充 `busy_timeout/foreign_keys/temp_store=MEMORY`，并启用 `mmap_size=256MB` 减少页拷贝。
  - `reorder` 子集重排改为增量更新未命中行；删除改为分块 `WHERE id IN (...)` 批量执行；`stats`/`groupStats` 下推到 SQL 聚合；`applyClientValidation` 批量预取窄行（id/分组/source_json/source_hash），不再逐条 `SELECT *` 解析大 `report_json`。
  - `jobs` 全部查询/更新改用预编译语句，`progress.recent` 紧凑化（仅保留表格实时渲染字段），合并 current_item 与 progress_json 写入为单条 UPDATE。
  - MVP `check.js` 的详情/目录/正文页 DOM 按需解析一次并通过 `getDoc` 复用，`evalField`/行级提取共享当前 cheerio 实例；`fetch.js` 调整并发连接上限判定。
- **测试**：新增 `rulesDocReuse.test.js` 3 项、`memoCache.test.js` 1 项、`store.test.js` 2 项、`jobs.test.js` 1 项、`sandboxJsLibCache.test.js` 1 项、`server.test.js` 1 项；`npm test` **280/280**（MVP 181 + DB 41 + Web 58）。

## 2027-01-02 · 写后首读增量补丁（列表缓存不整表重建）

- **store 变更日志**：`withTransaction` 顶层提交时记录本事务触碰的书源 id（`_noteChange` / `_noteFullChange`），新增 `changesSince(version)`；历史裁剪、未记录变更（如分组目录操作）或重排等结构变化返回 `null` 表示需整体失效。
- **服务端增量补丁**：`memoLibrary` 在版本变化时优先调用 `patchLibraryCache`——仅对受影响 id 重新 `store.get` + `briefItem`，就地替换/删除/追加到已缓存的 `lib|scoped|*` 列表（支持 manual / id 排序，并按 scope 重新套用旧口径过滤），其余 matched/meta/stats/groups 派生缓存按需重算；超过 30 个 id、非稳定排序或 `changesSince` 返回 `null` 时回退整表清空。
- **实测**（1768 条种子库，单条更新后首读 `/api/library?page=1&pageSize=50`）：中位 **32.3ms → 10.4ms**，p90 **34.2ms → 15.9ms**；批量校验逐条写库期间轮询不再每次全表 `json_extract` 与重建 1768 条 brief。
- **测试**：新增 `store.test.js` 变更日志 1 项、`memoCache.test.js` 增量补丁 1 项；修正 `report-fixes.test.js` 的 README 基线断言；`npm test` **282/282**（MVP 181 + DB 42 + Web 59）。

## 2027-01-02 · 合并手机客户端校验结果（`bookSource (2).json`，129 条）

- **匹配**：129 条客户端导出全部按 `identity_key` 命中，且均为库中 `needs_client_test` 源（与现有 272 条成功源无交集，不触碰成功基线）；客户端分组全部带失效标签：网站失效 53、js失效 36、发现失效 18、搜索失效 14、发现目录失效 3、搜索目录失效 2、搜索正文失效 2、发现正文失效 1。
- **写回运行库**：129 条由 `needs_client_test / REVIEW` 更新为 `unknown / REVIEW`，`report_json` 记录客户端结果与失败标签（`error_kind` 为对应失效标签），分组追加 `未通过:<原因>`，同步清理源 JSON 与分组里的历史客户端失效标签；成功数 272（local 272）不变。
- **口径变化**：`needs_client_test` 218 → 89、`unknown` 486 → 615；总数 1768、成功 272、未通过 1496 不变。
- **种子库**：由运行库 `VACUUM INTO` 重建并清空 `backup_records`（`integrity_check=ok`）；旧种子库备份 `/workspace/backups/seed-db-merge-client-20270102T110517Z/library.sqlite`，运行库自动备份 `.runtime/backups/backup-20270102110449522-auto-pre-apply-client-validation-270a2c.sqlite`。
- **测试**：`npm test` **282/282**（MVP 181 + DB 42 + Web 59）全部通过。
