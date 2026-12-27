# ku-sources

书源整理、校验与小白书源工具项目：既提供**分类完成的可导入书源**，也归档**项目进度、校验引擎、单条 MVP 工具与全部实测报告**。

> 📌 完整进度、已完成内容、未来待办与关键决策见 [`docs/PROJECT-STATUS.md`](docs/PROJECT-STATUS.md)。

## 快速导入（KUreader）

书源管理 → 右上角菜单 → 网络导入，粘贴 raw 直链（或下载本地导入）：

| 文件 | 条数 | 说明 |
|---|---:|---|
| [`sources/all.json`](sources/all.json) | 394 | 总集：启用且通过旧可行版口径筛选 |
| [`sources/books.json`](sources/books.json) | 246 | **推荐首次导入**：常规书源（非漫画、非成人向、非工具） |
| [`sources/manga.json`](sources/manga.json) | 67 | 漫画源：`bookSourceType=2`，原实测源 + 清洗包合并去重 |

**全量拆分版（798 条去重源池）**：[`sources/verified.json`](sources/verified.json) 154 条（已校验通过 `ENABLE`）、[`sources/not-passed.json`](sources/not-passed.json) 644 条（未通过自动校验：REVIEW 399 / QUARANTINE 103 / UNVALIDATED 142，详见 `reports/verified-split/summary.md`）。

例如：`https://raw.githubusercontent.com/qishangjh/ku-sources/main/sources/books.json`

> 酷阅口径候选集（154 / 119 / 13 条）与字段级 diff 已生成在 `reports/kuyue-candidates/`，
> **未覆盖主导入文件**；确认后再运行 `scripts/build_kuyue_sources.py --confirm-write` 写回（自动备份、可回滚）。

## 目录说明

```
docs/
  PROJECT-STATUS.md           项目进度、已完成、未来待办、书源清单与关键决策（先看这个）
  validation-design.md        分层校验体系 S0–S5、判定矩阵、缓存与安全策略
  kuyue-alignment-design.md   对齐酷阅客户端校验口径的五列矩阵与实施设计
  mvp-prd.md / PRODUCT-PRD.md 单条 MVP 与 Web 工具产品需求
  WEB-TOOL-DESIGN.md          Web 工具架构与任务分解
  *.mermaid                   类图与时序图
sources/
  all.json / books.json / manga.json       分类完成的可行版（导入用）
  full-670-normalized.json      656 条：最初 670 条清洗/去重/分类后的全量
  excluded-389.json             389 条：L0 结构失效 15 / L1 重复 27 / L2 状态禁用 266 / L3 分类剔除 81
scripts/
  validate_json.py             BookSource 契约校验（默认 --expected-type 2；-1 跳过类型）
  CheckGsonCompat.java         Gson 2.11.0 LENIENT 兼容验证
  validate_sources.py          自包含 S0–S5 + 酷阅五列口径统一校验入口
  validation/                  规则解析、在线探测、缓存、报告与酷阅链路模块
  client_evidence.py           客户端实测证据闭环（record/status/verify/apply）
  build_kuyue_sources.py       酷阅口径候选生成、字段级 diff、备份写回与回滚
  split_verified.py            全量书源拆分为已校验/未通过两版与逐条诊断索引
  kuyue_retest.py / test_*.py  复测脚本与离线单元测试
data/client-verifications.json 客户端实测证据库（脱敏、绑定 identity_key + rules_hash）
tools/mvp/                     Node.js 单条执行 MVP（网页提取→校验→日志→AI prompt）
  README.md / src/ / examples/ / test/
tools/web/                     3 步向导 Web 界面（仅监听 127.0.0.1，接入 MVP 与证据登记）
  server.js / public/ / test/
reports/kuyue-candidates/      酷阅口径可行版候选、字段级 diff 与写回清单
reports/                       670 全量、67 漫画源、酷阅五列重测、晋江单源等实测日志与清单
```

## 校验与工具使用

```bash
# 契约校验（漫画源）
python3 scripts/validate_json.py --input sources/manga.json --expected-type 2

# 酷阅口径单条校验（需 Python 3.11 + requests）
python3 scripts/validate_sources.py --mode kuyue --input <单条书源.json> --out <report.json> --refresh

# 单条 MVP：网页提取书源 / 校验上传书源，产出逐环节日志与可复制 AI prompt
cd tools/mvp && npm install --no-audit --no-fund
node src/cli.js --url https://m.jjwxc.net/free
node src/cli.js --source examples/jjwxc-source.json

# 单条傻瓜工具 Web 界面（3 步向导：输入 → 预览/修改 → 日志/求助）
cd tools/web && npm start
# 浏览器打开 http://127.0.0.1:8765

# 客户端实测证据闭环（人工确认后 REVIEW → ENABLE）
python3 scripts/client_evidence.py record --source <单条书源.json> --result pass --notes "客户端实测通过"
python3 scripts/client_evidence.py apply --report reports/670-validation-report.json \
    --out reports/derived-with-client-evidence.json --confirm

# 酷阅口径可行版候选与字段级 diff（默认 dry-run，不改写主导入文件）
python3 scripts/build_kuyue_sources.py

# 全量书源拆分为「已校验 / 未通过」两个可导入版本
python3 scripts/split_verified.py

# 离线回归测试
python3 -m unittest discover -s scripts -p 'test_*.py'
(cd tools/mvp && npm test) && (cd tools/web && npm test)
```

## 校验口径摘要

- **权威判定**：8 类 verdict + 三态 `ENABLE / REVIEW / QUARANTINE`；「超时 ≠ 失效」，软失败绝不自动禁用。
- **诊断标签**：酷阅五列矩阵（搜索/发现/详情/目录/正文、`all_four_pass`）+ 10 组酷阅分组，仅作诊断。
- **安全与礼貌**：不执行不可信 `@js:` 联网脚本；单根域 1 并发、≥1000ms 间隔；脱敏 fail-closed。

## 免责声明

1. 仅收录公开网络流传的第三方书源规则与排查记录，不 hosting、不分发、不代言任何作品内容，也不保证第三方站点的合法性或版权状态。
2. 不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；请勿在调试时填入 Cookie/登录信息并提交到公开仓库。
3. 成人向站点规则仅作技术存档，不面向未成年人，请勿在受限环境或面向公众的场景分发。
4. 按「现状」提供，不提供在线可用性承诺或技术支持保证；站点随时可能改版、失效或变更访问策略。
