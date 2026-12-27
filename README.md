# manga-sources

书源整理、校验与小白书源工具项目：既提供**分类完成的可导入书源**，也归档**项目进度、校验引擎、单条 MVP 工具与全部实测报告**。

> 📌 完整进度、已完成内容、未来待办与关键决策见 [`docs/PROJECT-STATUS.md`](docs/PROJECT-STATUS.md)。

## 快速导入（KUreader）

书源管理 → 右上角菜单 → 网络导入，粘贴 raw 直链（或下载本地导入）：

| 文件 | 条数 | 说明 |
|---|---:|---|
| [`sources/all.json`](sources/all.json) | 395 | 总集：启用且通过旧可行版口径筛选 |
| [`sources/books.json`](sources/books.json) | 246 | **推荐首次导入**：常规书源（非漫画、非成人向、非工具） |
| [`sources/manga.json`](sources/manga.json) | 67 | 漫画源：`bookSourceType=2`，原实测源 + 清洗包合并去重 |

例如：`https://raw.githubusercontent.com/qishangjh/manga-sources/main/sources/books.json`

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
  validate_json.py             BookSource 契约校验（默认 --expected-type 2）
  CheckGsonCompat.java         Gson 2.11.0 LENIENT 兼容验证
  validate_sources.py          自包含 S0–S5 + 酷阅五列口径统一校验入口
  validation/                  规则解析、在线探测、缓存、报告与酷阅链路模块
  kuyue_retest.py / test_validation_report.py
tools/mvp/                     Node.js 单条执行 MVP（网页提取→校验→日志→AI prompt）
  README.md / src/ / examples/
reports/                       670 全量、67 漫画源、酷阅五列重测、晋江单源等实测日志与清单
```

## 校验与工具使用

```bash
# 契约校验（漫画源）
python3 scripts/validate_json.py --input sources/manga.json --expected-type 2

# 酷阅口径单条校验（需 Python 3.11 + requests）
python3 scripts/validate_sources.py --mode kuyue --input <单条书源.json> --out <report.json> --refresh

# 单条 MVP：网页提取书源 / 校验上传书源，产出逐环节日志与可复制 AI prompt
cd tools/mvp && npm install --allow-remote=all
node src/cli.js --url https://m.jjwxc.net/free
node src/cli.js --source examples/jjwxc-source.json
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
