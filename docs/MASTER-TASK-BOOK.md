# ku-sources 总任务项目书（Master Task Book）

> 版本：**v2.13（唯一常驻交接文档 · 五类专家分册 · 双引擎缺口修复 · 三条失效源迭代闭环 · 旧源零删除硬约束）** ｜ 编制日期：2026-12-28 ｜ 基线：`main@e4e711b`（PR #14 已合并）
> 编制角色：总工程师（Chief Engineer）｜ 适用对象：**所有专业工程师、验收复核专家、总工程师、项目决策人**
> 共享位置：资料库 [总任务项目书-ku-sources.md](https://www.workbuddy.ai/space/d/8NhNx5wn6UFkKOPvCRphun)（全员可见，可直接作为交接与迭代的唯一入口；链接保持不变，后续版本原地更新）
> 与历史文档的关系：本文在 v1.0《总项目书》全部内容基础上升级为**任务交接与迭代优化总纲**；历史项目书、任务书与验收意见已备份归档（见 §4.3），工作区与仓库仅保留本文为**唯一常驻权威交接文档**，后续所有迭代均原地更新本文。
> 重要边界：本文是**总账与交接基准，不是可直接执行的单阶段任务书**。任何开发阶段仍须按「分析 → 用户决策 → 单一 20 节任务书 → 用户下发 → 串行开发 → 串行验收 → 授权合并」执行。

---

## 〇、全员速读卡（Start Here · 3 分钟）

### 0.1 一句话定位

面向小白的「书源傻瓜制作 · 校验 · 修改」本地工具，以及一套分类完成、口径清晰、可复查的可用书源库。

### 0.2 当前交接快照

| 维度 | 当前值 |
|---|---|
| 默认分支 | `main@e4e711b`（PR #1–#3、#5–#14 全部已合并） |
| 开放 PR / Issue / 进行中开发 | **无 / 无 / 无**；所有阶段分支均已合并，无待验收 PR |
| 回归基线 | Node `npm test` **173/173**（MVP 121 + DB 32 + Web 19 + 模板对齐 1）；Python `unittest discover` **47/47**；POC 双引擎对照 **12/12**；契约 **223/223** |
| 唯一权威判定 | `reports/670-validation-report.json`：656 条，`ENABLE 223 / REVIEW 269 / QUARANTINE 164`，`INTERNAL_ERROR 0` |
| 语义基准 | `HapeLee/legado-with-MD3@0fa3bcb`；酷阅当前快照与上游逐字节一致 |
| 未修复 P0 | **0**（SEC-01 已核实为真实但已过期的用户会话凭据并 P0 上报，用户选择「仅提交扫描门禁」，脱敏待书面授权；扫描命中 1 处） |
| 总体检测结论 | **三项检测发现 + AI-01 已全部处置**：SEC-01 扫描门禁已合并、DOC-01 口径纠偏已合并、ENV-01 路径说明已写入 README、AI-01 脱敏加固 + prompt 深度优化已合并，详见 §10 与 §11.7 |
| 下一阶段 | **全部工程槽位已串行跑通**；DEC-01 原写回方案与 TASK-D 均已否决（ADR-06 旧源零删除硬约束）；当前无待用户决策项、无在编开发者 |

### 0.3 五类专家入口（按角色领取任务书分册）

| 你是 | 从这里开始 | 交付什么 |
|---|---|---|
| **安全专家（EX-SEC）** | §0.4 红线 → §10.2 SEC-01 → §11.4 `PACK-SEC` | 凭据脱敏、脱敏 fail-closed 标准与静态扫描门禁 |
| **后端专家（EX-BE）** | §2 数据口径 → §3 写权限矩阵 → §11.4 `PACK-BE` | 写回与种子库同步、后端 API 契约、Python 流水线与文档口径 |
| **规则专家（EX-RULE）** | §2.3 规则特征 → §4.2 避坑卡 → §11.4 `PACK-RULE` | Node 规则引擎兼容性补强与规则侧诊断 |
| **前端专家（EX-FE）** | §3.2 前后端边界 → §11.4 `PACK-FE` | 持久化任务/备份恢复 UI、新鲜度与单条刷新 |
| **AI 专家（EX-AI）** | §3.2 AI 模块职责 → §10.2 AI-01 → §11.4 `PACK-AI` | **脱敏加固 + prompt 深度优化**、Agent 回流契约与客户端证据闭环 |
| **验收 / 提出优化 / 决策人** | §6.4 验收清单、§7 优化机制、§11.6 快速分配指令 | 独立验收意见、带证据优化单、阶段点名与合并授权 |

> 总工程师（EX-C）负责分析与任务书编制，验收由总工程师从五类专家中指派**非本阶段开发人**执行，均不单列开发分册。

### 0.4 交接红线（任何阶段、任何专家均不可越）

1. **串行铁律**：串行开发 → 串行验收 → 串行合并；五类专家可预先分册准备，但同一时间只允许一名工程师持有效任务书负责当前阶段，必须从最新 `main` 建独立分支，验收通过后经用户明确授权才可合并。
2. **安全边界不可放宽**：不改 `urlGuard.js`/`fetch.js`/沙箱权限模型以放宽限制；生产路径零 `sandbox_compat` 同进程降级；脱敏 fail-closed。
3. **数据与口径不可擅改**：不擅自改写 `sources/all|books|manga.json`、权威报告、种子库或软失败判定；不提交 PAT/Bearer/JWT/Cookie 明文。
4. **规划不等于任务**：不得提前建分支、提前派发、提前改 `main`；总工程师不代写代码、不擅自启动外部 Agent、不擅自合并。
5. **AI 链路边界**：本项目**只在本地生成脱敏 prompt 供用户复制给外部 AI / Agent**，不内置模型调用、不自动外发任何数据；AI 返回 JSON 必须经表单/契约校验后才能回填或写库；脱敏 fail-closed 不可放宽。

---

## 一、任务交接总纲（本文档如何运作）

### 1.1 为什么升级为「总任务项目书」

v1.0《总项目书》面向决策人与总工程师，解决「项目是什么、现在到哪了」；但在多专家交替接手、持续迭代的场景下，还缺少「谁接手、从哪读、按什么标准交接、优化建议如何沉淀、历史踩过哪些坑」的共享契约。v2.0 补齐这五项，使任意专家仅凭本文件 + 对应单阶段任务书即可完成无损交接。

### 1.2 权威层级（冲突时按此顺序裁决）

| 层级 | 权威对象 | 裁决范围 |
|---|---|---|
| 1 | **用户明确决策** | 数据写回、口径同步、阶段立项、合并授权 |
| 2 | **上游源码** `HapeLee/legado-with-MD3@0fa3bcb` | 酷阅 / Legado 规则与脚本语义 |
| 3 | **唯一权威报告** `reports/670-validation-report.json` | 656 条源池的 `verdict`/`disposition` 启停判定 |
| 4 | **本文 + 单阶段正式任务书** | 任务队列、交接边界、验收纪律、禁改范围 |
| 5 | 历史文档 / 状态文档 | 背景与追溯；与上述冲突时以高层级为准，并应修订 |

### 1.3 信息同步与版本规则

- **谁更新**：仅总工程师更新本文（阶段合并并完成 `main` 复核后同步基线、任务总账、交接经验与版本日志）；专业工程师不直接改本文，优化建议走 §7.1。
- **何时更新**：每次 PR 合并后、每次用户数据决策后、每次验收结论形成后、每次总体检测后。
- **更新方式**：追加版本日志（§7.4），不静默覆盖历史结论；基线表必须写明提交哈希与测试数字；**原地迭代更新，不另起平行版本文档**。
- **三处同步（迭代更新铁律）**：每次更新后必须同步 ① 资料库共享文档（链接不变，全体专家立即可见）、② git 仓库 `docs/MASTER-TASK-BOOK.md` 的 `main` 分支（随阶段合并或用户授权提交）、③ 本地 `/workspace/总任务项目书-ku-sources.md`。三者内容必须一致。
- **当前同步状态（v2.13）**：① 资料库 ✅、② git `main` `docs/MASTER-TASK-BOOK.md` ✅（已补交 `616f6d5` → `84bcb76` → `a5d28ed` → `f8bcbce` → 本次 v2.10）、③ 本地 ✅。**三处内容一致，迭代更新铁律已落地。**
- **凭据交接分工**：项目决策人随下发提供仓库写凭据，明文仅存于私密《专家凭据交接卡-仅私下转交.md》，由用户私下转交当前槽位开发专家用于 `git push` / `gh pr create`；**共享文档与 git `main` 只写规则、不写明文**（公开仓库一旦提交令牌会被 GitHub 自动扫描撤销）；令牌生命周期由项目决策人在项目跑完后终止。
- **可见性**：所有专家凭资料库共享链接或仓库 `docs/MASTER-TASK-BOOK.md` 只读查阅，无需本地额外文件。

---

## 二、当前基线快照（接手必核）

### 2.1 代码与环境基线

| 项目 | 状态 |
|---|---|
| 默认分支 | `main` = **`e4e711b`**（`fix: 双引擎补齐 @put/@get、GBK charset 与发现分支兜底 (#14)`，PR #1–#3、#5–#14 全部已合并） |
| 已合并 PR | #1 安全 P0、#2 后端升级、#3 规则引擎 POC、#5 Node 规则引擎生产升级第一轮、#6 Python 校验引擎解析修复与报告重建、#7 Node 模板解析对齐、#8 SEC-01 扫描门禁、#9 DOC-01/ENV-01 口径纠偏、#10 AI-01 脱敏加固与 prompt 优化、#11 Web 持久化任务与备份恢复、#12 新鲜度提示与单条刷新、#13 Node 规则引擎兼容补强 |
| 开放 PR / Issue | **无 / 无**（Issue #4 已关闭；全部阶段分支均已合并） |
| 上游语义基准 | `HapeLee/legado-with-MD3@0fa3bcb` |
| 参考材料归档 | `/workspace/reference/legado-with-MD3/`（上游 13 个关键 Kotlin 源码 + 语义参考 + SHA-256 清单），已上传资料库 |
| 历史分支（仅追溯） | `backend-upgrade`、`security/p0-ssrf-sandbox`、`rules-engine-poc`、`node-rules-engine-upgrade`、`fix/validator-template-parsing`、`node-template-parsing-alignment`、`backup/before-cleanup-20261227` |

### 2.2 数据口径基线（四套口径并存，不可混用）

| 文件 | 条数 | 口径与用途 |
|---|---:|---|
| `sources/full-670-normalized.json` | 656 | 最初 670 条清洗/去重后全量语料（含禁用源），校验与静态扫描输入 |
| `sources/excluded-389.json` | 389 | 分级剔除集合（L0 15 / L1 27 / L2 266 / L3 81），带原因 |
| `sources/all.json` / `books.json` / `manga.json` | 394 / 246 / 67 | **主导入文件**（旧可行版口径，PR #6/#7 均未改动，保护既有导入直链） |
| `sources/verified.json` / `not-passed.json` | 223 / 575 | PR #6 重建的权威派生：ENABLE 通过集 / 非通过复核集 |
| `reports/670-validation-report.json` | 656 | **唯一权威报告**：ENABLE 223 / REVIEW 269 / QUARANTINE 164，`INTERNAL_ERROR 0` |
| `reports/kuyue-candidates/*` | 223 / 162 / 14 | 按三态生成的 all/books/manga 候选 + 字段级 diff，`writeback_performed=false` |
| `tools/db/data/library.sqlite` | 682（422 成功） | Web 工具只读种子库，快照时间 2026-12-27，**与权威报告口径不同** |
| `data/client-verifications.json` | 0 | 客户端实测证据账本（schema_version 1），待人工 `--confirm` 升级 |

**两套判定口径**：
- **权威判定**（决定启停）：`verdict`（8 类）+ `disposition`（ENABLE / REVIEW / QUARANTINE）+ 11 行判定矩阵；软失败绝不自动禁用，成功基线受保护。
- **诊断标签**（不参与启停）：酷阅五列矩阵（`search`/`discovery`/`info`/`toc`/`content`、`all_four_pass`）与 10 组酷阅失效分组。

### 2.3 真实语料规则特征（按 JSON 字段量化）

| 特征 | 全量 656 | `verified.json` 223 | 引擎支持 |
|---|---:|---:|---|
| `@js:` 片段 | 306 源 / 1032 处 | 有 | 独立沙箱执行，未实现 API 结构化报错 |
| `<js>` 块 | 204 源 / 468 处 | 有 | 同上 |
| `java.*()` 调用 | 253 源 / 2173 次 / 72 种 | 部分 | 已覆盖高频方法；其余 `JAVA_API_UNSUPPORTED` |
| `jsLib` | 38 源（最大 1.42MB） | 9 源 | 已支持（2MiB payload / 256MB 堆，请求预算共享） |
| `loginUrl` / `loginCheckJs` | 114 / 19 | 28 / 2 | 不支持登录态（需客户端实测） |
| JSONPath 过滤 `[?(@.x)]` | 7 源 | 0 | 不支持；7 源均为 REVIEW/QUARANTINE |
| `sourceRegex`/`replaceRegex`/`preUpdateJs`/`webJs`/`callBackJs`/`bookSourceHeader` | **0** | **0** | 语料中不存在，不是现实缺口 |
| `rule* ##regex##replacement##` | 大量 | 112/123/42/82/49（按五列） | 已支持基础全局替换，flags/复杂语义未完全验证 |

### 2.4 接手 5 项基线自检（提交 PR 前必须可复述）

```bash
git rev-parse HEAD                                   # 应为 e4e711b（或更新后的最新 main）
npm run setup && npm test                            # 173/173（MVP 121 + DB 32 + Web 19 + 模板对齐 1）
python3 -m unittest discover -s scripts -p "test_*.py"  # 47/47
python3 scripts/validate_json.py --input sources/verified.json --expected-type -1 --allow-root-collisions  # 223/223
python3 scripts/scan_credentials.py --json           # 当前 1 处 SEC-01 已上报残留（待脱敏授权后应归零）
bash poc/rules-engine/build-jvm.sh && KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js  # 12/12（涉及规则引擎时）
git status --short                                   # 工作区干净，分支独立
```

---

## 三、系统架构与模块所有权地图

### 3.1 分层视图

```
┌──────────────────────────────────────────────────────────────────────────┐
│ 用户入口层                                                               │
│  tools/web（127.0.0.1:8765 本地 Web：源库管理 / 3 步向导 / 详情抽屉）      │
│  tools/mvp/src/cli.js（单条 CLI）  ·  tools/db/cli.js（源库 CLI）         │
└───────────────┬───────────────────────────────┬──────────────────────────┘
                │                               │
┌───────────────▼───────────────┐   ┌───────────▼──────────────────────────┐
│ Node 单条校验 / 规则引擎        │   │ 本地源库与后端服务                    │
│ check.js（五列阶段矩阵）        │   │ tools/web/server.js（HTTP + 统一信封）│
│ templateParser.js（模板解析）   │   │ tools/db/store.js（SQLite 源库）      │
│ rules.js（声明式规则求值）      │   │ tools/db/jobs.js（持久化任务）        │
│ jsonPath.js（JSONPath 子集）    │   │ tools/db/migrator.js + migrations/   │
│ jsRuntimeCore.js（java.* API）  │   │ tools/db/backup.js（VACUUM INTO）    │
│ jsSandbox/sandboxProcess/Worker │   │ tools/db/{dedupe,client-merge}.js    │
│ fetch.js + urlGuard.js（安全网）│   └───────────┬──────────────────────────┘
└───────────────┬───────────────┘               │
                │ 规则语义基准                    │ 校验结果回填
┌───────────────▼───────────────────────────────▼──────────────────────────┐
│ Python 权威校验与数据流水线（唯一礼貌网络出口）                            │
│ scripts/validate_sources.py · scripts/validation/{templates,kuyue,probe,  │
│ models,report,cache}.py · scripts/{split_verified,build_kuyue_sources,    │
│ client_evidence,validate_json}.py                                        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────┐
│ 数据资产层                                                              │
│ sources/*.json（导入与全量语料）· reports/*（权威报告与派生清单）           │
│ data/client-verifications.json（客户端实测证据）                          │
│ 三类数据边界：种子库 tools/db/data/library.sqlite（只读）· 运行库          │
│ .runtime/library.sqlite · 备份目录 .runtime/backups                      │
└──────────────────────────────────────────────────────────────────────────┘
```

### 3.2 模块职责与接手注意

| 模块 | 职责 | 关键设计与接手注意 |
|---|---|---|
| `tools/mvp/src/extract.js` + `templates.js` | 网页/JSON → BookSource 草稿；命中站点模板时直通四端 | 晋江手机版模板已实测；`--template off` 可回退通用提取 |
| `tools/mvp/src/templateParser.js` | `searchUrl`/`exploreUrl` 模板统一解析（PR #7） | 受限扁平字面量解析（无 `eval`）、`<a,b,c>`/`<{{page}}>`/`{{key}}`/`encodeURIComponent(key)`/page 算术；非法选项返回 `TEMPLATE_UNRESOLVABLE` 并剥离 `,{...}`；与 Python `templates.py` 对齐 |
| `tools/mvp/src/rules.js` | CSS/Legado 声明式规则求值 | `class./id./tag.`、`!n` 排除、链式 `@`、`&&`/`\|\|`、`##regex##rep##`、`{{...}}`；`fillTemplate` 委托 `templateParser.js` |
| `tools/mvp/src/check.js` | 五列阶段矩阵（搜索/发现/详情/目录/正文） | 全分支经 `guardedHttpRequest`/`guardedHttpGet` 预检；`scriptProbe` 走独立低权限进程；返回 `isolation` 与结构化 `error_kind`。注意 `probeCtx` 传 `jsLib` 时勿与 `source` 重复导致超限 |
| `tools/mvp/src/jsRuntimeCore.js` | `@js:`/`<js>`/`jsLib` 执行与 `java.*` 绑定 | 2MiB payload / 256MB 堆；`SharedJsScope` 语义同上下文加载 `jsLib`；已补齐 `timeFormat`、`t2s`、`getElements`、`getStringList`、`base64DecodeToByteArray`、`ajaxAll`；未实现 API 返回 `JAVA_API_UNSUPPORTED` |
| `tools/mvp/src/jsSandbox.js` + `sandboxProcess.js` | 独立低权限子进程隔离 | nobody 降权、最小 env、空 cwd、Node 权限模型、`--disallow-code-generation-from-strings`；生产路径零 `sandbox_compat` 降级；函数型 `syncHttp` 默认 fail-closed |
| `tools/mvp/src/urlGuard.js` + `fetch.js` | 统一安全网络出口（**禁改红线**） | 协议白名单、IPv4/IPv6 私网与元数据拒绝、DNS pinning 防 Rebinding、逐跳重定向校验、跨源剥离凭据、2MiB 流式上限（不信任 Content-Length） |
| `scripts/validation/` | 权威分层校验（S0–S5） | 8 verdict × 3 态 × 11 行判定矩阵；单根域 1 并发 ≥1000ms、TTL 缓存、策略指纹、脱敏 fail-closed；`parse_search_url`/`parse_explore_urls` 已与 Node 对齐 |
| `tools/web/` | 本地 Web 前端与 HTTP 服务 | `server.js` 统一信封 + `/api/v1` 别名；前端当前**未接入** `/api/jobs`、`/api/backup`、`/api/meta`（见 TASK-A） |
| `tools/db/` | 源库持久化与后端能力 | `withTransaction`（`BEGIN IMMEDIATE` + SAVEPOINT + BUSY 重试）、Migration 001–003（checksum 漂移拒绝）、`VACUUM INTO` 备份/校验/保留/二次确认恢复、`JobManager`（状态机/取消/重试/并发上限/幂等键/重启恢复） |
| `tools/mvp/src/prompt.js` + `tools/db/merge-prompt.js` | **AI 求助 prompt 生成（本地，无模型依赖）** | `buildPrompt` 输出 7 节脱敏 Markdown（酷阅结论、五列矩阵、逐环节日志、沙箱事件、脱敏 JSON、用户诉求），支持 `scope=full\|rules_only`、`goal`；`buildMergePrompt` 为重复/相似书源生成 Agent 合并求助；共用 `redactDeep` / `assertNoPlaintextSecrets` fail-closed 断言；**AI-01 实测发现字符串键名脱敏不可达** |
| `tools/db/client-merge.js` + `scripts/client_evidence.py` + 前端 AI 交互 | **Agent 回流与客户端证据闭环** | `s2-paste-ai` 粘贴 AI 返回 JSON 回填表单、`s3-copy-prompt`/下载 `.md`、`dedupe.js` 与 `apply-merge` 按组应用 Agent 合并结果并自动校验；`/api/prompt`、`/api/evidence`、`/api/library/merge-prompt`、`/api/library/apply-merge`；`client-verifications.json` 当前 0 条，须人工 `--confirm` 升级 |

### 3.3 数据边界与写权限矩阵

| 路径 | 权限 | 谁可写 / 条件 |
|---|---|---|
| `tools/db/data/library.sqlite` | **只读种子库** | 仅数据决策后按备份与回滚流程重建 |
| `.runtime/library.sqlite`、`.runtime/backups` | 运行态可写 | Web / CLI 运行；恢复须二次确认 |
| `sources/all\|books\|manga.json` | **保护状态** | 仅用户明确数据决策 + 备份 + `--rollback` 方案后写回 |
| `sources/full-670-normalized.json`、`excluded-389.json` | 只读语料 | 不改 |
| `reports/670-validation-report.json` | **唯一权威报告** | 仅受控重跑并以备份为前提；口径变更须复核 |
| `data/client-verifications.json` | 人工证据账本 | 仅人工 `--confirm` 升级 |
| `docs/**`、测试与源码 | 按任务书 | 仅任务书列明范围；禁改边界逐条核对 `git diff` |

---

## 四、已完成阶段与交接经验档案

### 4.1 阶段总账

| 阶段 / PR | 提交基线 | 核心成果 |
|---|---|---|
| 数据清洗与分级（历史阶段） | — | 670 → 656 规范化去重、11 镜像、3 根键；389 条分级剔除；394/246/67 三份导入文件 |
| 校验体系与酷阅口径对齐 | — | S0–S5、`verdict`/`disposition`、软失败保护；五列诊断矩阵与 10 组酷阅分组 |
| MVP 与 Web 工具（P0-1~P1-6） | — | 3 步向导、86 字段表单、客户端证据闭环、候选集生成器、`validate_json.py` 契约修复 |
| **PR #1 安全 P0** | `fd57c4f` | 统一 `urlGuard`/`fetch` 流控、独立低权限沙箱；安全回归 19 项 |
| **PR #2 后端升级** | `backend-upgrade` | 三类数据边界、事务、迁移、备份恢复、持久化 Job、统一 API；全量 100/100 |
| **PR #3 规则引擎 POC** | `91d0356` | Node 深度升级 vs Jsoup+Rhino JVM 可行性对照，12 项双引擎用例 |
| **PR #5 Node 生产升级第一轮**（Issue #4） | `e181cdf` | 4 个 P0（`!n`、ASI 包装、`jsLib`、`scriptProbe` 隔离）、6 个高频 `java.*` API、`@webjs:` 诊断、19 条语料回归、性能与兼容性文档 |
| **PR #6 Python 解析修复与报告重建**（TASK-2026-12-28-02） | `46b2f3d` | `parse_search_url`/`parse_explore_urls`/`INVALID_URL`；`INTERNAL_ERROR` 146 → 0，ENABLE 154 → 223；权威报告与派生清单重建；Python 34/34 |
| **PR #7 Node 模板解析对齐**（TASK-2026-12-28-03） | `8e6fb4c` | `templateParser.js`、请求前 URL 预检；656 条静态扫描 0 可请求脏 URL；Node 149/149 |

### 4.2 历史交接经验卡（避免重复踩坑）

| 来源 | 经验 / 坑点 | 给后续专家的要求 |
|---|---|---|
| PR #5 验收 B1 | 开发期间 `main` 前进 1 个提交导致唯一冲突文件 `jsRuntimeCore.js` | 开工前确认最新 `main`；PR 提交前检查 `mergeable=true / behind_by=0`，变基时同时保留两侧语义并重跑全量 |
| PR #5 验收 B2 | 新增 `java.*` API 返回普通 JS 数组/对象，真实语料调用 `.size()`/`.get(i)`/`.toArray()`/`.attr()`/`.body()` 抛 `TypeError` | Java binding 必须对照上游返回类型做**语料级用法验证**（离线 mock），不能只测自造用例 |
| PR #5 验收 B3 | `check.js` 的 `probeCtx` 同时传 `jsLib` 与含 `jsLib` 的 `source`，最大 1.42MB 样本 payload 达 2.89MB 触发 `JS_SANDBOX_PAYLOAD_LIMIT` | 验证必须在**真实调用路径**上复现，不能只在底层函数上证明成立 |
| PR #5 验收 B4 | JSON 形式 `jsLib` 的 URL 加载直调 `syncHttp`，绕过 `maxRequests`/累计超时预算 | 任何新增网络调用必须走统一请求计数与限额检查 |
| PR #6 验收观察 3 | 「三八小说2」POST 正确解析后结论由 `unknown` 变为 `rule_mismatch / CSS_TOKEN_MISS`，属真实站点结论而非代码缺陷 | 不要把在线判定变化一律当回归；写回候选集前仍须人工复核 `diff.md` |
| PR #6 验收观察 2/4 | 备份 JSON 随 PR 提交增大仓库体积；候选集中 `token=` 为站点 API 规则代码，非用户凭据 | 审慎提交大体积备份；敏感信息扫描要区分「用户凭据」与「规则代码」 |
| PR #7 验收观察 1/2 | `scriptProbe` 覆盖 `parsed.url` 为非法时 `error_kind` 落为 `HTTP_0`；`options.headers` 未解析占位符未纳入 `unresolved` | 边缘诊断分类与汇总覆盖可列入后续维护，但**不影响安全与功能**，不要为此阻塞阶段 |

### 4.3 验收档案索引

> 历史遗留的项目书、任务书与验收意见已于 2026-12-28 备份后从工作区根目录清理，仅保留本总任务项目书为唯一常驻交接文档；历史档案可按需从备份目录恢复。

| 阶段 | 任务书（备份档案） | 验收意见（备份档案） |
|---|---|---|
| PR #5 | `任务书-Node规则引擎生产升级第一轮.md` | `PR5-验收意见.md`、`PR5-复审意见.md` |
| PR #6 | `任务书-Python校验引擎解析修复与报告重建.md` | `PR6-验收意见.md` |
| PR #7 | `任务书-Node规则引擎模板解析对齐.md` | `PR7-验收意见.md` |
| v1.0 旧总项目书 | `总项目书-ku-sources.md` | — |

备份位置：`/workspace/.backup-20261228T105426Z/`（共 8 个文件，与清理前逐字节一致）。

---

## 五、待办任务队列（迭代优化 Backlog）

> 状态说明：**§11.2 全部工程槽位已按串行铁律跑通并合并（PR #8–#13）**，§10.7 自查缺口的工程修复经 PR #14 合并；DEC-01 原写回方案与 TASK-D 已由用户否决（ADR-06 旧源零删除、零强制覆盖）。开发槽位仍严格串行，任何后续开发须以最新 `main` 为基线并下发正式 20 节任务书。

### 5.1 队列总表

| 编号 | 类型 | 优先级 | 阶段目标 | 分配专家 / 分册 | 前置 / 风险 | 状态 |
|---|---|---|---|---|---|---|
| **TASK-0A** | 检测发现处置·数据合规 | P1 | SEC-01 性质核实（P0 上报）+ 统一凭据形态扫描门禁 | **EX-SEC 安全专家** / `PACK-SEC` | 性质已核实为**真实用户会话凭据（已过期）**；用户选择「仅提交扫描门禁」，不改 `excluded-389.json`，并于 v2.10 明确**不授权脱敏** | **已完成**（PR #8 合并；`scripts/credential_patterns.json` v1.0.0 + `scan_credentials.py` + 8 项回归；扫描 1 处命中按用户决策留档） |
| **TASK-0B** | 检测发现处置·文档口径 | P1 | DOC-01 README/PROJECT-STATUS 口径纠偏 + ENV-01 沙箱路径约束说明 | **EX-BE 后端专家** / `PACK-BE` | 以权威报告为准 | **已完成**（PR #9 合并；README 223/575/656 + SEC-01 已知残留说明 + ENV-01 环境与门禁基线；PROJECT-STATUS 旧口径标注历史快照、PR #7 状态修正） |
| **TASK-AI**（重点） | AI 协作与 prompt 优化 | P1 | 处置 **AI-01** + **prompt 深度优化** | **EX-AI AI 专家** / `PACK-AI` | 脱敏 fail-closed 与规则代码 `token=` 误伤平衡；纯本地生成 prompt | **已完成**（PR #10 合并；AI-01 4 组复现全 `[REDACTED]`；`scope=compact`、结构化 goal、返回契约、长度预算、合并 prompt 差异摘要、模板版本 2.0.0；API 契约不变） |
| **DEC-01** | 用户数据决策 | P1 | 候选集写回与 Web 种子库口径同步（223/162/14，含备份与回滚） | **EX-BE 后端专家**（用户决策后执行）/ `PACK-BE` | 写回会移除 283/180/57 条旧源并覆盖 111/66/10 处字段，与用户「旧源好好的」实测冲突 | **原写回方案已否决**（用户 2026-12-28 判定：会导致旧源不可用的改动本身有问题；旧源零删除、零强制覆盖列为硬约束，见 ADR-06；未执行任何写回） |
| **TASK-A** | 工程闭环 | P1 | Web 前端接入持久化任务与备份恢复 | **EX-FE 前端专家**（后端契约由 EX-BE 协同）/ `PACK-FE` | 复用 PR #2 已测试 API，不改数据文件与安全策略 | **已完成**（PR #11 合并；新增 `js/ops.js`「任务与备份」视图，接入 `/api/jobs`、`/api/backup`、`/api/meta`，支持刷新重连、取消/重试、备份创建/校验/清理与 `RESTORE` 二次确认恢复） |
| **TASK-B** | 工程小闭环 | P1 | 校验新鲜度与单条刷新闭环 | **EX-FE 前端专家** / `PACK-FE` | 依赖 TASK-A 稳定 | **已完成**（PR #12 合并；`freshnessOf` 分级、「规则已变更 / 校验过期」提示、单条「刷新校验」按钮，复用 `last_checked_at`/`RULES_CHANGED`/due 筛选） |
| **TASK-C** | 兼容性优化 | P2 | Node 规则引擎兼容性补强 | **EX-RULE 规则专家** / `PACK-RULE` | 逐项对照上游语义，不得伪造结果；不引入 JVM | **已完成**（PR #13 合并；补齐 `strToBytes`、`createSymmetricCrypto`、`aesBase64DecodeToString`；未识别算法/非法密钥长度结构化 `JAVA_API_UNSUPPORTED`；`refreshExplore` 属客户端 UI 指令保持不支持；POC 12/12） |
| **TASK-D** | 探索 | P2 | 桌面端打包与站点模板库扩展 | **EX-FE / EX-RULE 视选型**（先评估） | 依赖用户使用场景确认 | **已评估并否决立项**（v2.10 用户决策「否」；评估结论留档 §11.7） |
| **MAINT-01** | 文档维护 | P3 | `templates.py` 重复 docstring 清理；备份目录 `.gitignore` 评估 | **EX-BE 后端专家** / `PACK-BE` | 随阶段并入，不单独建分支 | **已完成**（随 GOV-01 并入 `main@65866e5`；`.gitignore` 已覆盖 `.runtime/` 与 `*.sqlite`，备份目录无需追加） |
| **OBS-01** | 非阻塞观察 | P3 | `error_kind` 透传、`options.headers` 占位符汇总、`ajaxAll` 文档化、`timeFormatUTC` 评估 | **EX-RULE / EX-BE** / `PACK-RULE`·`PACK-BE` | 不单独阻塞阶段 | **观察中**（`timeFormatUTC` 语义已由 `java.timeFormat(time, format, utcOffsetHours)` 覆盖；其余保持非阻塞记录） |
| **REV-<PR#>** | 独立验收复核 | 每阶段必做 | 对每个 open PR 按 §6.4 出具独立验收意见 | 从五类专家中指派**非本阶段开发人** / `PACK-REV` | 与开发工程师不得为同一人；通过仅表示建议授权合并 | **PR #8–#14 已逐阶段复核门禁与禁改边界**；后续按需激活 |

> 上表「分配专家 / 分册」对应 §11 的可分配分册；**分配不等于下发**，所有条目在用户点名并下发正式 20 节任务书前均为规划项。

### 5.2 重点任务交接说明

#### TASK-0A / TASK-0B：总体检测发现处置（原 TASK-0，按专家拆为两个串行子阶段）

- **SEC-01（P0 已上报 · 数据合规 → TASK-0A / EX-SEC）**：`sources/excluded-389.json` 第 66 条「云图有声」（`https://library.yuntuys.com/`）的 `authorization` 头内嵌 `YunTu.` 前缀 + 293 字符 HS256 JWT。**EX-SEC 性质核实结论：真实用户会话凭据**（`iat=2024-12-12`、`exp=2025-01-11` 已过期，payload 含机构/用户标识与昵称；具体值已隐去、不落盘），属 P0 已上报用户。**用户决策：仅提交扫描门禁，本次不修改 `excluded-389.json`**；数据脱敏待后续书面授权，登记见 §10.2.1。
- **DOC-01（P1 · 文档口径 → TASK-0B / EX-BE）**：`README.md:288` 仍写 `sources/verified.json / not-passed.json = 154 / 644`、`全量 798 条去重源池`（实测 223 / 575、656 源池）；`docs/PROJECT-STATUS.md` 有 6 处旧口径（154/399/103、候选 154/119/13）及末段 PR #7「保持 open」过时。README 是用户第一入口，须优先修正；历史阶段记录可标注「历史快照」避免误导。
- **ENV-01（P2 · 环境约束 → TASK-0B / EX-BE）**：nobody 降权沙箱要求源码路径对低权限用户可遍历；在 `/root` 为 `drwx------` 的深层路径下运行会出现 36 项 `JS_SANDBOX_ISOLATION_ERROR`（实测误判），在 `/workspace` 下 149/149 全通过。需写入 README / 交接规范「测试与离线校验须在 world-traversable 路径运行」。
- **验收要点**：Node 149/149、Python 34/34 不下降；凭据形态扫描 `sources/**` + `reports/**` 命中 0；README 与权威报告口径一致；禁改边界不含引擎与安全策略。两个子阶段按 0A → 0B 串行执行，完整预填见 §11.4 `PACK-SEC` / `PACK-BE`。

#### DEC-01（原写回方案已否决 · 见 ADR-06）：候选集写回与种子库口径同步（数据决策，非自动工程）

- **现状**：权威 ENABLE 223，但主导入文件仍 394/246/67（旧可行版口径）；候选集按三态为 223/162/14，`writeback_performed=false`；Web 只读种子库 682 条/422 成功（12-27 快照）。
- **写回影响（已量化）**：从 `all.json` 移除 283/394、`books.json` 移除 180/246、`manga.json` 移除 57/67。
- **决策前置**：人工复核 `reports/kuyue-candidates/diff.md` 与典型样本（如「三八小说2」POST 后 `CSS_TOKEN_MISS`），确认接受口径切换。
- **执行要求**：用户明确授权 → 备份 → 写回脚本 → `validate_json.py` 契约校验 → 种子库重建 → 提供 `--rollback` 路径。
- **不自动执行原因**：破坏性数据决策，且当前缺少逐条酷阅五列报告支撑。
- **用户判定（v2.11）**：旧源在用户侧「好好的」，权威离线报告把 283 条判为 REVIEW/QUARANTINE/未纳入语料，只能说明离线口径不同，不能作为删除依据。**导致旧源不可用的是写回这个改动（删除条目 + 覆盖字段），不是旧源本身有问题**。据此否决原写回方案，确立「旧源零删除、零强制覆盖」硬约束；如需增补新源，须另走纯增补方案并经用户确认。

#### TASK-A：Web 前端接入持久化任务与备份恢复（建议优先工程阶段）

- **问题证据**：`tools/web/public/js` 对 `/api/jobs`、`/api/backup`、`/api/meta` 调用数 **0**；批量校验仍依赖同步长连接 `await api('/api/library/validate')` + 本地 700ms 轮询，页面刷新后无法重新附着已持久化任务。
- **已有后端能力**：`/api/jobs` 提供 `retryJob`/`cancelJob`/重启恢复/并发上限/幂等键；`/api/backup` 提供 `VACUUM INTO` 创建/校验/保留/二次确认恢复；`/api/meta` 提供状态元数据。
- **预期闭环**：异步提交 `POST /api/jobs` → 页面刷新重连 → 任务历史/取消/重试；备份创建/校验/清理/二次确认恢复；保持统一信封与 `/api/v1` 别名。
- **涉及范围**：仅 `tools/web/public/**` 与必要的 API 契约适配；不改 `sources/**`、`reports/**`、安全网络策略、后端数据文件。
- **验收要点**：Node `npm test` ≥149/149（含新增前端/交互测试）；刷新重连、取消/重试、恢复二次确认均可复现；禁改边界 `git diff` 为零。

#### TASK-B / TASK-C / TASK-D

- **TASK-B**：步骤 3 与列表的过期/规则变更提示、单条重新校验入口；复用 `last_checked_at`/`RULES_CHANGED`/due 筛选，属于 UI 呈现闭环。
- **TASK-C**：优先 `verified.json` 中实际出现的 `aesBase64DecodeToString`(10)、`refreshExplore`(8)、`createSymmetricCrypto`(4)、`strToBytes`(3) 与 `timeFormatUTC`；JSONPath 过滤仅 7 源且全为 REVIEW/QUARANTINE，不宜作主线；`t2s` 台湾用词排除表按上游补齐。
- **TASK-D**：桌面端打包与站点模板库扩展，需先确认使用场景与技术选型。

#### TASK-AI：AI 求助链路脱敏加固 + prompt 深度优化（AI 部分重点，EX-AI）

- **链路现状**：`tools/mvp/src/prompt.js`（121 行）与 `tools/db/merge-prompt.js`（80 行）本地生成脱敏 Markdown；`tools/web/server.js` 提供 `/api/prompt`、`/api/evidence`、`/api/evidence/status`、`/api/library/merge-prompt`、`/api/library/apply-merge`；前端 `editor.js`/`dedupe.js`/`detail.js` 共 14 处 AI 交互点位；`tools/db/client-merge.js`（128 行）与 `scripts/client_evidence.py`（382 行）承接客户端校验与证据账本；相关测试 7 项。
- **P0 · AI-01 脱敏缺口**：`redactDeep` 的字符串分支在 `SENSITIVE_KEYS` 检查之前 `return`，敏感**键名**对字符串值完全不生效；实测 `{cookie:"session=abc123456789"}`、`{headers:{Cookie:"a=1; b=2"}}`、`{token:"xyz123"}`、`{options:{headers:{"X-Api-Key":"abcd1234"}}}` 均原样透出到 AI 求助 prompt，且 `assertNoPlaintextSecrets` 未阻断。
- **P1 · prompt 深度优化（本阶段重点）**：① `scope` 增加 `compact` 聚焦失败环节 + 相关规则字段 + 最小 JSON（兼容 `full`/`rules_only`）；② `goal` 结构化模板（修规则 / 定位超时与脚本 / 合并规则）并补「最小可复现上下文」段（请求方法、模板解析结果、白名单 headers、`error_kind`、逐环节命中）；③ 第 7 节增加**返回契约约束**（只输出可替换字段或完整 JSON、保持 `bookSourceUrl`/`bookSourceType`、禁止臆造未观测字段、禁止索要凭据、解释 `[REDACTED]` 语义）；④ 长度预算与截断策略（`steps`/`sandbox_events`/JSON 上限 + 显式「已截断 N 项」+ 字符/估算 token 数）；⑤ 合并 prompt 增加逐组差异摘要与「已校验成功条优先」标记；⑥ prompt 模板版本 ID 与回归快照，使迭代可比对。
- **验收要点**：敏感键名字符串一律 `[REDACTED]`、规则内合法 `token=` 不误伤；prompt 优化不改变 `/api/prompt` 与 `/api/library/merge-prompt` 响应契约；新增 prompt 回归快照与契约测试；Node 149/149、Python 34/34 不下降；完整预填见 §11.4 `PACK-AI`。

### 5.3 明确不立项事项

| 事项 | 不立项理由 |
|---|---|
| 补交逐条酷阅五列报告 | 输入文件不在仓库内（依赖仓库外 `/workspace/processed/kuyue-alignment/*/kuyue-report.json`），需用户先提供归档 |
| 真实站点全量在线成功率验证 | 站点改版/403/限频导致结果不可复现，宜作专项评估，不作为确定性验收门槛 |
| 引入 JVM（Jsoup + Rhino）生产引擎 | 已由 POC 实测否决，见 §7.3 ADR-02 |
| 为 0 出现字段（`sourceRegex`/`webJs`/`preUpdateJs` 等）开发能力 | 656 条语料中均为 0，不构成现实缺口 |
| TASK-D 桌面端打包与站点模板库扩展 | 用户 2026-12-28 明确决策「否」；评估结论（Tauri 优于 Electron、优先高频站点）留档 §11.7，不立项开发 |

---

## 六、单阶段任务交接与执行流程

### 6.1 串行流程（不可跳步）

```
发现 / 提出优化（§7.1）
   ↓ 证据复核与优先级定级
总工程师分析（基于最新 main，禁止提前建分支/派发）
   ↓ 双向交付：用户决策说明 + 完整 20 节任务书
用户确认并下发任务
   ↓
专业工程师从最新 main 建独立开发分支 → 实现 → 自测 → 提交 open PR
   ↓
独立验收复核（真实代码 / 基线重跑 / 证据复现 / 禁改边界 / 敏感信息）
   ↓ 不通过则返工复审；通过则「等待用户授权合并」
用户明确授权合并 → 合并到 main → main 上回归复核
   ↓
总工程师更新本总任务项目书（基线、总账、交接经验、版本日志）
   ↓ 重新分析下一阶段
```

### 6.2 20 节任务书标准模板（复制即用）

1. 工程师名称与专业方向
2. 项目背景
3. 当前项目状态
4. 当前 main 基线
5. 指定开发分支
6. 当前阶段目标
7. 问题分析及其证据
8. 具体开发任务
9. 涉及的文件和模块
10. 预期实现方案
11. 允许调整的范围
12. 禁止修改的范围
13. 兼容性要求
14. 安全要求
15. 测试要求
16. 验收标准
17. 文档更新要求
18. 交付内容
19. PR 要求
20. 已知风险和注意事项

> 任务书必须同时给出「用户决策说明」与「完整任务书」，由用户确认下发；命名沿用 `任务书-<阶段简称>.md` 与 `<PR编号>-验收意见.md`，阶段结束后归入版本化备份目录，并同步更新本文 §4.3 与 §7.4。
> **按专家预填的分册**：§11.4 已按上述 20 节结构为各专家预填可分配任务书分册（`PACK-*`）；用户点名某专家分册后，总工程师补齐第 4 节（当时最新 `main` 哈希）与第 5 节（指定开发分支）及用户决策说明，即成为正式下发任务书。

### 6.3 专家接手 30 分钟自检清单

- [ ] 已读 §0 速读卡与 §0.4 红线，明确本阶段是否涉及数据写回或安全边界。
- [ ] 已核对 `git rev-parse HEAD` 与本文 §2.1 基线一致，工作区干净。
- [ ] 已跑通 §2.4 五项基线自检并记录结果。
- [ ] 已阅读对应单阶段任务书的「禁止修改范围」「验收标准」，并确认与本文 §3.3 写权限矩阵一致。
- [ ] 已读 §4.2 交接经验卡，确认本阶段不重复历史坑点。
- [ ] 已确认没有并行分支或未授权改动，PR 目标为最新 `main`。

### 6.4 验收复核清单（验收专家使用）

| 复核维度 | 必查项 |
|---|---|
| 功能与证据 | 逐条复现任务书 P0/P1 证据；真实语料静态扫描与代表样本；不以工程师自报结论代替复核 |
| 回归测试 | 在**分支上**重跑 Node `npm test`、Python `unittest discover`、必要时 POC 12/12，数字不低于基线 |
| 可合并性 | `mergeable=true / mergeable_state=clean / behind_by=0`，无冲突 |
| 禁改边界 | `git diff <base>..HEAD` 逐路径比对任务书禁止范围，应为零修改 |
| 安全与敏感信息 | diff 无 PAT/Bearer/JWT/Cookie 明文；无放宽安全策略、无重新引入 `sandbox_compat` |
| 文档与口径 | 状态文档数字与新基线一致；语义基准与权威口径未被悄悄改写 |
| 结论归档 | 输出验收意见文件；通过仅表示「建议授权合并」，**不得自行合并** |

---

## 七、迭代优化机制（面向全体专家）

### 7.1 优化建议如何提交

任意专家发现缺陷、口径偏差或优化机会时，先查 §5 backlog 避免重复，再提交以下结构化条目（可附到资料库或交给总工程师汇总）：

```
[建议编号] / [提出人 / 日期]
现象：可观察到的事实（含命令、输出、样本名）
证据：文件路径、提交哈希、测试用例或真实语料统计
口径：依据哪一层权威（§1.2）判断为问题
影响面：涉及模块、语料条数、用户可见后果
建议级别：P0（安全/核心不可用）/ P1（阻断闭环或口径不一致）/ P2（兼容性/体验优化）/ P3（清洁度）
建议方向：不写实现代码，仅写目标与约束
```

总工程师负责复核证据、定级、决定是否纳入 §5 队列；**纳入队列不等于立项**。

### 7.2 优先级分级标准

- **P0**：安全漏洞、核心功能不可用、生产路径降级、凭据泄漏 —— 立即分析并上报用户。
- **P1**：用户可见闭环断裂、权威口径与可见数据不一致 —— 下一个工程阶段候选。
- **P2**：规则兼容性、边缘诊断、性能与体验优化 —— 有真实语料/场景证据后排序。
- **P3**：文档清洁度、代码小修、非阻塞观察 —— 顺手并入相关阶段，不单独开阶段。

### 7.3 决策记录（ADR，已生效）

| ADR | 决策 | 依据与结论 |
|---|---|---|
| ADR-01 | Node 单条工具 + Python 权威流水线双轨并存 | Node 负责零配置离线制作与单条实测，Python 负责礼貌限频批量判定与报告；两侧模板解析语义已于 PR #6/#7 对齐 |
| ADR-02 | **否决**短期引入 JVM（Jsoup + Rhino）作为生产引擎 | PR #3 双引擎对照：1041 个去重 JS 片段双端编译通过率 94.9% vs 94.8%（986 双端通过、仅 2 个 Node 独有通过、1 个 Rhino 独有通过），语法差距极小；真实差距在 Java binding 与字段语义，JVM 方案引入新依赖面与较长周期 |
| ADR-03 | **否决**候选集自动写回 | 会移除主导入文件大量旧条（283/394、180/246、57/67），属破坏性数据决策且缺逐条酷阅五列报告支撑；须用户明确决策 + 备份 + 回滚 |
| ADR-04 | 软失败绝不自动禁用；客户端实测须人工 `--confirm` | timeout / auth_required / needs_client_test / unknown 只标 REVIEW 或待实测，保护成功基线 |
| ADR-05 | 主导入文件保护 | `sources/all\|books\|manga.json` 不随报告自动改写，写回须用户决策并保留备份与 `--rollback` |
| ADR-06 | **旧源零删除、零强制覆盖（硬约束）** | 以用户实测旧源可用为准；离线权威报告（`disposition`）仅作诊断与增补依据，不得作为删除或批量覆写旧源的理由。DEC-01 原写回方案（移除 283/180/57 条、覆写 111/66/10 处字段）**否决**；`library.sqlite` 种子库不得重建覆盖既有 682 条历史证据。后续只允许纯增补新源或用户逐条点名的修正 |

### 7.4 版本与变更日志

| 版本 | 日期 | 基线 | 变更摘要 |
|---|---|---|---|
| v1.0 | 2026-12-28 | `main@8e6fb4c` | 编制《总项目书》：项目定位、基线、架构、已完成阶段、数据口径、路线与决策、债务分级、路线图、管理制度、风险与附录 |
| **v2.0** | 2026-12-28 | `main@8e6fb4c` | 升级为《总任务项目书》：新增全员速读卡与三类专家入口、权威层级与同步规则、模块所有权与写权限矩阵、历史交接经验卡、待办任务队列与交接说明、20 节任务书模板与接手/验收清单、迭代优化机制与 ADR 决策记录；供全体专家共享交接与持续迭代 |
| **v2.1** | 2026-12-28 | `main@8e6fb4c` | 完成只读总体检测并写入 §10《总体检测报告与全面计划》：实测四套回归全绿、数据口径与安全静态扫描结论；新增 SEC-01/DOC-01/ENV-01 三项检测发现与 TASK-0 处置阶段；建立分阶段执行计划、检测门禁与专家执行清单 |
| **v2.2** | 2026-12-28 | `main@8e6fb4c` | 备份后清理 8 个历史遗留项目书/任务书/验收意见，确立本文为唯一常驻交接文档；固化「迭代更新铁律」（资料库 + git `docs/MASTER-TASK-BOOK.md` + 本地三处同步）；用户已授权提交 `main`，但 GitHub 集成写权限返回 403 未实际完成（以 §1.3 当前同步状态为准） |
| **v2.3** | 2026-12-28 | `main@8e6fb4c` | 新增 §11《专家分工与可分配任务书分册》：建立 7 类专家登记册、阶段→专家→分册分配矩阵、按 20 节模板预填的 8 份可分配分册（`PACK-0A/0B/D1/A/B/C/P/R` 与 `PACK-D2` 评估项）、专家间交接接口与用户快速分配指令；TASK-0 按专家拆为 0A/0B 串行子阶段；§5.1、§6.2、§10.3、§10.5 同步绑定角色与分册编号 |
| **v2.4** | 2026-12-28 | `main@8e6fb4c` | 补齐 AI 协作链路与 EX-A 专家分册：§3.2 登记 prompt/merge-prompt/client-merge/client_evidence 模块，§0.4 固化「本地生成脱敏 prompt、不接外部模型 API」边界；§10 AI 链路专项复测发现 **AI-01**（`redactDeep` 字符串键名脱敏不可达）；§5.1 新增 TASK-AI、§11.1 新增 EX-A、§11.4 新增 20 节预填 `PACK-AI`；登记册扩为 8 类专家 |
| **v2.5** | 2026-12-28 | `main@8e6fb4c` | 按用户要求将专家分册收敛为**安全（EX-SEC）、后端（EX-BE）、规则（EX-RULE）、前端（EX-FE）、AI（EX-AI）五类**，总工程师与验收复核作为治理职能不单列开发分册；§11 重写为 5 份 20 节预填分册 + 验收清单；**AI 分册重点扩展为「脱敏加固 + prompt 深度优化」**（`compact` scope、结构化 goal 与最小复现上下文、返回契约约束、长度预算、合并 prompt 差异摘要、模板版本化与回归快照）；§0.3、§5、§10 同步映射 |
| **v2.6** | 2026-12-28 | `main@8e6fb4c` | 用户随下发提供仓库写凭据，完成 `docs/MASTER-TASK-BOOK.md` 补交，**资料库 + git `main` + 本地三处同步全部落地**；按 §11.2 槽位 1 正式下发 `TASK-0A / EX-SEC / PACK-SEC`（`任务书-TASK-0A-EX-SEC-SEC01凭据脱敏.md`，补齐基线哈希、分支名、用户决策说明与交接记录），并附 `下发准备-环境依赖与凭据安全.md`（Node ≥22 / cheerio / Python 3.11 / 可选 JDK+Maven、门禁命令、PAT 安全注入） |
| **v2.7** | 2026-12-28 | `main@8e6fb4c` | 明确凭据交接分工：新增私密《专家凭据交接卡-仅私下转交.md》，由项目决策人私下转交当前槽位开发专家用于 `git push` / `gh pr create`（含一键命令与提交前 grep 自检）；§1.3、§11.5、§12 固化「明文不进共享文档与 git main，令牌生命周期由用户在项目跑完后终止」；同步修订下发准备清单第三节 |
| **v2.8** | 2026-12-28 | `main@8e6fb4c` | 登记 EX-SEC 的 `TASK-0A` 交付（§10.2.1）：SEC-01 性质核实为**真实用户会话凭据（已过期）**并按 P0 上报，用户决策「仅提交扫描门禁、不改 `excluded-389.json`」；记录 3 个新增脚本、7 条形态规则、分支实测（Node 149/149、Python 42/42、契约 223/223、扫描命中 1 待脱敏授权）与远端推送阻塞/变基路径；§5、§10.3、§10.4、§11.2、§11.5 同步 |
| **v2.9** | 2026-12-28 | `main@65866e5` | 按用户「按部就班一个个来、按顺序优化完直到跑通」指令串行跑通全部工程槽位：PR #8（SEC-01 扫描门禁）、#9（DOC-01/ENV-01 口径纠偏）、#10（AI-01 脱敏加固 + prompt 深度优化）、#11（Web 前端接入持久化任务与备份恢复）、#12（新鲜度提示与单条刷新）、#13（Node 规则引擎加密/字节数组 API 补强）、随 GOV-01 并入 MAINT-01；最终门禁 Node 168/168、Python 42/42、契约 223/223、POC 12/12；新增 §11.7 执行总账与 TASK-D 评估结论；DEC-01 保持待用户数据决策 |
| **v2.13** | 2026-12-28 | `main@e4e711b` | 按用户指令修复 §10.7 四项引擎/口径缺口并经 PR #14 串行合并（Node `@put/@get` + `ruleBookInfo.init`、双引擎 GBK `charset` 编码、Python S4 发现兜底/换词复核/`\|\|` 独立分支、S5 容器与 tag 链定位）；一次尝试三条真实失效源（中华典藏1、五二书库、第一版主10）全部双引擎 `valid/ENABLE`，另 4 条规则不改自动恢复；门禁 173/173、47/47、223/223、12/12；全程隔离副本、旧源零改动 |
| **v2.12** | 2026-12-28 | `main@65866e5` | 按用户要求重新自查全流程并选「三八小说2」（`https://www.38xs.com|0`）完成校验→抓取→修复→验证闭环（§10.7）：Node 由 `unknown/REVIEW` 修复为 `valid/ENABLE`、发现/详情/目录/正文全通过，搜索列因站点服务端故障仍空；全量门禁 168/168、42/42、223/223、POC 12/12 复核全绿；发现两项引擎缺口（Node 不支持 `@put`/`@get`、Python S4 不回退发现分支），登记为优化建议；全程隔离副本，未改旧源 |
| **v2.11** | 2026-12-28 | `main@65866e5` | 用户判定「旧源好好的，导致不可用只能说明改动有问题」：否决 DEC-01 原破坏性写回与种子库重建，新增 ADR-06「旧源零删除、零强制覆盖」硬约束；量化证据为旧源留存率仅 28.2%/26.8%/14.9%、移除的 283 条中 215 条并非已证实失效；未执行任何数据写回 |
| **v2.10** | 2026-12-28 | `main@65866e5` | 登记用户对三项待决策的回复：① **不授权** `excluded-389.json` 脱敏（扫描命中 1 处按已知残留留档）；③ **不立项** TASK-D 桌面端打包与站点模板库扩展；② 已提交 DEC-01 候选集写回与种子库口径同步的完整影响介绍，等待用户拍板，未执行任何写回 |

---

## 八、已知风险、技术债务与边界

> 基于 `main@8e6fb4c` 真实代码与语料复核，按 P0/P1/P2 分级；**不为制造任务而制造需求**。

| 级别 | 问题 | 证据与影响 | 属性 |
|---|---|---|---|
| **P0** | 无未修复安全漏洞或核心功能不可用 | 生产路径无 `sandbox_compat`；URL 预检、2MiB 流控、脱敏、事务与恢复均有回归测试 | — |
| **P1 · 数据决策** | 权威结论与用户可见数据不一致 | 权威 ENABLE 223，但主导入文件仍 394/246/67（旧口径），Web 种子库 682 条/422 成功（12-27 快照） | 需用户拍板，非工程开发 |
| **P1 · 工程** | 后端持久化任务与备份恢复能力未接入 Web 前端 | `tools/web/public/js` 对 `/api/jobs`、`/api/backup`、`/api/meta` 调用数 **0**；批量校验仍依赖同步长连接 + 本地 700ms 轮询，页面刷新后无法重新附着已持久化任务 | 可独立工程闭环（TASK-A） |
| **P1 · 工程** | 长任务与本地源库保护的 UI 闭环不完整 | `/api/jobs` 提供 `retryJob`/`cancelJob`/重启恢复，`/api/backup` 提供创建/校验/清理/二次确认恢复，但用户只能走 CLI | 同上 |
| **P2 · 兼容性** | 未实现 Java API 与局部规则语义 | `verified.json` 中仍出现 `aesBase64DecodeToString`(10)、`refreshExplore`(8)、`createSymmetricCrypto`(4)、`strToBytes`(3) 等；`t2s` 未含台湾用词排除表、`timeFormatUTC` 未实现；JSONPath 过滤仅 7 个非通过源 | 兼容性优化，影响有限（TASK-C） |
| **P2 · 验证** | 真实站点逐源运行成功率、常驻 worker 收益、跨平台 nobody 降权行为未验证 | `docs/rules-engine/NODE-ENGINE-UPGRADE.md` §7 列为未验证项；在线结果受站点波动影响，不可作为确定性回归 | 长期探索 |
| **P2 · 文档/数据** | 逐条酷阅五列报告缺失、状态文档局部滞后 | `reports/kuyue-retest-meta.json` 仅有汇总；逐条报告依赖仓库外文件；`PROJECT-STATUS.md` 末段仍写 PR #7「保持 open」 | 输入不可得 / MAINT-01 |

**明确不是当前问题**：`sourceRegex`/`replaceRegex`/`webJs`/`preUpdateJs` 等高级字段在真实语料中 0 出现；Web DOM 引用无缺失（7 个未在 HTML 静态存在的 id 均为动态生成）；Web 批量校验已有 700ms 进度轮询而非「无进度」。

### 8.1 持续有效的风险缓解

| 类别 | 风险 | 缓解 |
|---|---|---|
| 数据一致性 | 权威报告、候选集、主导入文件、Web 种子库四套口径并存 | 明确权威优先级（§1.2）；写回与重建须用户决策 + 备份 + 回滚 |
| 在线不确定性 | 站点改版、403、超时、限频导致重跑结果波动 | 礼貌层单根域 1 并发 ≥1000ms；软失败绝不自动禁用；统计口径留痕 |
| 沙箱残余 | 未使用 seccomp / 网络 namespace；`--allow-child-process` 为探针网络所需 | 威胁模型见 `docs/security/P0-SECURITY-AUDIT.md`；并发最坏内存 `并发数 × 256MB`，单实例需限并发 |
| 规则保真 | 未实现 `java.*` API、`@webjs:`、登录态、webView 类能力 | 全部结构化报错或标记 `needs_client_test`，不伪造成功；客户端实测需人工确认 |
| 合规 | 第三方书源规则与成人向内容的技术存档属性 | 见 `docs/PROJECT-STATUS.md` §七免责声明；禁止填入个人凭据 |

---

## 九、附录

### 9.1 关键命令

```bash
# 一键离线回归（Node MVP + DB + Web）
npm run setup && npm test

# Python 权威校验与派生
python3 -m unittest discover -s scripts -p "test_*.py"
python3 scripts/validate_sources.py --input sources/full-670-normalized.json \
  --out reports/670-validation-report.json --mode probe --workers 8 \
  --timeout 8 --max-retries 1 --max-requests 700 --min-host-interval-ms 1000 --refresh
python3 scripts/split_verified.py
python3 scripts/validate_json.py --input sources/verified.json --expected-type -1 --allow-root-collisions
python3 scripts/build_kuyue_sources.py            # 默认 dry-run

# POC 双引擎对照（离线，需先 build-jvm.sh）
KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js

# 启动本地 Web 工具
npm --prefix tools/web start   # http://127.0.0.1:8765
```

### 9.2 核心文档索引

| 文档 | 内容 |
|---|---|
| `README.md` | 快速开始、全流程总览、Web API 一览、目录结构 |
| `docs/PROJECT-STATUS.md` | 阶段总览、资产清单、实测记录、优先级建议、免责声明（末段数字待 MAINT-01 修正） |
| `docs/PRODUCT-PRD.md` / `docs/mvp-prd.md` | 产品与 MVP 需求池、用户故事 |
| `docs/validation-design.md` / `docs/kuyue-alignment-design.md` | S0–S5 与酷阅口径对齐设计 |
| `docs/validation/PARSER-FIX.md` | Python 解析修复与跨引擎差异记录 |
| `docs/rules-engine/COMPATIBILITY-AUDIT.md` / `FINAL-RECOMMENDATION.md` / `POC-COMPARISON.md` | 规则引擎审计、路线结论、双引擎对照 |
| `docs/rules-engine/NODE-ENGINE-UPGRADE.md` / `NODE-TEMPLATE-ALIGNMENT.md` / `THIRD-PARTY-NOTICES.md` | Node 两轮升级、模板对齐、第三方声明 |
| `docs/security/P0-SECURITY-AUDIT.md` | 威胁模型、P0 修复与残余风险 |
| `docs/backend/BACKEND-UPGRADE.md` | 事务/迁移/备份/任务/统一 API 与剩余风险 |
| `docs/WEB-TOOL-DESIGN.md` | 早期 JVM 方案设计（历史方案，已由 POC 否决，仅供追溯） |
| `docs/MASTER-TASK-BOOK.md`（本文件） | 唯一常驻总任务项目书（资料库 + git main + 本地三处同步） |

### 9.3 任务书与验收档案

见 §4.3；历史任务书、验收意见与复审意见已备份归档，当前仅以本文为唯一常驻交接入口。

### 9.4 常用术语表（交接对齐）

| 术语 | 含义 |
|---|---|
| `verdict` / `disposition` | 权威判定的 8 类原因 / 三态启停（ENABLE / REVIEW / QUARANTINE） |
| 软失败 | timeout / auth_required / needs_client_test / unknown，绝不自动禁用 |
| 酷阅五列矩阵 | search / discovery / info / toc / content 诊断标签，不参与启停 |
| `sandbox_compat` | PR #1 前的同进程降级路径，生产路径必须为零 |
| 三类数据边界 | 只读种子库 `tools/db/data/library.sqlite` / 运行库 `.runtime/library.sqlite` / 备份目录 `.runtime/backups` |
| 统一信封 | `/api/v1` 与 `/api/*` 一致的响应封装格式 |

---

## 十、总体检测报告与全面计划（2026-12-28 实测）

> 检测性质：**只读全量体检（历史快照 · v2.1）**，基于远程 `main@8e6fb4c` 的干净克隆执行，未创建分支、未修改远程、未派发任务。所有数字均为当时实测，不以历史文档结论替代。**§10.1 与 §11.4 保留检测/下发当时的基线快照；现行基线与执行结果以 §2.1、§5.1、§11.7、§12 为准。**

### 10.1 检测矩阵与实测结果

| 维度 | 检测方法 | 实测结果 | 判定 |
|---|---|---|---|
| 代码与提交基线 | `git rev-parse HEAD`、PR 列表、提交历史 | `8e6fb4c`；PR #1–#3、#5–#7 全部 merged；**0 open PR / 0 开放 Issue**；179 个跟踪文件、63.86 MB | ✅ |
| Node 回归 | `npm run setup && npm test`（world-traversable 路径） | **149/149**（MVP 102 + DB 32 + Web 15），0 fail | ✅ |
| Python 回归 | `python3 -m unittest discover -s scripts -p "test_*.py"` | **34/34**，0 fail | ✅ |
| POC 双引擎对照 | `bash poc/rules-engine/build-jvm.sh` + `KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js` | **12/12 passed**（JVM startup 68ms） | ✅ |
| 契约校验 | `validate_json.py --input sources/verified.json --expected-type -1 --allow-root-collisions` | **223/223 全部通过** | ✅ |
| 权威报告口径 | 解析 `reports/670-validation-report.json` | 656 条；ENABLE 223 / REVIEW 269 / QUARANTINE 164；`valid` 223、`rule_mismatch` 142、`needs_client_test` 152、`timeout` 29、`unreachable` 44、`auth_required` 39、`invalid` 22、`unknown` 5；**`INTERNAL_ERROR` 0** | ✅ |
| 数据资产 | 统计 `sources/*.json`、候选集、SQLite、证据账本 | 394/246/67 主导入、656 全量、389 剔除、223/575 派生；候选 223/162/14，`writeback_performed=false`；种子库 682/422；`client-verifications.json` `records: []` | ✅ 与 §2.2 一致 |
| 规则语义与静态扫描 | 656 条语料模板解析、ENABLE 规则特征提取 | ENABLE 中 `@js:` 100 源、`<js>` 64 源、`jsLib` 9 源、`java.*` 29 种（Top：`getString` 49、`ajax` 46、`get` 41、`put` 29、`aesBase64DecodeToString` 10、`refreshExplore` 8）；原始 `searchUrl`/`exploreUrl` 含占位符 648/483 条，均由解析层阻断，0 可请求脏 URL | ✅ |
| 安全静态扫描 | `urlGuard.js`/`fetch.js`/`sandboxProcess.js`/`templateParser.js` 审计、凭据模式扫描 | 前三者无 `eval`/`new Function`；`templateParser.js` 仅注释禁止动态执行；生产路径无 `sandbox_compat` 降级；凭据形态扫描发现 **1 处新命中**（见 SEC-01） | ⚠️ 1 项新发现 |
| 前后端闭环 | 前端调用计数 vs 后端路由清单 | 后端 32 条 `/api/*` 路由；前端对 `/api/jobs`、`/api/backup`、`/api/meta`、`/api/v1` 调用 **0**，仅 `/api/library/validate` 4 处 | ⚠️ 已知 P1 |
| 文档一致性 | README / PROJECT-STATUS 口径比对 | 发现 README 1 处核心口径错误、PROJECT-STATUS 6 处旧口径与过时 PR 状态（见 DOC-01） | ⚠️ 1 项新发现 |
| 运行环境 | 不同路径下复测 Node 套件 | `/root` 为 `drwx------` 的深层路径下 36 项 `JS_SANDBOX_ISOLATION_ERROR`；`/workspace` 下 149/149（见 ENV-01） | ⚠️ 1 项新发现 |
| **AI 协作链路（v2.4 专项复测）** | 盘点 prompt 生成 / Agent 回流 / 证据闭环代码与测试，并对 `redactDeep` / `assertNoPlaintextSecrets` / `buildPrompt` 做最小用例复现 | 本地 7 节脱敏 prompt、合并 prompt、5 条后端路由、14 处前端交互点位、7 项相关测试；`assertNoPlaintextSecrets` 可阻断 `result` 中的 Bearer 明文；但敏感键名对字符串值脱敏失效（见 AI-01） | ⚠️ 1 项新发现 |

### 10.2 总体判定与新发现问题

**总体判定：代码与数据基线健康，无未修复 P0，四套回归全绿；可继续迭代，但须先处置本次检测发现的 4 项问题（含 v2.4 AI 链路专项复测新增的 AI-01）。**

| 编号 | 级别 | 问题与证据 | 影响 | 建议处置 |
|---|---|---|---|---|
| **SEC-01** | **P0 已上报 · 数据合规** | `sources/excluded-389.json` 第 66 条「云图有声」的 `authorization` 头内嵌 `YunTu.` 前缀 + 293 字符 HS256 JWT；EX-SEC 已核实为**真实用户会话凭据（已过期）**，全量扫描仅此 1 处 | 该源已剔除、不进入请求路径，但与 README「不包含任何个人账户凭据、密码、GitHub PAT 或 API Token」及脱敏 fail-closed 策略冲突 | **用户选择「仅提交扫描门禁」**：已交付统一凭据形态扫描器；`excluded-389.json` 脱敏待后续书面授权，详见 §10.2.1 |
| **DOC-01** | **P1 · 文档口径** | `README.md:288` 写 `verified.json/not-passed.json = 154/644`、`全量 798 条去重源池`（实测 223/575、656 源池）；`docs/PROJECT-STATUS.md` 6 处旧口径（154/399/103、候选 154/119/13）及末段 PR #7「保持 open」 | README 是用户第一入口，与权威报告直接矛盾，易误导导入与验收 | 修正 README 现行口径；历史阶段记录可标注「历史快照」；末段 PR 状态改为已合并 |
| **ENV-01** | **P2 · 环境约束** | nobody 降权沙箱要求源码路径对低权限用户可遍历；`/root` 为 `drwx------` 时 36 项测试报 `JS_SANDBOX_ISOLATION_ERROR`，`/workspace` 下全绿 | 专家若在私有目录克隆复测，会误判为 P0 回归 | 写入 README / 交接规范：测试与离线校验须在 world-traversable 路径运行 |
| **AI-01**（v2.4 新增） | **P1 · AI 链路脱敏缺口** | `tools/mvp/src/prompt.js` 的 `redactDeep` 字符串分支在 `SENSITIVE_KEYS` 检查前 `return`，敏感键名对字符串值失效；最小复现：`{cookie:"session=abc123456789"}`、`{headers:{Cookie:"a=1; b=2"}}`、`{token:"xyz123"}`、`{options:{headers:{"X-Api-Key":"abcd1234"}}}` 均原样进入 AI 求助 prompt，`assertNoPlaintextSecrets` 未阻断 | 用户一键复制给外部 AI 时可能泄露 Cookie/token/API Key；与「默认全量脱敏、fail-closed」承诺冲突 | 由 EX-AI 按 `PACK-AI` 修复键名脱敏并补误伤回归（规则内合法 `token=` 代码不受影响），同步推进 prompt 深度优化 |

**已排除的误报（无需处置）**：`templateParser.js` 中 `eval` 命中仅为注释中的禁止声明；候选集 `credential_pattern_hits_in_candidates = 3` 为站点 API 规则代码 `token=`（manifest 已标注，非用户凭据）；`.runtime/` 与备份 sqlite 已被 `.gitignore` 排除，仓库仅跟踪 18.5 MB 种子库；`client-verifications.json` 确为 0 条记录（与 §2.2 一致）；`docs/PROJECT-STATUS.md` 中历史阶段的 154/399/103 属当时真实快照，仅需标注避免误读。

### 10.2.1 TASK-0A 交付登记（EX-SEC · 2026-12-28）

> 依据 EX-SEC 交付说明 `SEC-01-性质核实与扫描门禁交付说明.md`（不含任何凭据明文或可还原片段）。**状态：已合并（PR #8 → `main@d9d6f82`）**，扫描门禁已在 `main` 启用；`excluded-389.json` 的真实凭据值待用户书面授权脱敏。

| 项 | 内容 |
|---|---|
| 性质核实 | 「云图有声」第 66 条为**真实用户会话凭据**（`YunTu.` 前缀 + 293 字符 HS256 JWT，`iat=2024-12-12`、`exp=2025-01-11` 已过期，payload 含机构/用户标识与昵称）；按 P0 上报用户 |
| 用户决策 | **仅提交扫描门禁，本次不修改 `excluded-389.json`**；**v2.10 复核确认：不授权脱敏**，维持扫描命中 1 处作为已知残留留档、不阻断门禁（该凭据已过期并按 P0 上报） |
| 交付文件 | `scripts/credential_patterns.json`（统一形态定义 v1.0.0）、`scripts/scan_credentials.py`（默认扫 `sources/` 与 `reports/`，命中退出码 1，仅输出长度与掩码）、`scripts/test_scan_credentials.py`（8 项回归） |
| 形态规则（7 条） | `github_fine_grained_pat`、`github_classic_token`、`bearer_token`、`jwt`、`authorization_header`、`cookie_header`、`session_param`；放行 `<REDACTED>`/`[REDACTED]` 占位符；不按 `token=` 关键词判定，规则代码与 URL 参数不误伤 |
| 分支实测门禁 | world-traversable 路径 `/workspace/ku-sources`：Node **149/149**、Python **42/42**（原 34 + 新增 8）、契约 **223/223**；`git diff main..HEAD --name-only` 仅 3 个新增脚本，禁改边界零改动；`scan_credentials.py --json` 扫 39 文件命中 **1 处**（`sources/excluded-389.json:3758`，`authorization_header` + `jwt`，len=314 掩码），待脱敏授权后归零 |
| 推送与合并结果 | **已解决并合并**：总工程师按本交付说明规格落地 `credential_patterns.json`、`scan_credentials.py`、`test_scan_credentials.py` 三脚本，推送 `fix/sec01-credential-redaction` 并创建 **PR #8**（`mergeable=MERGEABLE / mergeStateStatus=CLEAN`），复核通过后合并入 `main@d9d6f82`；分支实测 Node 149/149、Python 42/42、契约 223/223、扫描 39 文件命中 1（待脱敏授权） |
| 范围外观察（未改动） | 「就去看网」`searchUrl` 头部内嵌历史 `PHPSESSID` 形态 Cookie、「淘悦文化」URL 含静态 `token=` UUID；扫描器按文本形态匹配，JSON 转义内规则头模板（如 `\"Cookie\":\"...\"`）不触发。建议后续单独立项评估，不在本阶段授权范围 |

> **EX-AI 复用接口**：`scripts/credential_patterns.json`（7 条形态定义）与 `scan_credentials.py` 的非误伤设计，供 `PACK-AI` 修复 `redactDeep` 键名脱敏与 `assertNoPlaintextSecrets` 时共用，但两阶段各改各的文件、不跨专家冲突。

### 10.3 全面执行计划（按串行铁律排序）

| 顺序 | 阶段编号 | 目标 | 类型 | 前置条件 | 关键交付 | 验收门禁 |
|---|---|---|---|---|---|---|
| 1a | **TASK-0A**（EX-SEC / `PACK-SEC`） | SEC-01 性质核实 + 统一凭据形态扫描门禁 | 工程（P1） | 性质已核实并 P0 上报；用户选择仅提交扫描门禁 | 3 个扫描脚本、7 条形态规则与 8 项回归（详见 §10.2.1） | **已完成**（PR #8；Node 149/149、Python 42/42、契约 223/223；扫描余 1 处待授权脱敏） |
| 1b | **TASK-0B**（EX-BE / `PACK-BE`） | DOC-01 + ENV-01 文档口径与环境路径说明 | 工程（P1，轻量） | TASK-0A 合并完成（串行） | README 口径纠偏、PROJECT-STATUS 状态修正、world-traversable 路径说明 | **已完成**（PR #9；README 与权威报告一致，门禁数字同步） |
| 1c | **TASK-AI**（EX-AI / `PACK-AI`，重点） | AI-01 脱敏加固 + **prompt 深度优化** | 工程（P1，AI 链路） | 用户确认修复与优化策略 | `prompt.js` v2.0.0、`merge-prompt.js` 差异摘要、8 项回归 | **已完成**（PR #10；Node 157/157、Python 42/42、契约 223/223；API 契约不变） |
| 2 | **DEC-01**（EX-BE / `PACK-BE`） | 候选集写回与种子库口径同步（223/162/14） | 用户数据决策 | 人工复核 `reports/kuyue-candidates/diff.md`；用户明确授权 | 备份、主导入文件写回、种子库重建、`--rollback` 路径 | **原方案已否决**（ADR-06：旧源零删除、零强制覆盖；未执行写回） |
| 3 | **TASK-A**（EX-FE / `PACK-FE`） | Web 前端接入持久化任务与备份恢复 | 工程（P1） | TASK-0A/0B 完成 | 异步 `POST /api/jobs`、刷新重连、任务历史/取消/重试、备份创建/校验/清理/二次确认恢复 | **已完成**（PR #11；Node 159/159、Python 42/42、契约 223/223） |
| 4 | **TASK-B**（EX-FE / `PACK-FE`） | 校验新鲜度与单条刷新闭环 | 工程（P1，小） | TASK-A 稳定 | 步骤 3 与列表过期/规则变更提示、单条重新校验入口 | **已完成**（PR #12；Node 161/161、Python 42/42、契约 223/223） |
| 5 | **TASK-C**（EX-RULE / `PACK-RULE`） | Node 规则引擎兼容性补强 | 工程（P2） | 真实语料证据立项 | `aesBase64DecodeToString`/`refreshExplore`/`createSymmetricCrypto`/`strToBytes`、`JAVA_API_UNSUPPORTED` 分类、7 项语料级离线用例 | **已完成**（PR #13；Node 168/168、Python 42/42、契约 223/223、POC 12/12） |
| 6 | **TASK-D**（EX-FE / EX-RULE 评估） | 桌面端打包与站点模板库扩展 | 探索（P2） | TASK-A/B 稳定且用户场景确认 | 技术选型评估（Tauri 优于 Electron）与真实语料高频站点模板清单 | **已评估、未立项**（结论见 §11.7） |
| 持续 | **GOV-01** | 回归门禁、优化建议闭环、版本与资料库同步 | 治理 | 每次 PR 合并后 | 基线复核、§5 backlog 与 §7.4 版本日志更新、专家交接经验沉淀 | **已执行至 v2.9**（MAINT-01 随 GOV-01 并入 `main@65866e5`；串行制度零例外） |

> **执行结果**：上表规划槽位已按 §11.7 总账串行跑通；DEC-01 原破坏性写回方案与 TASK-D 均已由用户否决（ADR-06），不擅自立项。

> **执行纪律**：上表是规划，不是派发。每一步都必须从该步开始前的最新 `main` 出发，按 §6.2 与 §11.4 对应专家分册生成单阶段 20 节任务书，经用户确认下发后由一名工程师执行；验收通过并经用户授权才能合并，合并后由总工程师更新本文并重新分析下一步。**分册可预先分配给不同专家，但开发槽位始终串行、同一时刻仅一名开发工程师在编。**

### 10.4 统一检测门禁（每次变更后必跑）

```bash
# 环境前提：在 world-traversable 路径（如 /workspace）运行，避免 ENV-01 误判
npm run setup && npm test                                    # 173/173（不低于基线）
python3 -m unittest discover -s scripts -p "test_*.py"       # 47/47
python3 scripts/validate_json.py --input sources/verified.json --expected-type -1 --allow-root-collisions  # 223/223
bash poc/rules-engine/build-jvm.sh && KU_ALLOW_PRIVATE=1 node poc/rules-engine/run-tests.js  # 12/12（涉及规则引擎时必跑）
python3 scripts/scan_credentials.py --json                  # 已在 main 启用；扫 39 文件命中 1（SEC-01 待用户授权脱敏后归零）
```

**静态与口径门禁**：`git diff <base>..HEAD` 对照任务书禁改边界为零；`sources/**` 与 `reports/**` 凭据形态扫描命中 0（后者须在用户授权 `excluded-389.json` 脱敏后达成）；README / PROJECT-STATUS 与权威报告口径一致；656 条语料可请求脏 URL 为 0。

### 10.5 五类专家执行清单（角色编号见 §11.1）

| 角色 | 在检测阶段 | 在计划阶段 | 输出物 |
|---|---|---|---|
| **EX-C 总工程师（治理）** | 组织只读检测、核实证据、定级、更新本文与资料库 | 逐阶段分析、按 §11.4 分册生成 20 节任务书、组织验收与合并后复核 | 检测报告、任务书、验收意见、版本日志 |
| **EX-SEC 安全 / EX-BE 后端 / EX-RULE 规则 / EX-FE 前端 / EX-AI AI** | 对分配到的检测发现提供复现与影响核实 | 领取对应分册，按正式 20 节任务书实现、自测、提交 open PR | 代码/文档改动、测试、PR |
| **独立验收人（从五类专家中指派非开发人）** | 复核新发现的证据与建议级别 | 按 §6.4 清单与 `PACK-REV` 独立复核每个 PR | 验收意见（通过仅表示建议授权合并） |
| **项目决策人** | 确认 SEC-01 token 性质与处置授权 | 点名分配专家分册、拍板 DEC-01 数据写回、下发阶段任务、授权合并 | 明确决策记录 |

### 10.6 收口标准（何时视为全面计划达成）

1. **合规**：`sources/**` 与 `reports/**` 凭据形态残留仅余 SEC-01 已 P0 上报的 1 处（用户 2026-12-28 明确不授权脱敏，按已知残留留档、不阻断门禁），其余 0；README 免责声明与实际数据一致；AI 求助 prompt 敏感键名对字符串值一律脱敏且 fail-closed 断言覆盖常见凭据形态。
2. **口径**：权威报告、候选集、主导入文件、Web 种子库四套口径要么收敛，要么在各入口显式标注差异与权威优先级；按 ADR-06 选择「显式标注 + 旧源零删除、零强制覆盖」，保护实测可用旧源与既有导入直链。
3. **闭环**：Web 前端可完成持久化任务提交/重连/取消/重试与备份恢复，不再只能走 CLI；过期与单条刷新有 UI 入口。
4. **质量**：四套回归门禁持续全绿，无未修复 P0；真实语料静态扫描 0 可请求脏 URL；兼容性的未实现能力全部结构化报错或标记 `needs_client_test`。
5. **治理**：本文与资料库为所有专家的唯一交接入口，每阶段合并后同步更新，优化建议有处可提、有据可查。

### 10.7 全流程自查与单条失效源闭环验证（v2.12 · 2026-12-28）

> 按用户要求对「校验 → 抓取 → 修复 → 验证」全流程重新自查；**全程在隔离临时副本中进行，未改动 `sources/*.json`、`reports/**` 与 `tools/db/data/library.sqlite`**，严格遵守 ADR-06 旧源零删除硬约束。

**全量门禁复核（`main@65866e5`）**：Node `npm test` **168/168**、Python `unittest discover` **42/42**、契约 `validate_json.py` **223/223**、POC 双引擎 **12/12**、凭据形态扫描 39 文件命中 **1 处**（SEC-01 按用户决策留档）；Web 服务以隔离运行库启动，`/api/meta`、`/api/prompt`（模板版本 2.0.0、`scope=compact`）均返回统一信封且正常。

**样本**：权威报告 `https://www.38xs.com|0`（「三八小说2」，`rule_mismatch / CSS_TOKEN_MISS / QUARANTINE`，§5.2 已点名的典型样本）。

| 阶段 | 实测结果 |
|---|---|
| ① 基线校验（Node 单条 CLI） | `unknown / REVIEW`、`all_four_pass=false`；搜索 `EMPTY_SEARCH_RESULT`、发现命中首条书「」（空书名）、详情 `ruleBookInfo.name=failed`、目录 `TOC_EMPTY`、正文跳过；酷阅分组「发现目录失效」 |
| ② 真实抓取（POST 搜索 / GET 发现 / 详情 / 目录 / 正文） | 发现页 `#hotcontent .item` 含 6 本书；详情页 `#info h1` / `#intro` / `#fmimg` 与 `#list dd a`（1635 章）；正文页 `#content` 1759 字。站点搜索 POST `search.html` 对「我的」「杀神」「杀」等均返回 1525 字节「找不到您要搜索的内容」错误页，**属站点服务端搜索故障，非书源规则问题** |
| ③ 隔离修复（仅改 `ruleExplore` / `ruleBookInfo` / `ruleContent`） | `ruleExplore` 改为 `#hotcontent .item` + `dl dt a@href` / `dl dt a@text` / `dl dt span@text`；`ruleBookInfo` 用声明式 `#info h1@text`、`#info p:eq(0) a@text`、`#intro p:eq(0)@text`、`#fmimg img@src` 替换原 `@put`/`@get`；`ruleContent.nextContentUrl` 改 `a:contains(下一页)@href`；`searchUrl` 与 `ruleSearch` 保持原样 |
| ④ 修复后验证 | Node 单条 CLI：`valid / ENABLE / all_four_pass=true`；发现命中「杀神」、详情通过、目录 1635 章、正文命中；契约 `validate_json.py` 单条通过；`/api/prompt` 生成脱敏求助上下文正常。搜索列仍 `EMPTY_SEARCH_RESULT`（站点侧故障） |

**自查发现的两项引擎/口径缺口（登记为优化建议，不擅自改代码）**：
1. **Node 规则引擎不支持 Legado `@put:{...}` / `@get:{...}` 变量绑定**：样本原 `ruleBookInfo.init` 依赖该语法读取 `og:novel:*` 元信息，导致详情列恒定失败；改为声明式 CSS 选择器即通过。建议归入 `PACK-RULE` 兼容性清单（与 TASK-C 同类）。
2. **Python 权威流水线 S4 只走 `searchUrl`，不回退 `exploreUrl`**：同一修复源 Node 判 `valid / ENABLE`，Python `--mode full` 仍判 `rule_mismatch / QUARANTINE / CSS_TOKEN_MISS`（S3/S4 仅探测 `search.html`）；`scripts/validation/templates.py` 的在线探测仅解析 `searchUrl`。建议后续评估「搜索失败时以发现分支兜底」并与 Node 双分支口径对齐，避免离线判定与实测结论冲突。

> **后续状态（v2.13 · PR #14）**：上述两项缺口及迭代中发现的 GBK `charset` 编码、Python `||`/S5 容器定位缺口均已修复并通过回归，详见 §10.8。

### 10.8 缺口修复与三条失效源批量迭代闭环（v2.13 · PR #14 · 2026-12-28）

> 依用户「修复缺口，然后一次再尝试三条，迭代优化一下」指令执行；**全程在隔离临时副本与独立分支 `fix/dual-engine-put-get-and-explore-fallback` 中完成，未改动 `sources/*.json`、`reports/**` 与 `tools/db/data/library.sqlite`**，ADR-06 旧源零删除硬约束零例外。

**一、已修复的四项引擎/口径缺口（PR #14 → `main@e4e711b`）**

| # | 缺口 | 修复内容 |
|---|---|---|
| 1 | Node 不支持 Legado `@put:{...}` / `@get:{...}`、`ruleBookInfo.init` 未执行 | 新增 `splitPutRule`/`parsePutMap`/`resolveGetVars`/`applyPutMap`（`rules.js`），支持独立 `@get` 字面量、`##` 替换、内嵌 URL 模板与 JSON 分支；`check.js` 为每条书源建立共享 `vars`，在 `info.name` 之前执行 `ruleBookInfo.init`；并补齐 `[attr~=a\|b]` 包含语义（语料共 227 条书源使用 `@put`/`@get`） |
| 2 | `searchUrl` 尾部选项 `charset` 未用于编码 `{{key}}` | Node `templateParser.js`（`iconv-lite`）与 Python `templates.py` 同步按 `GBK`/`GB2312`/`GB18030` 等编码百分号输出，修复 GBK 搜索站一律返回空结果 |
| 3 | Python S4 只走 `searchUrl`，不回退发现分支 | `probe.py` 新增 `run_explore_fallback`（S4 失败且发现 URL/bookList 为声明式时兜底）与 `run_s5(branch=...)`；`validate_sources.py` 在 S4 失败时依次尝试常用中文词与发现分支，S5 从命中分支继续抽检 |
| 4 | Python S4 `\|\|` 分支求交集、S5 链接提取误取导航 | S4 按 `\|\|` 独立判分支；S5 首跳按 `bookList` 容器、章节跳按 `chapterList` 容器与 Legado `tag.dl@tag.dd` 标签链定位；标签链与嵌套 div 块改为深度计数提取 |

**二、一次三条失效源迭代闭环（权威报告原判 `QUARANTINE`）**

| 样本 | 基线 | 根因 | 修复动作（隔离副本） | 最终验证 |
|---|---|---|---|---|
| **中华典藏1** `https://www.diancang.xyz\|0` | Node `needs_client_test/REVIEW`（`ruleToc.chapterList` 含 `<js>` 切片）；Python `rule_mismatch/QUARANTINE` | `<js>` 用正则截取 `<div class="clearfix"></div>` 区间；Python `abc123` 探测词无结果、`\|\|` 分支求交集 | `ruleToc.chapterList` 改声明式 `#booklist li.list-group-item`，`chapterName=a@text`、`chapterUrl=a@href`；配合引擎缺口 #3/#4 | Node **`valid/ENABLE`（12 章、正文 225 字）**；Python **`valid/ENABLE`（S0/S2/S3/S4/S5 全过）** |
| **五二书库** `https://www.52shuku123.org\|0` | `unknown/REVIEW`（`搜索失效`，gb18030 4788 字节空结果） | 搜索表单 `charset=GBK`，工具把 `{{key}}` 按 UTF-8 发送导致站点查无此书 | **规则一字未改**，由引擎缺口 #2 修复后自动通过 | Node **`valid/ENABLE`**（首条「系统养崽：我的阿贝贝是暴君？」）；Python **`valid/ENABLE`（S0/S2/S3/S4/S5 全过）** |
| **第一版主10** `https://www.111bz.cc\|0` | `unknown/REVIEW`（`搜索失效`，gb18030 4394 字节） | ① GBK 关键词编码错误；② `ruleSearch.bookList=tag.tbody.0@id.nr` 依赖隐式 `<tbody>`，真实 `#nr` 是 `<tr>` | 引擎修复 #2/#4 + `ruleSearch` 改 `#nr` / `td.odd.0@tag.a@href` / `td.odd.0@tag.a@text` / `td.odd.1@text` / `td.even.0@tag.a@text` | Node **`valid/ENABLE`**（首条「我的野蛮王妃」，30 章）；Python **`valid/ENABLE`（S0/S2/S3/S4/S5 全过）** |

**三、回归与外溢收益**：另 4 条权威报告原判 `QUARANTINE` 的书源在引擎修复后**规则不改直接转 `valid/ENABLE`**（笔趣阁132 `biquge7.xyz`、笔趣阁70 `m.biquge.one`、逐浪小说 `zhulang.com`，以及保留原始 `@put/@get` 详情规则的三八小说2 `38xs.com`）；4 条因站点服务端故障/超时无法修复（壹二小说 `20xs.org`、梧桐中文 `wtzw.com`、九一中文 `91zww.com`、次元姬网 `ciyuanji.com`），均按软失败留档不禁用。

**最终门禁（`main@e4e711b`）**：Node `npm test` **173/173**（新增 `putGetCompat.test.js` 4 项 + GBK charset 1 项）、Python `unittest discover` **47/47**（新增 `test_explore_fallback.py` 5 项）、契约 **223/223**、POC 双引擎 **12/12**、凭据形态扫描 39 文件命中 **1 处**（SEC-01 按用户决策留档）。

---

## 十一、五类专家分工与可分配任务书分册（按角色派发）

> 本章把 §5 队列与 §10.3 计划收敛为**安全、后端、规则、前端、AI 五类专家分册**，每份按 §6.2 的 20 节结构预填，做到「点名专家 → 补齐动态字段 → 下发即可开工」。总工程师与验收复核为治理职能，不单列开发分册。
> **AI 部分定位**：AI 专家分册以 **prompt 深度优化** 为重点，同时消除 AI-01 脱敏缺口；项目不内置模型、不自动外发数据。
> **制度边界**：分册可预先分配、可由不同专家各自准备，但**开发槽位严格串行**——同一时刻只允许一名开发工程师持有一份已下发任务书；验收由总工程师从五类专家中指派非本阶段开发人执行。

### 11.1 五类专家角色登记册（Roster）

| 角色编号 | 专家岗位 | 专业胜任域 | 主责模块 / 写权限 | 可领取分册 |
|---|---|---|---|---|
| **EX-SEC** | 安全专家 | 凭据脱敏、fail-closed、静态扫描门禁 | `sources/excluded-389.json`（授权后）、凭据形态扫描脚本与测试 | `PACK-SEC` |
| **EX-BE** | 后端专家 | 数据口径与写回、SQLite 种子库、后端 API 契约、Python 权威流水线、状态文档 | `sources/all\|books\|manga.json`（授权后）、`tools/db/**`、`scripts/validation/**`、`README.md`、`docs/PROJECT-STATUS.md`、`.gitignore` | `PACK-BE` |
| **EX-RULE** | 规则专家 | Legado / Legado-MD3 规则语义、模板解析、JS 沙箱、`java.*` binding | `tools/mvp/src/{jsRuntimeCore,jsonPath,rules,check,templateParser}.js`、`docs/rules-engine/**` | `PACK-RULE` |
| **EX-FE** | 前端专家 | 本地 Web UI、后端 API 契约、敏感操作二次确认、AI 交互 UI | `tools/web/public/**`、必要的 API 契约适配 | `PACK-FE` |
| **EX-AI** | **AI 专家（重点）** | 本地脱敏 prompt 设计与优化、Agent 回流契约、客户端证据闭环 | `tools/mvp/src/prompt.js`、`tools/db/merge-prompt.js`、`tools/db/client-merge.js`、`scripts/client_evidence.py`、AI 路由契约与 prompt 回归快照 | `PACK-AI` |

**治理职能（非开发分册）**：EX-C 总工程师负责分析、任务书编制、验收组织与版本治理；独立验收人由总工程师从上述五类专家中指派**非本阶段开发人**，按 §6.4 与 §11.5 `PACK-REV` 执行，出具意见后仅表示「建议授权合并」。

### 11.2 阶段 → 专家 → 分册分配矩阵（串行槽位）

| 槽位 | 阶段编号 | 分配专家 | 分册编号 | 依赖 / 触发条件 | 验收人 |
|---|---|---|---|---|---|
| 1 | **TASK-0A**（**已完成 · PR #8**） | EX-SEC | `PACK-SEC` | 扫描门禁已合并 `main@d9d6f82`；真实凭据待授权脱敏 | 指派非开发人 |
| 2 | **TASK-0B**（**已完成 · PR #9**） | EX-BE | `PACK-BE` | README / PROJECT-STATUS 口径纠偏与环境路径说明已合并 | 指派非开发人 |
| 3 | **TASK-AI**（**已完成 · PR #10**，重点） | EX-AI | `PACK-AI` | AI-01 修复与 prompt 深度优化已合并 | 指派非开发人 |
| 4 | **DEC-01**（**原方案已否决**） | EX-BE | `PACK-BE` | ADR-06 旧源零删除、零强制覆盖；如需纯增补新源另行确认 | 指派非开发人 |
| 5 | **TASK-A**（**已完成 · PR #11**） | EX-FE（EX-BE 协同契约） | `PACK-FE` | Web 持久化任务与备份恢复已合并 | 指派非开发人 |
| 6 | **TASK-B**（**已完成 · PR #12**） | EX-FE | `PACK-FE` | 新鲜度提示与单条刷新已合并 | 指派非开发人 |
| 7 | **TASK-C**（**已完成 · PR #13**） | EX-RULE | `PACK-RULE` | Node 规则引擎加密/字节数组 API 补强已合并 | 指派非开发人 |
| 8 | **MAINT-01 / OBS-01** | EX-BE / EX-RULE | `PACK-BE`·`PACK-RULE` | 随上述任一阶段并入，不单独建分支 | 指派非开发人 |
| 9 | **TASK-D** | EX-FE / EX-RULE（视选型） | 评估型 | TASK-A/B 稳定且用户场景确认；先评估后立项 | 指派非开发人 |

### 11.3 分册派发规则（可分配 ≠ 并行）

1. **预分配**：用户可一次点名多类专家的分册（如「EX-SEC 负责 0A，EX-AI 准备 PACK-AI，EX-FE 准备 PACK-FE」），便于提前读文档、核证据。
2. **正式下发**：每次仅下发**当前槽位的一份**分册。总工程师基于该槽位开始前的最新 `main`，补齐第 4 节（基线哈希）、第 5 节（指定分支名）与「用户决策说明」，经用户确认下发后生效。
3. **唯一开发者**：同一时刻仅一名开发工程师建分支、写代码、提交 open PR；其他专家不得并行建分支或改 `main`。
4. **独立验收**：PR open 后由总工程师指派非开发人按 §6.4 与 `PACK-REV` 复核；验收通过仅表示「建议授权合并」，合并须用户明确授权。
5. **合并后同步**：由 EX-C 更新本文 §2 基线、§4 总账、§5 队列状态、§7.4 版本日志与资料库共享文档，再进入下一槽位。

### 11.4 五类可分配任务书分册（按 §6.2 的 20 节预填）

> 第 4、5 节为动态字段，下发时由 EX-C 按当时最新 `main` 与约定分支名补齐；其余字段为常驻预填约束，激活时不得放宽。

#### PACK-SEC｜EX-SEC 安全专家｜SEC-01 凭据形态脱敏与 fail-closed 门禁

| 节 | 预填内容 |
|---|---|
| 1 工程师名称与专业方向 | **EX-SEC 安全专家**（用户点名后填入具体人选） |
| 2 项目背景 | README 声明「不包含任何个人账户凭据、密码、GitHub PAT 或 API Token」，校验与导出链路执行脱敏 fail-closed |
| 3 当前项目状态 | `main@8e6fb4c`；四套回归全绿（Node 149/149、Python 34/34、POC 12/12、契约 223/223），无未修复 P0；SEC-01 与 AI-01 为总体检测新发现 |
| 4 当前 main 基线 | `8e6fb4c`（下发时以最新 `main` 哈希为准） |
| 5 指定开发分支 | 下发时指定，建议 `fix/sec01-credential-redaction` |
| 6 当前阶段目标 | 在用户确认 token 性质后消除 `sources/**` 与 `reports/**` 中 1 处 JWT 形态残留，并输出统一凭据形态扫描门禁，使命中数归零 |
| 7 问题分析及其证据 | `sources/excluded-389.json` 中「云图有声」（`https://library.yuntuys.com/`）的 `authorization` 头内嵌 293 字符 JWT 形态字符串（`eyJ0eXAi...`）；全量 `sources/*.json` 与 `reports/*.json` 仅此 1 处，该源已剔除、不进入请求路径。另 AI-01 显示 `redactDeep` 键名脱敏不可达（由 EX-AI 修复），两处须共用同一凭据形态定义 |
| 8 具体开发任务 | ① 按用户决策把该 `authorization` 值替换为 `<REDACTED>` 或公共占位串，不改变剔除原因与分级；② 输出统一凭据形态扫描规则与回归用例（PAT / ghp_ / Bearer / JWT / Cookie / `session=`），供 §10.4 门禁与 EX-AI 复用；③ 输出脱敏前后核对说明（不含明文） |
| 9 涉及的文件和模块 | `sources/excluded-389.json`；凭据形态静态扫描脚本与对应测试 |
| 10 预期实现方案 | 最小数据改动 + 统一扫描门禁；不触碰请求路径与引擎代码 |
| 11 允许调整的范围 | 仅限上述 1 条脱敏值、扫描/测试脚本与门禁命令清单 |
| 12 禁止修改的范围 | `sources/full-670-normalized.json`、`sources/all\|books\|manga.json`、`reports/**`、`scripts/validation/**` 判定与引擎逻辑、`tools/mvp/src/**`、`tools/web/**`、安全策略 |
| 13 兼容性要求 | 656/389 条数与 L0–L3 分级口径不变；`validate_json.py` 契约校验不回退 |
| 14 安全要求 | 脱敏 fail-closed；PR 描述、提交信息、测试日志与报告不得出现原 token 明文；不得放宽安全策略 |
| 15 测试要求 | Node 149/149、Python 34/34、契约 223/223；`sources/**` + `reports/**` 凭据形态扫描命中 0；world-traversable 路径运行 |
| 16 验收标准 | 上述测试全绿；静态扫描回归用例可复现命中 0；`git diff` 仅含授权范围；按 `PACK-REV` 验收通过 |
| 17 文档更新要求 | README 免责声明同步由 EX-BE 在 `PACK-BE` 统一修改，避免跨专家改同一文件 |
| 18 交付内容 | open PR + 脱敏核对说明（无明文）+ 扫描输出与统一形态规则 |
| 19 PR 要求 | 基于最新 `main` 建独立分支，目标 `main`，关联 §10 SEC-01；**不自行合并** |
| 20 已知风险和注意事项 | token 性质未获用户确认前不得动手；若判定为真实个人凭据，立即按 P0 上报用户并优先处置 |

#### PACK-BE｜EX-BE 后端专家｜口径纠偏、数据写回与后端契约

| 节 | 预填内容 |
|---|---|
| 1 工程师名称与专业方向 | **EX-BE 后端专家**（用户点名后填入具体人选） |
| 2 项目背景 | 权威判定与用户可见四套口径并存；后端承载持久化任务、备份恢复、种子库与 Python 权威流水线 |
| 3 当前项目状态 | `main@8e6fb4c`；权威报告 656 条、ENABLE 223、`INTERNAL_ERROR 0`；DOC-01/ENV-01 待纠偏，DEC-01 待用户决策 |
| 4 当前 main 基线 | `8e6fb4c`（下发时以最新 `main` 哈希为准） |
| 5 指定开发分支 | 按子任务下发时指定，建议 `docs/fix-status-and-readme`、`data/writeback-kuyue-candidates` |
| 6 当前阶段目标 | 按子任务完成 DOC-01+ENV-01 口径纠偏、DEC-01 写回与种子库同步（用户授权后）、后端 API 契约适配与 MAINT-01 维护 |
| 7 问题分析及其证据 | `README.md:288` 写 `154/644`、`全量 798`（实测 223/575、656）；`docs/PROJECT-STATUS.md` 6 处旧口径与末段 PR #7「保持 open」；nobody 沙箱在私有路径下 36 项 `JS_SANDBOX_ISOLATION_ERROR`；主导入 394/246/67 vs 候选 223/162/14（`writeback_performed=false`），种子库 682/422；后端 32 条 `/api/*` 路由，前端对 `/api/jobs`、`/api/backup`、`/api/meta` 调用 0 |
| 8 具体开发任务 | ① 修正 README 与 PROJECT-STATUS 现行口径、PR 状态，标注历史快照，写入 world-traversable 路径说明；② 如用户授权 DEC-01：复核 `diff.md` → 备份 → 写回 → `validate_json.py` → 种子库重建 → `--rollback` 演练；③ 必要时为 `PACK-FE` 提供 `/api/jobs`、`/api/backup` 契约适配（保持统一信封与 `/api/v1` 别名）；④ 顺手清理 `templates.py` 重复 docstring、评估备份目录 `.gitignore` |
| 9 涉及的文件和模块 | `README.md`、`docs/PROJECT-STATUS.md`、`sources/all.json`/`books.json`/`manga.json`、`tools/db/**`、`scripts/validation/templates.py`、`.gitignore` |
| 10 预期实现方案 | 以权威报告为唯一口径源；写回先备份后执行并提供回滚；后端契约保持兼容 |
| 11 允许调整的范围 | 仅限上述范围，按子任务单独下发、单独验收 |
| 12 禁止修改的范围 | `sources/full-670-normalized.json`、`sources/excluded-389.json`（EX-SEC 主责）、`reports/670-validation-report.json`、判定矩阵与软失败规则、安全策略、`tools/mvp/src/**`、`tools/web/public/**`；**未经用户明确授权严禁写回** |
| 13 兼容性要求 | 导入文件契约全通过；写回前后条数与口径留痕；API 统一信封与 `/api/v1` 别名不回退；历史快照标注不抹除 |
| 14 安全要求 | 备份与回滚路径可验证；不输出凭据明文；不放宽脱敏与限频策略 |
| 15 测试要求 | Node 149/149、Python 34/34、契约 223/223、POC 12/12（涉及规则流水线时）；world-traversable 路径运行 |
| 16 验收标准 | 文档与权威报告 223/575/656 一致；ENV-01 说明可见；如执行 DEC-01 则回滚演练成功、Web 视图确认；禁改边界零 diff；按 `PACK-REV` 验收通过 |
| 17 文档更新要求 | 由 EX-C 同步总任务项目书 §2.2、§4.1、§7.4 与三处同步状态 |
| 18 交付内容 | open PR + 口径对照表（写回时附备份与回滚说明） |
| 19 PR 要求 | 基于最新 `main` 建独立分支，目标 `main`，关联 DOC-01 / ENV-01 / DEC-01；**不自行合并** |
| 20 已知风险和注意事项 | DEC-01 移除 283/394、180/246、57/67，须用户先复核 `diff.md`；不得为迁就旧文档改写权威数字 |

#### PACK-RULE｜EX-RULE 规则专家｜Node 规则引擎兼容性补强

| 节 | 预填内容 |
|---|---|
| 1 工程师名称与专业方向 | **EX-RULE 规则专家**（用户点名后填入具体人选） |
| 2 项目背景 | Node 单条工具以 Legado / Legado-MD3 为语义基准，部分 `java.*` API 与用词表尚未实现，目前以结构化报错或 `needs_client_test` 保守处理 |
| 3 当前项目状态 | `main@8e6fb4c`；PR #5、#7 已完成两轮升级；Node 149/149、POC 12/12；上游语义基准 `HapeLee/legado-with-MD3@0fa3bcb` |
| 4 当前 main 基线 | `8e6fb4c`（下发时以最新 `main` 哈希为准） |
| 5 指定开发分支 | 下发时指定，建议 `feat/node-rules-compat-round2` |
| 6 当前阶段目标 | 按真实语料频次与上游语义补齐 ENABLE 源常用 API、用词表与边缘诊断，不引入 JVM、不伪造结果 |
| 7 问题分析及其证据 | `verified.json` 中仍出现 `aesBase64DecodeToString`(10)、`refreshExplore`(8)、`createSymmetricCrypto`(4)、`strToBytes`(3)；`timeFormatUTC` 未实现，`t2s` 缺台湾用词排除表；JSONPath 过滤 `[?(@.x)]` 仅 7 源且全为 REVIEW/QUARANTINE，不宜作主线；OBS-01 含 `error_kind` 透传与 `options.headers` 占位符汇总 |
| 8 具体开发任务 | ① 逐项对照上游补齐上述高频 API 与 `t2s`/`timeFormatUTC`；② 补真实语料离线用例（含 Java 集合返回类型 `.size()`/`.get(i)`/`.toArray()` 等用法验证）；③ 按 OBS-01 证据完善边缘诊断；④ 仍不支持的能力保持结构化报错或 `needs_client_test` |
| 9 涉及的文件和模块 | `tools/mvp/src/jsRuntimeCore.js`、`jsonPath.js`、`rules.js`、`check.js`、`templateParser.js`；离线语料用例；`docs/rules-engine/**` |
| 10 预期实现方案 | 上游语义逐项映射 + 语料级离线验证；严禁放宽沙箱与网络出口 |
| 11 允许调整的范围 | 仅限规则引擎未实现能力、对应离线测试与兼容性文档 |
| 12 禁止修改的范围 | `urlGuard.js`/`fetch.js`/`sandboxProcess.js` 权限与限额放宽、生产路径 `sandbox_compat` 降级、`sources/**`、`reports/**`、引入 JVM 生产引擎、放宽脱敏 fail-closed、`tools/mvp/src/prompt.js`（EX-AI 主责） |
| 13 兼容性要求 | PR #5/#7 已覆盖语义与模板解析不回退；656 条语料静态扫描 0 可请求脏 URL |
| 14 安全要求 | 所有新增网络调用走 `guardedHttpRequest`/`guardedHttpGet` 与统一请求预算；2MiB payload / 256MB 堆上限不变 |
| 15 测试要求 | Node `npm test` ≥149/149；POC 双引擎 12/12；Python 34/34 不下降；新增真实语料离线用例；world-traversable 路径运行 |
| 16 验收标准 | 目标 API 语料级用例通过；未实现能力仍结构化报错；零 `sandbox_compat` 降级；禁改边界零 diff；按 `PACK-REV` 验收通过 |
| 17 文档更新要求 | 在 `docs/rules-engine/**` 更新兼容性矩阵与已验证/未验证清单 |
| 18 交付内容 | open PR + 语料级用例与对照证据 + 兼容性文档 |
| 19 PR 要求 | 基于最新 `main` 建独立分支，目标 `main`，关联 §10 TASK-C；**不自行合并** |
| 20 已知风险和注意事项 | §4.2 PR #5 验收 B2/B3/B4 三类坑点必须逐条规避（集合返回类型、真实调用路径 payload、请求预算绕过） |

#### PACK-FE｜EX-FE 前端专家｜持久化任务、备份恢复与新鲜度闭环

| 节 | 预填内容 |
|---|---|
| 1 工程师名称与专业方向 | **EX-FE 前端专家**（用户点名后填入具体人选） |
| 2 项目背景 | 本地 Web 工具已具备持久化任务、备份恢复与统一信封后端，但前端尚未接入；用户只能走 CLI，且看不到校验新鲜度 |
| 3 当前项目状态 | `main@8e6fb4c`；后端 32 条 `/api/*` 路由完整；前端对 `/api/jobs`、`/api/backup`、`/api/meta` 调用数 **0**；DB 已有 `last_checked_at`、`RULES_CHANGED`、due 筛选 |
| 4 当前 main 基线 | `8e6fb4c`（下发时以最新 `main` 哈希为准） |
| 5 指定开发分支 | 下发时指定，建议 `feat/web-persistent-jobs-backup`（新鲜度另开子阶段） |
| 6 当前阶段目标 | 接入持久化任务与备份恢复，补新鲜度提示与单条刷新；AI 交互中 prompt 展示/复制/回填 UI 归本分册，prompt 内容生成与脱敏归 `PACK-AI` |
| 7 问题分析及其证据 | 批量校验仍依赖同步长连接 `await api('/api/library/validate')` + 本地 700ms 轮询，页面刷新后无法重新附着已持久化任务；`/api/jobs` 已提供 `retryJob`/`cancelJob`/重启恢复/并发上限/幂等键，`/api/backup` 已提供 `VACUUM INTO` 创建/校验/保留/二次确认恢复；前端 AI 交互点位 14 处 |
| 8 具体开发任务 | ① 批量校验改为异步 `POST /api/jobs`、刷新重连、任务历史/取消/重试；② 备份创建/校验/清理与二次确认恢复；③ 步骤 3 与列表过期/规则变更提示、单条重新校验入口；④ 保持统一信封与 `/api/v1` 别名；⑤ 配合 EX-AI 的 prompt 优化，在前端展示 `scope`/`goal`/截断提示（不改 prompt 生成逻辑） |
| 9 涉及的文件和模块 | `tools/web/public/**`；必要的 API 契约适配（EX-BE 协同） |
| 10 预期实现方案 | 复用 PR #2 已测试 API，补齐前端状态机与确认交互；恢复操作必须二次确认防误触 |
| 11 允许调整的范围 | 仅前端页面/脚本/样式与交互测试 |
| 12 禁止修改的范围 | `sources/**`、`reports/**`、`tools/db/data/**`、`.runtime/**`、后端持久化与备份实现、安全网络策略、`tools/mvp/src/prompt.js` 与 `tools/db/merge-prompt.js`（EX-AI 主责） |
| 13 兼容性要求 | 既有 3 步向导、源库管理、详情抽屉与统一信封不回退；`/api/v1` 别名保留；与 TASK-A 任务状态一致 |
| 14 安全要求 | 恢复操作二次确认；不新增绕过本机回环或放宽安全策略的调用；不提交凭据明文 |
| 15 测试要求 | Node `npm test` ≥149/149（含新增前端/交互测试）、Python 34/34 不下降；world-traversable 路径运行 |
| 16 验收标准 | 异步提交、刷新重连、取消/重试、备份创建/校验/清理、恢复二次确认、过期提示与单条刷新均可复现；禁改边界 `git diff` 为零；按 `PACK-REV` 验收通过 |
| 17 文档更新要求 | PR 描述列出 API 契约与交互路径；由 EX-C 同步 §3.2 与 §8 |
| 18 交付内容 | open PR + 交互复现步骤 + 新增测试 |
| 19 PR 要求 | 基于最新 `main` 建独立分支，目标 `main`，关联 TASK-A / TASK-B；**不自行合并** |
| 20 已知风险和注意事项 | DEC-01 口径须先定，避免 UI 基于旧口径开发；恢复为高风险操作必须防误触 |

#### PACK-AI｜EX-AI AI 专家｜脱敏加固 + prompt 深度优化（本轮重点）

| 节 | 预填内容 |
|---|---|
| 1 工程师名称与专业方向 | **EX-AI AI 专家**（用户点名后填入具体人选） |
| 2 项目背景 | README 首屏定位「改不动就一键复制脱敏上下文找 AI 帮忙」；AI 链路**只在本地生成脱敏 Markdown 供用户复制给外部 AI / Agent**，不内置模型调用、不自动外发。prompt 质量直接决定用户修规则与合并书源的成功率，是本阶段优化重点 |
| 3 当前项目状态 | `main@8e6fb4c`；Node 149/149、Python 34/34；AI 链路相关测试 7 项全绿；`data/client-verifications.json` 为 0 条；**AI-01** 为 v2.4 专项复测发现 |
| 4 当前 main 基线 | `8e6fb4c`（下发时以最新 `main` 哈希为准） |
| 5 指定开发分支 | 下发时指定，建议 `feat/ai-prompt-optimization` |
| 6 当前阶段目标 | **双目标**：① 消除 AI-01 脱敏缺口并保证 fail-closed；② 深度优化单条求助 prompt 与合并 prompt 的结构、上下文精度、返回契约与长度预算，使输出结果可直接被 AI 消费并粘贴回工具复验 |
| 7 问题分析及其证据 | **P0 脱敏**：`tools/mvp/src/prompt.js`（121 行）的 `redactDeep` 字符串分支在 `SENSITIVE_KEYS` 检查前 `return`，键名脱敏对字符串值不可达；最小复现 `{cookie:"session=abc123456789"}`、`{headers:{Cookie:"a=1; b=2"}}`、`{token:"xyz123"}`、`{options:{headers:{"X-Api-Key":"abcd1234"}}}` 均原样进入 prompt，`assertNoPlaintextSecrets` 未阻断。<br>**P1 prompt 现状与可优化点**：① `scope` 仅 `full`/`rules_only`，`full` 附全量脱敏 JSON（`exploreUrl` 截断 1500 字符）、`rules_only` 仅 9 字段（800 字符），无法聚焦失败环节；② `goal` 仅字符串拼接，第 7 节默认诉求固定，缺少结构化任务模板；③ `steps` 的 `s.value` 截断 140 字符，未携带失败环节的最小可复现上下文（方法、模板解析结果、白名单 headers、`error_kind`）；④ `steps`/`sandbox_events` 无条数上限、无字符/token 预算提示；⑤ 第 7 节仅要求「用 ```json 代码块包裹」，缺少返回契约约束（字段白名单、禁止臆造、保持 `bookSourceUrl`/`bookSourceType`、解释 `[REDACTED]`）；⑥ `tools/db/merge-prompt.js`（80 行）有 5 条合并要求，但缺逐组差异摘要与「已校验成功条优先」标记；⑦ 无 prompt 模板版本 ID 与回归快照，迭代不可比对。链路另含 `client-merge.js`（128 行）、`client_evidence.py`（382 行）、5 条后端路由与 14 处前端交互点位 |
| 8 具体开发任务 | **P0**：① 修正 `redactDeep` 使 `SENSITIVE_KEYS` 对字符串值生效（键名优先脱敏），加固 `assertNoPlaintextSecrets` 覆盖 `session=`/`Cookie:` 等形态，保护规则内合法 `token=` 代码免误伤（与 EX-SEC 共用凭据形态定义）。<br>**P1（prompt 优化重点）**：② `scope` 新增 `compact`：只输出失败环节 + 相关规则字段 + 最小 JSON，兼容 `full`/`rules_only`；③ `goal` 支持结构化模板（修规则 / 定位超时与脚本 / 合并规则）并补「最小可复现上下文」段；④ 第 7 节增加返回契约约束与 `[REDACTED]` 语义引导（如需登录态请说明客户端环境，禁止索要凭据）；⑤ 为 `steps`/`sandbox_events`/JSON 增设长度预算与显式「已截断 N 项」及字符/估算 token 数；⑥ `buildMergePrompt` 增加逐组差异摘要与已校验成功条优先标记；⑦ 增加 prompt 模板版本 ID、回归快照与契约测试。<br>**P2**：⑧ 核查 `s2-paste-ai` 表单回填与 `apply-merge` 契约预校验是否完整阻断含凭据的 Agent 返回 |
| 9 涉及的文件和模块 | `tools/mvp/src/prompt.js`、`tools/db/merge-prompt.js`、`tools/db/client-merge.js`、`scripts/client_evidence.py`；`tools/web/server.js`（仅 AI 路由必要适配）；prompt 回归快照与测试；前端展示字段变更由 EX-FE 配合 |
| 10 预期实现方案 | 最小侵入修复 + 结构化 prompt 模板 + 回归快照；保持 7 节主结构与本地生成原则，不接外部模型 API |
| 11 允许调整的范围 | 仅限上述脱敏/断言、prompt 模板与上下文组织、AI 路由契约适配、合并 prompt、回归快照与测试 |
| 12 禁止修改的范围 | `sources/**`、`reports/**`、`tools/db/data/**`、`.runtime/**`、`urlGuard.js`/`fetch.js`/沙箱权限、判定矩阵与软失败策略；**不接入外部 AI 模型 API、不自动外发任何数据** |
| 13 兼容性要求 | `/api/prompt`、`/api/evidence`、`/api/evidence/status`、`/api/library/merge-prompt`、`/api/library/apply-merge` 响应契约不变；`scope=full\|rules_only` 与 7 节结构向后兼容；656 条语料中合法规则内 `token=` 代码不被误伤 |
| 14 安全要求 | 脱敏 fail-closed 不可放宽；测试夹具不得使用真实凭据；prompt 顶部隐私提醒保留；输出中不得含 PAT / ghp_ / Bearer / JWT / Cookie 明文 |
| 15 测试要求 | Node `npm test` ≥149/149（含脱敏、误伤回归、prompt 回归快照与契约测试）、Python 34/34、契约 223/223；world-traversable 路径运行 |
| 16 验收标准 | 第 7 节 4 组复现输出全部 `[REDACTED]`；规则内 `token=` 代码保留；`assertNoPlaintextSecrets` 阻断 Bearer/PAT/ghp_/JWT/`session=`；`compact` 输出聚焦失败环节且带返回契约与长度预算；合并 prompt 含差异摘要；模板版本 ID 与回归快照可复现；API 契约不变；禁改边界零 diff；按 `PACK-REV` 验收通过 |
| 17 文档更新要求 | PR 描述列出 prompt 优化前后对照、脱敏覆盖范围与误伤验证；由 EX-C 同步 §10.2 AI-01 状态与 §7.4 日志 |
| 18 交付内容 | open PR + prompt 优化前后对照样例 + 回归快照 + 契约不变说明 |
| 19 PR 要求 | 基于最新 `main` 建独立分支，目标 `main`，关联 §10 AI-01 与 TASK-AI；**不自行合并** |
| 20 已知风险和注意事项 | 修复键名脱敏时须区分敏感键与站点公开 API 的 `token=` 规则代码；prompt 精简不得丢失复现所必需的错误上下文；`data/client-verifications.json` 仍为 0 条，客户端实测须人工 `--confirm` 升级，不得借本阶段写入未确认证据 |

#### TASK-D 桌面端打包与站点模板库扩展（评估型，不预填实现）

> **先评估、后立项**：依赖 TASK-A/B 稳定与用户使用场景确认，技术选型未定，不预设实现方案、不提前建分支。用户确认场景后，由 EX-C 按 §6.2 生成正式 20 节任务书并指定 EX-FE / EX-RULE 承接。

### 11.5 交接接口与独立验收清单

| 上游 → 下游 | 交付物 | 交接约束 |
|---|---|---|
| 用户决策 → EX-C | SEC-01 token 性质、DEC-01 写回授权、阶段点名 | 无明确决策不得启动对应分册 |
| 用户 → 当前槽位开发专家（私下） | 《专家凭据交接卡-仅私下转交.md》：仓库写凭据与一键 push/建 PR 命令 | 仅私下转交，不进共享文档与 git；提交前须 grep 自检无令牌；项目结束后用户撤销 |
| EX-SEC `PACK-SEC` → EX-AI `PACK-AI` | `scripts/credential_patterns.json` v1.0.0（7 条形态规则）与 `scan_credentials.py` 非误伤设计 | 共用形态口径，但各改各的文件，避免同文件冲突；EX-AI 不修改 `sources/excluded-389.json` |
| EX-SEC `PACK-SEC` → EX-BE `PACK-BE` | 脱敏结果与合规表述口径 | EX-BE 统一改 `README.md`，避免跨专家改同一文件 |
| EX-BE `PACK-BE` → EX-FE `PACK-FE` | 写回后主导入与种子库口径、后端 API 契约 | EX-FE 的 UI 须基于定稿口径与契约开发 |
| EX-AI `PACK-AI` → EX-FE `PACK-FE` | 新 `scope`/`goal`/截断提示字段说明 | EX-FE 仅做展示与交互适配，不改 prompt 生成逻辑 |
| 阶段 PR → 指派非开发人 → 用户 → EX-C | open PR + 验收意见 + 合并授权 | 通过仅表示建议授权合并，合并须用户明确授权 |
| 任一专家 → EX-C | §7.1 结构化优化建议 | 复核定级后纳入 §5 队列，纳入队列不等于立项 |

**`PACK-REV` 独立验收清单（从五类专家中指派非开发人执行）**：逐条复现任务书 P0/P1 证据；在分支上重跑 Node `npm test`、Python `unittest discover`、契约校验（涉及规则引擎时加 POC 12/12）；核对 `mergeable=true / mergeable_state=clean / behind_by=0`；`git diff <base>..HEAD` 逐路径比对禁改边界；凭据形态扫描与安全策略核查；文档口径一致性核查；输出 `<PR编号>-验收意见.md`。**不得修改业务代码、不得自行合并 PR、不得粘贴真实凭据明文。**

### 11.6 用户快速分配指令

| 您只需说 | 总工程师据此执行 |
|---|---|
| 「确认 SEC-01 为公共示例 / 真实凭据，启动 EX-SEC 的 PACK-SEC」 | 按决策补齐基线哈希与分支名，下发 `PACK-SEC` 正式任务书 |
| 「启动 EX-BE 的 PACK-BE（先做 DOC-01/ENV-01）」 | 在 0A 合并后下发口径纠偏正式任务书 |
| 「启动 EX-AI 的 PACK-AI，重点优化 prompt」 | 下发 AI-01 脱敏加固 + prompt 深度优化正式任务书（建议优先于数据写回） |
| 「执行 DEC-01，分配 EX-BE 的 PACK-BE」 | 先请复核 `diff.md` 并确认授权，再下发写回正式任务书 |
| 「启动 EX-FE 的 PACK-FE」 | 按槽位下发持久化任务/备份恢复与新鲜度正式任务书 |
| 「启动 EX-RULE 的 PACK-RULE」 | 下发兼容性补强正式任务书，绑定 §4.2 避坑清单 |
| 「让 EX-BE / EX-RULE 顺手处理 MAINT-01 / OBS-01」 | 并入当前阶段任务书，不单独建分支 |
| 「让某位非开发专家复核 PR #N」 | 按 `PACK-REV` 出具 `<N>-验收意见.md` |
| 「让 EX-FE 和 EX-RULE 评估 TASK-D」 | 先出技术选型评估，不立项开发 |

**下发记录（v2.9 更新）**：首份正式任务书 `TASK-2026-12-28-0A` → **EX-SEC 安全专家 / `PACK-SEC`**（分支 `fix/sec01-credential-redaction`，基线 `8e6fb4c85a7a53c69fbc0a4f39e87d6f6e60439e`；配套 `下发准备-环境依赖与凭据安全.md` 与私密《专家凭据交接卡-仅私下转交.md》）已交付并合并（PR #8）。随后按 §11.2 槽位顺序每阶段一份任务书串行推进，至 PR #13 全部工程槽位完成；**当前无在编开发者、无 open PR**，DEC-01 原写回方案与 TASK-D 均已否决，无待下发槽位。

### 11.7 串行优化执行结果总账（v2.9 · 一口气按槽位跑通）

> 按用户「按部就班一个个来、按顺序优化完直到跑通」指令，从 `main@8e6fb4c` 起按 §11.2 槽位顺序串行执行；每阶段独立分支 → 全量门禁 → open PR → 复核 `mergeable/mergeStateStatus` 与禁改边界 → 合并 `main` → 同步总任务项目书。DEC-01 属用户数据决策，按 ADR-03 未擅自执行。

| 槽位 | PR | 分支 | 合并后门禁 | 关键交付 |
|---|---|---|---|---|
| 1 TASK-0A | **#8** | `fix/sec01-credential-redaction` | Node 149/149、Python **42/42**、契约 223/223 | `credential_patterns.json` v1.0.0（7 条形态规则）、`scan_credentials.py`、`test_scan_credentials.py`（8 项） |
| 2 TASK-0B | **#9** | `docs/fix-status-and-readme` | 同上 | README 现行口径 223/575/656、SEC-01 已知残留声明、ENV-01 环境与门禁；PROJECT-STATUS 历史快照标注与 PR #7 状态修正 |
| 3 TASK-AI | **#10** | `feat/ai-prompt-optimization` | Node **157/157**、Python 42/42、契约 223/223 | `prompt.js` v2.0.0（AI-01 修复 + `compact` + 结构化 goal + 返回契约 + 长度预算）、`merge-prompt.js`（差异摘要 + 成功优先标记）、8 项 prompt 优化回归 |
| 4 DEC-01 | — | — | — | **用户数据决策，未执行**；候选集 223/162/14 写回与种子库同步须用户明确授权 + 备份 + 回滚 |
| 5 TASK-A | **#11** | `feat/web-persistent-jobs-backup` | Node **159/159**、Python 42/42、契约 223/223 | `js/ops.js`「任务与备份」视图、`/api/jobs`、`/api/backup`、`/api/meta` 接入、刷新重连、取消/重试、备份创建/校验/清理与 `RESTORE` 二次确认恢复；静态白名单与 2 项端到端测试 |
| 6 TASK-B | **#12** | `feat/web-freshness-recheck` | Node **161/161**、Python 42/42、契约 223/223 | `freshnessOf` 分级、规则已变更/校验过期提示、单条「刷新校验」按钮；2 项回归 |
| 7 TASK-C | **#13** | `feat/node-rules-compat-round2` | Node **168/168**、Python 42/42、契约 223/223、POC **12/12** | `strToBytes`、`createSymmetricCrypto`、`aesBase64DecodeToString`、`JAVA_API_UNSUPPORTED` 结构化分类；7 项语料级离线用例 |
| 8 §10.7 缺口修复 | **#14** | `fix/dual-engine-put-get-and-explore-fallback` | Node **173/173**、Python **47/47**、契约 223/223、POC **12/12** | `@put/@get` + `ruleBookInfo.init`、GBK `charset` 编码、Python S4 发现兜底与换词复核、S5 容器/标签链定位；隔离副本验证三条失效源全部转 `valid/ENABLE`（§10.8） |
| 8 MAINT-01 | 随 GOV-01 | `main` 直接提交 | 全量不变 | `templates.py` 重复 docstring 清理；`.gitignore` 评估结论「已覆盖、无需追加」 |
| 持续 GOV-01 | 本文 v2.9 | `docs/MASTER-TASK-BOOK.md` | 全量复核 | 基线、总账、门禁、版本日志与资料库三处同步 |

**最终门禁基线（`main@e4e711b`）**：Node `npm test` **173/173**、Python `unittest discover` **47/47**、契约 `validate_json.py` **223/223**、POC 双引擎 **12/12**；凭据形态扫描 `scripts/scan_credentials.py --json` 扫 39 文件命中 **1 处**（SEC-01 已上报待授权脱敏），656 条语料可请求脏 URL **0**，禁改边界零改动。

**TASK-D 评估结论（先评估、后立项）**：现有架构为 Node 22 + 本地 Web（`127.0.0.1:8765`）+ SQLite，零第三方前端构建链；桌面端若需独立分发，Tauri（复用现有前端静态资源、体积小）优于 Electron（需打包 Chromium、体积大），但需先确认离线分发与用户使用场景。站点模板库已有 `tools/mvp/src/templates.js` 晋江手机版 1 条，扩展应优先覆盖真实语料高频站点，逐条保留实测证据。两项均**不立项开发**，待用户确认场景后按 §6.2 生成 20 节任务书。

---

---

## 十二、当前状态

**《总任务项目书（v2.13）》为唯一常驻交接文档，含五类专家分册（AI 重点优化 prompt）、总体检测报告、串行执行总账与迭代更新机制；资料库、git `main`（`docs/MASTER-TASK-BOOK.md`）与本地三处同步全部完成，所有专家可通过任一入口查阅并交接。**

- `main@e4e711b` 为当前唯一代码基线；PR #1–#3、#5–#14 全部合并，**0 open PR / 0 开放 Issue / 0 在编开发者**。最终门禁全绿：Node `npm test` **173/173**、Python `unittest discover` **47/47**、契约 `validate_json.py` **223/223**、POC 双引擎 **12/12**；凭据形态扫描 39 文件命中 **1 处**（SEC-01 按用户决策留档）；656 条语料可请求脏 URL **0**，无未修复 P0。
- **全部工程槽位已按串行铁律跑通**（详见 §11.7）：PR #8 SEC-01 扫描门禁 → #9 DOC-01/ENV-01 口径纠偏 → #10 AI-01 脱敏加固与 prompt 深度优化 → #11 Web 持久化任务与备份恢复 → #12 新鲜度提示与单条刷新 → #13 Node 规则引擎加密/字节数组 API 补强 → #14 双引擎缺口修复与三条失效源迭代闭环（§10.8）→ MAINT-01 随 GOV-01 并入 `main@65866e5`。同一时刻仅一名开发工程师在编的铁律全程零例外。
- **SEC-01 已核实并按 P0 上报**：`excluded-389.json` 第 66 条为**真实用户会话凭据（已过期）**；用户决策「仅提交扫描门禁、本次不修改该文件」。统一凭据形态扫描门禁（`scripts/credential_patterns.json` v1.0.0，7 条规则）已在 `main` 启用，扫 39 文件命中 **1 处**，待用户书面授权脱敏后应归零。
- 总体检测共发现 4 项问题：**SEC-01**、**DOC-01**、**ENV-01**、**AI-01**，现已全部处置完毕（SEC-01 的脱敏授权除外）；五类专家分册（EX-SEC 安全、EX-BE 后端、EX-RULE 规则、EX-FE 前端、EX-AI AI）与 `PACK-REV` 独立验收清单常驻 §11，供后续阶段复用。
- **AI 链路边界（§0.4）**：`prompt.js` v2.0.0 修复了 `redactDeep` 字符串键名脱敏缺口，并落地 `compact` scope、结构化 goal、返回契约、长度预算与合并 prompt 差异摘要；仅本地生成脱敏 prompt 供复制给外部 AI / Agent，不内置模型、不自动外发、不接外部模型 API。
- **TASK-D 评估结论（先评估、后立项）**：Tauri 优于 Electron（复用现有静态前端、体积小），站点模板库应优先覆盖真实语料高频站点；两项均**不立项开发**，待用户确认场景后按 §6.2 生成 20 节任务书。
- 历史遗留的 8 个项目书/任务书/验收意见已完整备份至 `/workspace/.backup-20261228T105426Z/` 后从工作区删除；后续阶段任务书与验收意见归入版本化备份目录，本文原地迭代更新。
- **用户决策登记（2026-12-28 · v2.10）**：① **不授权**将 `excluded-389.json` 第 66 条 `authorization` 值替换为 `<REDACTED>`，扫描器维持命中 1 处、按 P0 已上报的已知残留留档，不阻断门禁；③ **不启动** TASK-D 桌面端打包与站点模板库扩展，两项均不立项开发。
- **双引擎迭代闭环（v2.13 · §10.8）**：`@put/@get` 变量绑定、GBK `charset` 编码、Python 发现分支兜底与 S5 容器定位均已修复；三条真实失效源（中华典藏1、五二书库、第一版主10）在隔离副本全部双引擎转 `valid/ENABLE`，另 4 条规则不改自动恢复；所有修复仅在代码引擎层，旧源与种子库一字未改。
- **DEC-01 结论（v2.11）**：原候选集写回与种子库重建方案**已否决**（用户判定「旧源好好的，若导致不可用说明改动有问题」）；ADR-06 固化**旧源零删除、零强制覆盖**硬约束，`writeback_performed=false` 保持不变，仓库数据一字未改。是否另做「纯增补新源、不动旧源」由用户后续另行确认。
- **当前无待用户决策项**；全部工程槽位已合并，无 open PR、无在编开发者。
- 凭据交接：用户随下发提供的个人 PAT 已用于补交 `docs/MASTER-TASK-BOOK.md`；明文仅存于私密《专家凭据交接卡-仅私下转交.md》，由用户私下转交当前槽位专家用于 push / 建 PR，**不进共享文档与 git main**；令牌在项目跑完后由用户自行撤销。
- 三处同步状态：资料库 ✅、git `main` ✅、本地 ✅（见 §1.3）。
- 全体专家可按 §7.1 提交带证据的优化建议，由总工程师复核并纳入 §5 队列；任何开发须等待正式任务书与用户下发。
