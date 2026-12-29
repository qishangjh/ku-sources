# 单条书源傻瓜工具（MVP · Node.js）

单条执行：`网页提取书源 → 提交书源 → 酷阅口径校验 → 逐环节日志 → 可复制 AI prompt`。

## 运行

```bash
cd tools/mvp
npm install --no-audit --no-fund
node src/cli.js --url <网页URL>              # A/B/C 候选池 → 统一校验 → 推荐并输出
node src/cli.js --url <网页URL> --strategy extract   # 仅现场提取（不查库）
node src/cli.js --source <单条书源.json>     # 校验上传/粘贴书源
node src/cli.js --source my.json --script-probe  # 开启脚本实测（受控联网执行 Legado 脚本）
node --test test/*.test.js                   # 离线单元测试
# 可选：--out <目录> --scope rules_only --goal "我想修复发现页"
```

每个输出目录生成 4 个文件：`source.json`（书源）、`report.json`（结构化结果）、`log.md`（逐环节日志）、`prompt.md`（可复制 AI 求助提示词）。

## 架构与安全

- `fetch.js`：唯一网络出口，单根域 1 并发、≥1000ms 间隔、10s 超时、2MB 上限、gb18030 解码。
- `rules.js`：cheerio 规则引擎，支持 `@css:`、`:lt(n)`/`:eq(n)`/`:first`/`:contains()`、多类名、`@textNodes`/`@text`/`@html`/`@href`、负索引、`!n`/`-class` 排除、`&&`/`||`、`##正则##替换##` 与单对 `##正则##` 删除。
- `jsonPath.js`：轻量 JSONPath 求值（`$.[*]`、`$..key`、`[0,1]`、`{{$.field}}`），供 JSON 搜索/发现响应使用。
- `jsSandbox.js`：`node:vm` 隔离沙箱，禁用 `eval`/`Function`/`require`/`process`/网络，单脚本 ≤3s（脚本实测 ≤15s），payload 上限 2MiB / 堆 256MB；`java.getElement` / `getString` / `getHtml` / `getAllElement` / `getUrl` 只读映射到已解析 DOM，支持 `.text()`/`.attr()`/`.absUrl()`，`org.jsoup.Jsoup.parse().select()`、`source` / `cookie` / `cache`、IIFE 与尾表达式返回、Rhino `[a,b]=>` 箭头语法归一化。**脚本实测模式（`--script-probe`）**额外开放受控 Legado 运行时：`java.ajax/get/post/put`、`jsLib`（按酷阅 `SharedJsScope` 语义同上下文加载，支持 `this.java`；JSON 形式仅 eval 绝对 URL 值且纳入请求预算）、`timeFormat/t2s/getElements/getStringList/base64DecodeToByteArray/ajaxAll`（`getElements`/`getStringList` 返回兼具 `size()/get()/toArray()` 与 JS 数组行为的包装，`ajaxAll` 返回项兼容 `body()`/`code()`/`raw().code()`/`callTime()`；`skipRateLimit` 忽略，顺序受控执行）、`getCookie/putCookie/removeCookie`、`encodeURI`（GBK）、`base64Encode/Decode`、`md5Encode`、`sha256`、`source.getBook/getString/get`，`java.put/get` 共享变量贯穿多个脚本事件。
- `scriptHttpWorker.js`：脚本实测的同步 HTTP 桥接子进程；仅 http/https、DNS 解析后拒绝本机/私网地址（防 SSRF）、总耗时 ≤15s、请求数 ≤20、单次 ≤6s。
- `check.js`：对齐酷阅 `BookSourceCheckRepository` 的双分支 × checkBook（详情/目录前 2 章/正文）与酷阅诊断分组；五列矩阵与 `all_four_pass`、`failed_stages` 精确失败环节；首选探测词「我的」+ 5 词换词复核，支持 POST 选项、相对 URL、内联 `@js:` 初始化、`<a,b,c>` 分页括号与空结果识别；软失败（`needs_client_test` / `timeout` / `auth_required` / `unknown`）绝不自动禁用。
- `extract.js`：静态 HTML 提取书源草稿（不执行页面 JS），支持 GET/POST 表单（含隐藏字段）、分页模板 `{{page}}`、gb18030 编码与详情/目录/正文候选；**结构化 HTML 书单优先**于内嵌 JSON 猜测（候选含 `.book-li` / `.tt` / `.tjimg` / `.piclist-img` / `div.item` 并打分）；自动从分类/榜单入口生成 `exploreUrl` + `ruleExplore`；仅当内嵌数组确含书名与链接/ID 键时才走 JSON 书单，随后才探测静态 JSON API；遇到 JS 动态渲染给可编辑草稿 + 中文原因。E1–E5 增强：无 `<form>` 的 `onclick`/脚本 `location` 赋值静态识别（E1）、GBK 全路径统一附加 `charset` 选项（E2）、免费/VIP 多章节容器合并为 `@css:` 选择器组（E3）、`og:novel:*` meta 详情回退（E4）、站点模板入口退出制作流程（E5）。
- `candidates.js`：A 库内精确复用（同 host）/ B 相似框架参考（同根域 + `findSimilar` 0.7）/ C 现场提取（始终全链路）候选池；统一 `checkSource` 校验、预算标记与推荐择优（门禁与通过环节优先，同分库内复用优先，仍同分并列展示）；只返回校验结果、不写库。
- `siteAlive.js`：站点存活判定纯函数（`PROTECTED_SUCCESS / ALIVE / ALIVE_BLOCKED / REDIRECT / UNKNOWN / DEAD`），仅停服公告、默认页、域名停放、持续 DNS/连接失败、持续 404/502/503/504 等证据确凿才判真失效。
- `templates.js`：历史站点模板示例（晋江/起点，来自实测样例）；**已退出制作流程**，统一以书源库为准，示例文件保留作回归资料。
- `prompt.js`：默认全量脱敏 + `rules_only` 精简；fail-closed 断言阻断明文凭据输出。

## 已知边界

- 默认只读沙箱下，`@js:` 中纯 DOM 绑定（`java.getElement` 等）自动求值；需要联网（`Jsoup.connect` / `java.ajax`）或客户端专有运行时对象的规则按 `needs_client_test` 诊断处理，可开启 `--script-probe` 由受控运行时代跑，或交 KUreader 实测确认。所有脚本实测均走独立低权限进程（不再存在同进程 `sandbox_compat` 降级）；`@webjs:` 与未实现 `java.*` 返回结构化诊断而非伪成功。
- 网页提取仅静态 HTML，遇到 JS 渲染的搜索表单会给出可编辑草稿与原因；JSON 接口草稿的 JSONPath 规则需客户端实测确认。
