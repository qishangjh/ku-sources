# manga-sources — KUreader / Legado 漫画书源合集

本仓库整理自 2026-12-27 一轮书源排查、校验与兼容性修复工作，提供**可直接导入 KUreader（CalibreMD3）的漫画书源 JSON**、可复现的抓取/探测/校验脚本、导入规则文档与排查报告。全部书源均为 `bookSourceType = 2`（图片/漫画型），已按 `BookSource.kt` 的字段类型规范化，并通过 KUreader 同款 Gson 2.11.0 `LENIENT` 模式解析验证。

---

## 快速导入

1. 打开 KUreader → **书源管理**（主界面 → 书源 → 书源管理）。
2. 点击右上角菜单，按需选择导入方式：
   - **网络导入**：粘贴本仓库 raw JSON 直链，例如
     `https://raw.githubusercontent.com/qishangjh/manga-sources/main/sources/latest-curated.json`
   - **本地导入**：下载下方任一 JSON 文件后选择该文件；
   - **二维码导入**：扫描由 JSON 文件/链接生成的二维码；
   - **剪贴板 / 粘贴 JSON**：在网络导入输入框直接粘贴 JSON 文本。
3. 在导入预览中勾选需要的书源并确认；若已存在同 URL 书源，按 `lastUpdateTime` 判断更新。
4. 进入 **设置 → 漫画设置**，确认「漫画浏览」开关已开启；再到书源管理选中书源执行「校验书源」复核可用性。

> 规则字段、字段类型与导入失败排查详见 [`rules/KUREADER-IMPORT-RULES.md`](rules/KUREADER-IMPORT-RULES.md)。

---

## 目录说明

```
README.md                          本文件：总览、快速导入、数据与免责声明
sources/
  latest-all-usable.json           Yiove + GitHub 全量可用 44 个（含成人向）
  latest-curated.json              常规向精选 6 个（推荐首次导入）
  legacy-manhuadaquan-fixed.json   漫画大全 25 个修复版（仅 1 个基本可用，供存档）
  legacy-manhuadaquan-usable.json  漫画大全中仍可用的「漫画人」1 个
rules/
  KUREADER-IMPORT-RULES.md         KUreader 导入路径、BookSource 字段规范、规则语法与排错
scripts/
  fetch_yiove.py                   从 Yiove 实时库拉取并规范化漫画书源
  probe_sources.py                 连通性 + 规则特征命中探测
  validate_json.py                 标准库 JSON / 字段类型 / 去重校验
  CheckGsonCompat.java             Gson 2.11.0 LENIENT 兼容性验证
  requirements.txt                 Python 依赖（requests, beautifulsoup4）
reports/
  2026-12-27-latest-all.md         全量 44 个可用源清单与判定
  2026-12-27-github-latest.md      GitHub 仓库盘点 + 49 个新源探测明细
  2026-12-27-manhuadaquan.md       漫画大全 25 个旧源连通性排查
```

---

## 书源文件说明

| 文件 | 数量 | 适用场景 | 备注 |
|---|---:|---|---|
| `sources/latest-curated.json` | 6 | **推荐首次导入**：常规向、搜索页可连通 | 🎨包子漫画、🌟卡拉漫画、爱看漫画、🎨 腾讯漫画 #一程、快看漫画、🍅番茄漫画(APP)；其中 4 个为 CSS 规则命中，2 个为 JS/JSON 规则需客户端实测；已规范化 1 个空数组型 `ruleExplore` |
| `sources/latest-all-usable.json` | 44 | 全量技术排查、扩展源池 | 41 个规则命中 + 3 个 JS/JSON 规则待实测；**含成人向内容**，请自行判断是否导入；已规范化 11 个字符串型 `lastUpdateTime` 与 2 个空数组型 `ruleExplore` |
| `sources/legacy-manhuadaquan-fixed.json` | 25 | 旧「漫画大全」源修复存档 | 已修复 `weight` / `lastUpdateTime` / `customOrder` 等字段类型以兼容 KUreader；但 25 个中仅 1 个仍基本可用，**不建议整批导入** |
| `sources/legacy-manhuadaquan-usable.json` | 1 | 旧源中唯一实测可用的「漫画人」 | 搜索页与目录规则命中，正文 `@js` 规则依赖页面 eval，需应用内实测 |

---

## 脚本使用

仅 `validate_json.py` 使用 Python 标准库；其余脚本需安装依赖：

```bash
pip install -r scripts/requirements.txt
```

### 1. 拉取 Yiove 实时漫画书源

```bash
python3 scripts/fetch_yiove.py --keyword 漫画 --pages 10 --out /tmp/raw.json
# 常用可选参数：--exclude-adult --since 2026-01-01 --workers 8 --retries 2 --with-meta
```

