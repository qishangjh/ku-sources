# 单条书源傻瓜工具（MVP · Node.js）

单条执行：`网页提取书源 → 提交书源 → 酷阅口径校验 → 逐环节日志 → 可复制 AI prompt`。

## 运行

```bash
cd tools/mvp
npm install --no-audit --no-fund
node src/cli.js --url <网页URL>              # 提取草稿并校验
node src/cli.js --source <单条书源.json>     # 校验上传/粘贴书源
node --test test/*.test.js                   # 离线单元测试
# 可选：--out <目录> --scope rules_only --goal "我想修复发现页"
```

每个输出目录生成 4 个文件：`source.json`（书源）、`report.json`（结构化结果）、`log.md`（逐环节日志）、`prompt.md`（可复制 AI 求助提示词）。

## 架构与安全

- `fetch.js`：唯一网络出口，单根域 1 并发、≥1000ms 间隔、10s 超时、2MB 上限、gb18030 解码。
- `rules.js`：cheerio 规则引擎，支持 `@css:`、`:lt(n)`/`:eq(n)`/`:first`/`:contains()`、多类名、`@textNodes`/`@text`/`@html`/`@href`、负索引、`!n`/`-class` 排除、`&&`/`||`、`##正则##替换##` 与单对 `##正则##` 删除。
- `jsSandbox.js`：`node:vm` 隔离沙箱，禁用 `eval`/`Function`/`require`/`process`/网络，单脚本 ≤3s；`java.getElement` / `getString` / `getHtml` / `getAllElement` / `getUrl` 只读映射到已解析 DOM，支持 `.text()`/`.attr()`/`.absUrl()`，因此 `@js:` 发现页字段可在工具内自动求值；含 `Jsoup.connect` 等联网调用仍被拒绝并记 `js失效` 诊断。
- `check.js`：对齐酷阅 `BookSourceCheckRepository` 的双分支 × checkBook（详情/目录前 2 章/正文）与 10 组失败分组；五列矩阵与 `all_four_pass`；酷阅分组仅诊断，软失败绝不自动禁用。
- `extract.js`：静态 HTML 提取书源草稿（不执行页面 JS），支持 GET/POST 表单（含隐藏字段）、分页模板 `{{page}}`、JSON 数据块/疑似 JSON API、gb18030 编码与详情/目录/正文候选；遇到 JS 动态渲染给可编辑草稿 + 中文原因。JSONPath 草稿按 `needs_client_test / REVIEW` 处理，绝不自动禁用。
- `templates.js`：站点提取模板库（首个条目：晋江文学城手机版，来自实测样例）；命中已知站点优先使用已验证规则，可用 `--template off` 关闭以测试通用提取。
- `prompt.js`：默认全量脱敏 + `rules_only` 精简；fail-closed 断言阻断明文凭据输出。

## 已知边界

- `@js:` 中纯 DOM 绑定（`java.getElement` 等）已在沙箱内自动求值；仍依赖联网（`Jsoup.connect`）或客户端专有运行时对象的规则按 `needs_client_test` 或 `js失效` 诊断处理，需 KUreader 实测确认。
- 网页提取仅静态 HTML，遇到 JS 渲染的搜索表单会给出可编辑草稿与原因；JSON 接口草稿的 JSONPath 规则需客户端实测确认。
