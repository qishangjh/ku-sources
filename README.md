# ku-sources · 书源傻瓜抓取 / 制作 / 校验 / 修改工具

> 给一个网址，自动生成可编辑书源草稿；可视化改规则、逐环节验证命中，改不动就一键复制脱敏上下文找 AI 帮忙。附带一份整理好的书源库与分层校验引擎。

## 核心能力

| 能力 | 说明 |
|---|---|
| **网页抓取生成草稿** | 静态 HTML 提取：GET/POST 搜索表单（含隐藏字段）、分页 `{{page}}`、gb18030 编码、列表/书名/目录/正文候选、JSON 数据块与疑似 JSON API；JS 动态渲染页面给**可编辑草稿 + 中文原因**，不空白、不堆栈 |
| **站点模板库** | 命中已知站点直接用已验证规则（首个：晋江文学城手机版）；可用 `--template off` 回退通用提取 |
| **3 步傻瓜向导（Web）** | ① 输入网页 URL / HTML / 单条书源 JSON → ② 表单或 JSON 编辑、实时 S0 字段提示、粘贴 AI 返回 JSON → ③ 三态结论 + 五列矩阵 + 逐环节日志 + AI 求助 prompt |
| **真实规则校验** | Node MVP 对齐酷阅 `BookSourceCheckRepository` 搜索/发现双分支 × 详情/目录/正文；`@js:` 只读 DOM 绑定（`java.getElement` 等）在 `node:vm` 沙箱内求值，联网脚本拒绝执行并记诊断 |
| **Python 分层校验** | S0–S5、8 类 verdict、三态 `ENABLE / REVIEW / QUARANTINE`、酷阅五列诊断；「超时 ≠ 失效」，软失败绝不自动禁用 |
| **AI 求助 prompt** | 默认全量脱敏 JSON，支持「仅规则字段」精简、自定义诉求、实时预览、一键复制/全选/下载 `.md`；fail-closed 断言阻断明文凭据 |
| **客户端实测证据闭环** | 在 Web 步骤 3 或 CLI 登记 KUreader 实测摘要，绑定 `identity_key + rules_hash`，人工 `--confirm` 后 `REVIEW → ENABLE`，全程留审计日志 |
| **本地源库（只存不导出）** | SQLite 小库 `tools/db/data/library.sqlite`（已随仓库预置 794 条书源及校验状态：成功 432 / 未通过 362，含手机客户端校验合并结果）存放已抓取/上传的源；默认不写 `sources/*.json`，用户按需多选导出、校验全部、校验三天内未校验成功的、导出已校验成功；**校验成功自动记录当前时间点** |

**安全边界**：所有网络请求由礼貌层统一发出（单根域 1 并发、≥1000ms 间隔、2MB 上限）；沙箱禁 `eval`/`require`/网络，单脚本 ≤3s；Web 服务仅监听 `127.0.0.1`；Cookie / Token / PAT 脱敏 fail-closed，不落盘。

## 快速开始

### 新设备 / 新 Agent 接手（一条龙）

```bash
git clone https://github.com/qishangjh/ku-sources.git && cd ku-sources
npm run setup     # 仅首次：安装唯一外部依赖 cheerio（需要 Node 22+，SQLite 用内置 node:sqlite）
npm start         # 启动 Web：http://127.0.0.1:8765
npm run stats     # 命令行看源库统计（总数 / 校验成功 / 待重测）
npm test          # 全部离线回归（MVP 15 + DB 13 + Web 7）
```

源库 `tools/db/data/library.sqlite` 已随仓库提交（794 条：校验成功 432、未通过 362，含手机客户端校验结果合并），克隆后无需导入即可直接使用；`.runtime/` 是本机备份/临时目录，不进仓库。

### 方式一：网页界面（推荐）

```bash
cd tools/web
npm start
# 浏览器打开 http://127.0.0.1:8765
```

- **① 输入 → ② 预览/修改 → ③ 日志/求助**：单条即时流程，可导出单条 JSON 导入 KUreader，或把 AI prompt 复制给 Agent 修规则后粘贴回步骤 2 复验。
- **④ 源库**：抓取/粘贴的源只入库不导出；支持全选/多选导出、校验全部、校验三天内未校验成功的、导出已校验成功，校验成功自动写入当前时间点，规则变更自动失效需重测。
- **重复 / 相似书源合并工作流**：源库列表点行或查重弹窗点「编辑」→ 编辑页并排对比相似书源 →「生成合并 prompt 给 Agent」→ 把 Agent 返回的 JSON 数组粘贴回「应用合并结果（替换旧书源并自动校验）」→ 系统按组用合并结果替换旧书源（同身份原地保留 id，其余删除）并自动校验一次；校验不通过的原因自动写入分组 `未通过:<原因>`（不污染书源 JSON），通过后自动清除。查重弹窗的「生成全部合并 prompt」同样支持按组顺序整批应用。
- **合并手机客户端校验结果**：`merge-client --file bookSource.json` 读入酷阅/Legado 导出的书源数组，按 `identity_key` 对齐源库：`bookSourceGroup` 未带失效类标签（`失效` / `校验超时`）即记为校验成功（`valid/ENABLE`、写成功时间、清除旧 `未通过:` 标签）；带失效标签（如 `网站失效`、`搜索目录失效`、`js失效`、`校验超时`）或注释首行 `// Error: xxx`（如 `下载链接为空`）记为未通过，原因写入失败类型与分组 `未通过:<原因>`；同时剔除旧分组里客户端历史残留的失效标签（书源 JSON 的 `bookSourceGroup` 同步清理，规则字段不动）。导出中未命中的书源以 `unmatched` 列出并给出同站点候选。