调用 Yiove 搜索接口 `https://shuyuan-api.yiove.com/shuyuan/search?search_key=...&search_type=book-sources&page=N&page_size=100` 获取元数据，再逐个请求 `https://shuyuan-api.yiove.com/import/book-source/{id}`；含重试、按根域去重、字段类型规范化与日期/热度排序。

### 2. 连通性与规则命中探测

```bash
python3 scripts/probe_sources.py --input sources/latest-curated.json --workers 6
python3 scripts/probe_sources.py --input sources/latest-all-usable.json --workers 16 --out /tmp/probe.json
```

解析 `searchUrl` 模板（`{{key}}` / `{{page}}` / 尾部 JSON 选项块），请求根域与搜索接口，检查 `ruleSearch.bookList` 的 CSS 特征或 JS/JSON 规则，并核对 `ruleBookInfo` / `ruleToc` / `ruleContent` 完整性，输出判定表及可选 JSON 报告。

### 3. 本地 JSON 校验（零依赖）

```bash
python3 scripts/validate_json.py --input sources/latest-all-usable.json
python3 scripts/validate_json.py --input sources/*.json
```

检查 JSON 语法、`bookSourceType=2`、数值/布尔字段类型、必需规则字段与根域去重统计；失败返回非零退出码。

### 4. Gson 2.11.0 兼容性验证

```bash
# 将 <gson-jar> 替换为本机 Gson 2.11.0 jar 路径
javac -cp <gson-jar> scripts/CheckGsonCompat.java
java -cp scripts:<gson-jar> CheckGsonCompat sources/*.json
```

与 KUreader `BookSourceViewModel.parseBookSourceImport` 一致，使用 `Strictness.LENIENT` 的 `JsonReader` 逐元素反序列化，验证所有文件均可被客户端解析。

---

## 数据来源

- **Yiove 实时书源库**：`shuyuan-api.yiove.com`（按「漫画」检索 995 条元数据，批量拉取 `bookSourceType=2` 并按根域去重）。
- **GitHub 活跃仓库**：`luanmuc/legado-book-sources`、`shidahuilang/shuyuan-bak` 等图片型书源；`Betterlol/yiove-legado-fetcher` 提供了 Yiove 入口线索。详见 [`reports/2026-12-27-github-latest.md`](reports/2026-12-27-github-latest.md)。
- **历史「漫画大全」源**：`chashaomanhua/manhuadaquan`（2022 年停更），详见 [`reports/2026-12-27-manhuadaquan.md`](reports/2026-12-27-manhuadaquan.md)。
- **规则依据**：CalibreMD3（KUreader）源码 `BookSource.kt`、`BookSourceViewModel.kt`、`BookSourceType.kt` 等。

排查报告索引：

- [`reports/2026-12-27-latest-all.md`](reports/2026-12-27-latest-all.md) — 全量 44 个可用源清单（含成人向）与判定
- [`reports/2026-12-27-github-latest.md`](reports/2026-12-27-github-latest.md) — GitHub 仓库盘点、6 个精选源与 49 个新源探测明细
- [`reports/2026-12-27-manhuadaquan.md`](reports/2026-12-27-manhuadaquan.md) — 漫画大全 25 个旧源连通性排查

## 扩展：670 混合书源清洗包

除上述漫画源外，另新增一份 670 条混合书源的清洗与去重结果，存放于 [`sources/cleaned-670/`](sources/cleaned-670/README.md)，含全量 628、精选 261、`bookSourceType=2` 漫画子集 40、成人向归档 120、隔离 15 及完整去重明细；审计报告见 [`reports/2026-12-27-booksource-670-audit.md`](reports/2026-12-27-booksource-670-audit.md)，生成脚本见 [`scripts/clean_book_sources.py`](scripts/clean_book_sources.py)。该清洗包为混合类型，**仅 `manga-type2.json` 适用于本仓库的漫画导入契约**。

---

## 免责声明

1. 本仓库仅收录公开网络上流传的第三方书源规则与连通性排查记录，**不 hosting、不分发、不代言任何漫画作品内容**，也不对第三方站点的合法性、版权状态或内容合规作任何保证。
2. 第三方站点可能涉及版权与合规风险，且随时改版、失效或变更访问策略；请使用合法合规的阅读渠道，并自行判断导入与使用范围。
3. `sources/latest-all-usable.json` 包含成人向站点书源，仅作为技术排查存档，不面向未成年人；请勿在受限环境或面向公众的场景分发该内容。
4. 书源中的规则与请求头可能包含站点要求的常规 HTTP 头信息（如 `🌟卡拉漫画` 的公开反爬标记 `Cookie: cf_human_passed=true`）。本仓库不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；原全量清单中一处硬编码的站点 `access-token` 已清空脱敏（对应源需应用内重新获取）。若你在调试过程中自行填入 Cookie/登录信息，请勿提交到公开仓库。
5. 本仓库按「现状」提供，不提供可用性承诺或技术支持保证。