### 方式二：源库命令行

```bash
node tools/db/cli.js import-existing                        # 导入项目已有全部书源与历史校验结果（幂等，已完成）
node tools/db/cli.js import --url https://m.jjwxc.net/free   # 抓取入库（不导出）
node tools/db/cli.js stats                                   # 总数 / 成功 / 三天内未成功
node tools/db/cli.js list --scope due --days 3               # 待校验队列
node tools/db/cli.js validate --scope all                    # 校验全部
node tools/db/cli.js validate --scope due                    # 校验三天内未校验成功的
node tools/db/cli.js export --scope selected --ids 1,2 --out selected.json
node tools/db/cli.js export --scope successful --out ok.json
node tools/db/cli.js apply-merge --ids 650,635,797,798,680 --source merged.json  # 用合并结果替换重复组并自动校验（--no-validate 可跳过）
node tools/db/cli.js merge-client --file bookSource.json                          # 合并手机客户端导出的校验结果（--dry-run 预演，--group-only 只按分组判定）
```

### 方式三：单条 MVP 命令行

```bash
cd tools/mvp
npm install --no-audit --no-fund
node src/cli.js --url https://m.jjwxc.net/free          # 从网页抓取 -> 校验 -> 日志 -> prompt
node src/cli.js --source examples/jjwxc-source.json     # 校验已有单条书源
node src/cli.js --url https://m.jjwxc.net/free --template off   # 关闭站点模板，测试通用提取
```

输出目录生成 4 个文件：`source.json`（书源）、`report.json`（结构化结果）、`log.md`（逐环节日志）、`prompt.md`（可复制 AI 求助提示词）。

### 实测示例：晋江文学城

```bash
node src/cli.js --url https://m.jjwxc.net/free
```

命中手机版模板 → `enabledExplore=true` → 搜索 / 发现 / 详情 / 目录 / 正文 **五列全通**（发现页 `@js:` 在沙箱内求值命中「桥头楼上」，正文 2753 字），结论 `valid / ENABLE`，沙箱事件 0。Web 端 `/api/extract` + `/api/validate` 结果一致。

### 其他常用命令

```bash
# Python 分层校验（单条 / 酷阅口径）
python3 scripts/validate_sources.py --mode kuyue --input <单条书源.json> --out <report.json> --refresh
python3 scripts/validate_json.py --input <书源.json> --expected-type -1 --allow-root-collisions

# 客户端实测证据闭环（人工确认后 REVIEW → ENABLE）
python3 scripts/client_evidence.py record --source <单条书源.json> --result pass --notes "客户端实测通过"
python3 scripts/client_evidence.py apply --report <report.json> --out <derived.json> --confirm

# 离线回归测试
python3 -m unittest discover -s scripts -p 'test_*.py'
(cd tools/mvp && npm test) && (cd tools/db && npm test) && (cd tools/web && npm test)
```

## 目录结构（工具主线）

```
tools/
  web/                  3 步向导 + 源库管理 Web 服务与前端（server.js / public/ / test/）
  db/                   本地 SQLite 源库（store.js / cli.js / client-merge.js / data/library.sqlite，gitignore）
  mvp/                  单条执行引擎（CLI、提取、规则求值、沙箱、日志、prompt）
    src/
      cli.js            CLI 入口
      extract.js        静态 HTML 提取草稿
      templates.js      站点提取模板库
      fetch.js          唯一礼貌网络出口
      rules.js          CSS / Legado 声明式规则引擎
      jsSandbox.js      node:vm 只读 DOM 沙箱
      check.js          五列矩阵与酷阅分组诊断
      prompt.js         脱敏 AI 求助 prompt
    examples/           晋江已验证样例；test/ 离线单测
scripts/
  validate_sources.py   Python S0–S5 + 酷阅五列统一校验入口
  validation/           规则解析、在线探测、缓存、报告与酷阅链路模块
  client_evidence.py    客户端实测证据闭环
  validate_json.py      BookSource 契约校验
  build_kuyue_sources.py / split_verified.py   书源库维护脚本（见下节）
data/client-verifications.json   脱敏证据库
docs/                  产品需求、架构设计、进度总览与类图/时序图
reports/               项目实测日志与清单
```

## 已有书源（顺带一提）

仓库附带整理好的可导入书源库，直接走 KUreader「书源管理 → 网络导入」即可，例如：
`https://raw.githubusercontent.com/qishangjh/ku-sources/main/sources/books.json`

| 文件 | 条数 | 说明 |
|---|---:|---|
| `sources/books.json` | 246 | 常规小说（推荐首次导入） |
| `sources/manga.json` | 67 | 漫画源 |
| `sources/all.json` | 394 | 总集（含成人向与工具） |
| `sources/verified.json` / `not-passed.json` | 154 / 644 | 全量 798 条去重源池的「已校验 / 未通过」拆分，逐条诊断见 `reports/verified-split/summary.md` |

库维护脚本：`scripts/split_verified.py`（重新拆分）、`scripts/build_kuyue_sources.py`（酷阅口径候选与字段级 diff，默认 dry-run）。完整进度、口径与待办见 [`docs/PROJECT-STATUS.md`](docs/PROJECT-STATUS.md)。

## 免责声明

1. 仅收录公开网络流传的第三方书源规则与排查记录，不 hosting、不分发、不代言任何作品内容，也不保证第三方站点的合法性或版权状态。
2. 不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；请勿在调试时填入 Cookie/登录信息并提交到公开仓库。
3. 成人向站点规则仅作技术存档，不面向未成年人，请勿在受限环境或面向公众的场景分发。
4. 按「现状」提供，不提供在线可用性承诺或技术支持保证；站点随时可能改版、失效或变更访问策略。
