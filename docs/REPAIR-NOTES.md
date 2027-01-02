# 书源修复经验笔记与迭代优化

> 记录 2026-12-28 ~ 2027-01-02 期间主流书源修复、引擎口径修正与数据治理的实践经验，供后续修复与迭代参考。
> 配套文档：`docs/PROJECT-STATUS.md`（变更流水）、`docs/validation-design.md`（校验体系）、`docs/candidate-workflow.md`（查库复用与现场提取）。

## 1. 修复标准流程

1. **分层定位**：从 `book_sources.report_json` 读 `stage_matrix`（`search / discovery / info / toc / content`），先确定失败环节与 `error_kind`，不要一上来改规则。
2. **离线复现**：把搜索/详情/目录/正文页面抓下来存到临时目录，用 `rules.js` 的 `selectElements` / `evaluateRule` 离线验证选择器，避免反复联网试错。
3. **抓页分析**：看真实 HTML 结构（类名统计、表单 `action/method/input name`、响应 `charset`、是否 JS 模板/混淆签名、是否重定向到新域名）。
4. **小步改规则**：只改失效字段（`searchUrl`、`ruleSearch.*`、`ruleToc.*`、`ruleContent.*`），保留可用部分；每次改动后用 `checkSource` 单条验证五列。
5. **写库与验证**：`store.updateSource` + `store.recordValidation` 写运行库（`.runtime/library.sqlite`），先备份；确认 `verdict=valid / disposition=ENABLE`。
6. **重建种子库**：运行库 `VACUUM INTO` 生成新种子库，删除 `backup_records`，检查 `integrity_check=ok` 与统计口径。
7. **同步基线**：更新 Web 真实库测试断言（成功数 / local / client / diagnostic / 导出数 / 分页页数）、README 统计与 `docs/PROJECT-STATUS.md`。
8. **全量回归**：`npm test` + Python `unittest discover`，通过后提交推送。

## 2. 引擎侧经验（口径与能力）

### 2.1 搜索探测词

- **问题**：引擎固定用 `['我的', '小说', '三', 'a', 'abc123']` 探测，很多站点搜「我的」确实无结果，被误判为搜索失效（`CSS_TOKEN_MISS` / `EMPTY_SEARCH_RESULT`）。
- **修复**：对齐客户端，`ruleSearch.checkKeyWord` 优先作为首个探测词：`probeKeys = [checkKeyWord, ...PROBE_KEYS]`。
- **经验**：`checkKeyWord` 是源作者声明的校验词，是站点上确定存在的结果，优先使用能显著降低误判；对确实没有 `checkKeyWord` 的源，补一个站内常见词（如「万族之劫」）也是合理修复。

### 2.2 空结果判定时机

- **问题**：`detectAntiCrawl` 在解析列表之前就用 `EMPTY_RESULT_RE`（含宽泛的「没有找到」「暂无数据」）判空结果。结果页侧栏/推荐位常含这类文案，导致**有结果的页面被误判为空结果并换词**；换词请求带上前一次 Cookie 后被站点重定向到首页（`#526/#527`）。
- **修复**：空结果判定延后到 `extractFirstBook` 解析失败之后；解析到首条书就直接通过。
- **经验**：内容状态判定（空结果/无匹配）必须放在结构解析之后；宽泛文案只能作为弱信号。

### 2.3 搜索严格口径与成功依据

- 搜索分支存在（非 `not_applicable`）时，必须以 `search passed` 为准，发现分支不得兜底搜索失败。
- 搜索硬失败（规则未命中/空结果/HTTP 异常）→ `rule_mismatch / QUARANTINE`；反爬/限流/超时/连接类软失败 → `unknown / REVIEW`（不自动禁用）。
- 去掉旧基线（legacy/受保护）与客户端标签成功依据：所有成功源必须是本地四链实测通过（`local_four_pass`），`successful_client = 0`、`successful_diagnostic = 0`。
- **S0 确定性失败**（`CONTRACT_INVALID` / `s0_errors`）无视 `preserveSuccess`，直接 `invalid / QUARANTINE` 并清成功时间；合并替换路径同样要求 `validateS0` 通过。

### 2.4 规则引擎能力补齐

| 能力 | 说明 | 触发案例 |
|---|---|---|
| JSONPath `\|\|` 备选路径 | 空结果继续尝试下一候选（Node `jsonPath.js` 与 Python `probe.py` 同步） | 番茄发现 `$.data.result\|\|$.data.data` |
| JSON 目录 `chapterUrl` 模板 | `ruleToc.chapterUrl` 支持 `{{$.field}}`（如 `chapter_newid`） | 看漫画 `#223/#695` |
| 正文 `JSONPath 前缀 + @js:` | 先把前缀结果作为 `result` 传入脚本 | 看漫画 `chapter_img_list` → `<img>` |
| 尾表达式箭头函数 | `splitTrailingExpr` 不再把 `=>` 与字符串内 `=` 误判为赋值 | 看漫画正文 `map(x=>...)` |
| JSON 目录 `$.data` 写法 | `-$.data.[*]` 这类 `-` 前缀 + `.[` 写法无法解析，改 `$.data` | 看漫画 `#223/#695` |
| 常驻沙箱 worker | `sandboxWorker.js --resident` NDJSON；池化复用进程，每次求值仍新建 vm context；超时/SIGXCPU 归 `JS_SANDBOX_TIMEOUT`、OOM/SIGABRT 归 `JS_SANDBOX_RESOURCE_LIMIT`；空闲 worker `unref` 不阻塞父进程退出 | 脚本型源校验提速 |

### 2.5 礼貌层与性能

- **同域排队不消耗自身超时**：超时定时器移到取得同域锁并等满间隔之后。
- **重试/重定向也走同域槽位**：`withHostSlot(host, fn)` 统一「取锁→等满 ≥1000ms→发包→记时间→释放锁」；`hostLocks` 释放即删、`hostLast` 独立 TTL 清理。
- **按 host keep-alive**：`http/https.Agent`（`keepAlive:true, maxSockets:1`），同域多次请求不再重复 TCP/TLS 握手。
- **API 记忆化**：`store.dataVersion()` 写事务提交递增；`/api/library` 分页/筛选、`/ids`、`/options`、`/groups`、`/stats` 按版本号缓存（上限 200）。
- **`/api/v1` 信封瘦身**：只返回统一信封，不再复制 `data` 顶层旧字段（旧 `/api` 保持兼容）。

## 3. 站点/规则修复案例库

| 站点/类型 | 症状 | 根因 | 修复 |
|---|---|---|---|
| 飞卢小说网 `#799` | 搜索无结果、目录漏章 | 搜索在 `b.faloo.com` 且关键词需 GBK；免费/VIP 目录分两个容器；详情在 `meta[name="og:novel:*"]` | `{"charset":"gb2312"}`；目录双容器 `.c_con_li_detail_p a, a.c_con_li_detail`；`og:novel:*` 元信息 |
| 番茄小说 `#4` | 发现榜单/频道全部返回同一批 16 本且翻页为空 | `bookmall/cell/change/v1` 与 `bookmall/tab/v` 参数失效 | 改用 `api-lf.fanqiesdk.com/.../rank_list/v2/`（`side_type=10/11/12/13/15`）与 `api.fanqiesdk.com/.../new_category/book_list/v1/`；`ruleExplore` 改声明式 JSONPath + `\|\|` |
| 番茄小说 `#4` | 原库 `jsLib` 被破坏 | 归一化副本把 `openudid` 脱敏成 `***`、删换行导致 `//` 注释吞函数 | 用未脱敏原始源；归一化阶段避免破坏 `jsLib`，建议加 Rhino 语法预检 |
| 番茄漫画 `#673` | 正文「暂无图片」 | CM 通道 `novel/playerapi/full/mget` 返回空 body | 改用 DH 通道 `novel.snssdk.com/reader/content/v1`，解析 `picInfos[].picUrl` |
| 番茄漫画 `#673` | 发现入口返回小说 | `tab_type=9` 已返回小说列表，无可用漫画发现接口 | 关闭发现入口（`enabledExplore=false`），保留搜索/详情/目录/正文 |
| 起点中文 `#77` | 发现 403、搜索失效、目录 WAF、正文选择器不存在 | 移动端接口需 `_csrfToken`；旧哈希类名失效；目录接口返回 202 挑战 | 发现用移动端 SSR 榜单页；目录 `/book/{bid}/catalog/`；正文取 `vite-plugin-ssr_pageContext` JSON 的 `chapterInfo.content` |
| 看漫画 `#223/#695` | 搜索可用但目录/正文失败 | `ruleToc.chapterList = -$.data.[*]` 无法解析；JSON 目录章节 URL 模板未展开；正文 `JSONPath+@js` 前缀未传 result；尾表达式 `=>` 误判 | 目录改 `$.data`；引擎补 3 项能力（见 §2.4） |
| JIEQI 表格型站点 `#815/#1146/#1288/#1300/#2454` | `ruleSearch.bookList = tbody@tr!0` 未命中 | 页面 `<table>` 无 `<tbody>`（浏览器会补，解析器不补） | 改 `class.grid@tr!0` / `id.author@tr!0` |
| 搜索 URL 脚本前缀 `#95/#101/#1762/#206/#190` | `TEMPLATE_UNRESOLVABLE` | `searchUrl` 以 `{{cookie.removeCookie(source.getKey())}}`、`{{url=source.getKey(); cookie.removeCookie(url)}}`、`{{java.connect(...).url()}}` 开头 | 剥离无副作用前缀（工具不执行脚本，但前缀只清 cookie/取当前地址，直接去掉即可） |
| 表格/列表结构更新 `#805/#1884/#1149/#1392` | `bookList` 未命中 | 站点改版：`class.item`（速读谷）、`class.bookbox`（4020）、`class.info`（小说旗/88小说） | 按新结构重写 `bookList/name/bookUrl` |
| 搜索入口迁移 `#249/#1181` | 搜索 URL 脚本动态/404 | 八一中文改为 POST `/sosoa6be2.html`；丫丫改为 `/searcha6.html?searchkey=` | 更新 `searchUrl` 与参数 |
| 域名迁移 | 旧域名 404 或重定向丢参数 | `xs7.com→ixs7.com`、`88xiaoshuo.com→.net`、`yuanzunxs.cc→yuanzunxs8.com`、`kunnu.com→kunnu8.com`、`rdqsdy.net→.cc`、`qu-la.com→.cc` | 搜索 URL 用新域名；`bookSourceUrl` 暂保留原值避免 identity 变更 |
| GBK 站点编码 `#83/#90/#554/#579` | 搜索空结果/500 | 站点为 GBK：`ie=gbk` 但规则没写 `charset` 会用 UTF-8 编码关键词；误删 `charset` 也会失败 | `searchUrl` 尾部加 `{ "charset": "gbk" }`；GBK 站保留 charset |
| 关键词长度限制 `#1653` | `alert("关键字最少 10 个字符")` | 站点要求搜索词 ≥10 字符 | 需 `checkKeyWord` 用长词；但长词无结果，暂不可修 |
| 站点禁止搜索 `#1184` | `alert("对不起,本站禁止搜索")` | 站点关闭搜索 | 无法修 |
| 站点搜索关闭/异常 `#520/#1327/#1896/#1944` | POST/GET 均返回首页或 0 结果 | 站点搜索功能失效或参数/风控 | 无法声明式修 |
| JS 签名/模板接口 `#375/#1578/#1518` | 搜索页为 doT 模板 + 混淆 JS 签名 | 搜索走加密 API，需执行前端 JS | 客户端可能可用；工具侧需浏览器/JS 运行时 |
| 验证码/CF `#1649/#2091` | 验证码页 / `Cf-Mitigated: challenge` | 人机验证 | 软失败 `unknown/REVIEW`，人工验证后继续 |

## 4. 常见坑与排查技巧

- **编码乱码方向**：标题出现 `涓囨棌涔嬪姭` 是 UTF-8 字节被 GBK 解码 → 说明站点是 UTF-8，规则里 `charset: gbk` 是错的；反之若 UTF-8 请求返回 500 或空结果，多为 GBK 站需补 `charset`。
- **`charset` 选项作用**：`substituteTemplates` 对 URL 与 body 的 `{{key}}` 都做百分号编码，`charset` 决定编码表；POST 表单 body 编码与站点预期不一致会返回空结果页。
- **空结果文案**：`looksLikeEmptySearch` 的 `EMPTY_RESULT_RE` 很宽，判断空结果前先确认列表容器是否真的为空。
- **`.-1` 索引**：`tag.h3@tag.a.-1@text` 引擎支持（取最后一个 a），不要误以为是语法问题。
- **`tbody` 自动补全**：JIEQI/杰奇模板大量使用 `<table><tr>` 无 `tbody`，规则写 `tbody@tr` 会 0 命中，改 `class.grid@tr!0` 或 `table@tr`。
- **重定向丢参数**：用旧域名访问 `/?s=关键词` 可能被 301 到新域名首页并丢掉 query，需直接用新域名。
- **cookie 前缀**：`{{cookie.removeCookie(...)}}` 是 Legado 搜索前清 cookie 的常见写法，工具不执行脚本，剥离前缀不影响搜索。
- **cookie 影响二次请求**：同一会话换词时带上第一次的 Cookie，部分站点会重定向到首页，导致「第一次有结果、第二次空」的假象。
- **验证方式**：改规则后先用 `checkSource` 单条验证；脚本型源开 `scriptProbe: true`；最终以 `valid/ENABLE` 且五列全通为准。

## 5. 未修清单与后续迭代优化

### 5.1 本轮未修的 20 条（仅搜索失效）

| 分类 | 编号 | 后续方向 |
|---|---|---|
| 站点搜索关闭/异常 | `#520 #1327 #1896 #1944` | 观察站点是否恢复；或改用站内其他入口（分类/榜单）做发现兜底 |
| 站点禁止搜索 | `#1184` | 无解，保持 `unknown/REVIEW` |
| JS 签名/模板接口 | `#375 #1578 #1518` | 中期：接入常驻 Rhino/headless 浏览器执行前端 JS，或逆向签名接口 |
| 搜索 404/迁移后无入口 | `#108 #1807 #1833 #1561 #1380 #1594 #1078` | 跟踪域名迁移与搜索入口；`#108` 的 `yuanzunxs8.com` 搜索路径待重新确认 |
| 验证码/CF 挑战 | `#1649 #2091` | 保持软失败，人工验证后继续 |
| 站点临时超时 | `#579 #1678` | 后续重测（曾通过） |

### 5.2 引擎迭代建议（按优先级）

1. **搜索 URL 脚本前缀安全剥离**：对 `{{cookie.removeCookie(...)}}`、`{{url=source.getKey(); cookie.removeCookie(url)}}` 等纯清 cookie/取当前地址前缀，工具自动剥离并提示，不再直接判 `TEMPLATE_UNRESOLVABLE`（本轮已手工修 5 条，可在解析层统一处理）。
2. **charset 自动推断**：从搜索 URL 的 `ie=gbk`、表单 `accept-charset`、页面 `<meta charset>` 推断编码，减少必须显式写 `charset` 的规则。
3. **`tbody` 兼容**：`selectElements` 对 `tbody@tr` 在无 `tbody` 时回退 `table@tr` / 直接 `tr`，对齐浏览器与 Jsoup 行为。
4. **重定向后重试**：搜索/发现请求若被 301 到同站新域名并丢失 query，尝试用 `finalUrl` 的 origin 重新拼接原路径+query。
5. **空结果判定语义化**：除 `EMPTY_RESULT_RE` 外，增加「结果容器存在则非空」的结构判断；把「站点搜索疑似关闭（返回首页/固定错误页）」单独归类，避免和规则失效混淆。
6. **列表列存储（中期）**：把 `error_type`、`failed_stages`、`stage_matrix` 摘要写入独立列，列表查询不再解析 `report_json`（当前 `/api/library` 已做版本号记忆化，但 100KB 响应仍可继续瘦身）。
7. **规则语法兼容性**：继续对齐 KUreader 的 Jsoup/Legado 语法（如 `@tag.a`、`@css:`、`!0` 排除索引），减少「我们通过、客户端失败」的差异。
8. **脚本实测常态化**：对含 `@js`/`jsLib` 的源在写库前自动跑 `scriptProbe: true`，避免 V8 通过但 Rhino 报错的源进入成功基线。

### 5.3 工具链/流程迭代建议

1. **批量探测脚本沉淀**：把「抓首页表单 → 抓搜索页 → 类名统计 → 生成候选选择器」脚本整理成 `tools/` 下的维护工具，避免每次临时写脚本。
2. **种子库重建脚本化**：`VACUUM INTO` + 清 `backup_records` + 统计校验 + 自动更新 Web 测试基线数字，减少手工同步遗漏。
3. **修复模板化**：把常见修复（清前缀、补 charset、换表格选择器、补 checkKeyWord）做成可批处理的规则转换器，输出 diff 供确认。
4. **成功基线快照对比**：每次批量修复后输出「新增通过 / 降级 / 新失效」清单，便于回归审查。
5. **定期巡检**：对 `valid/ENABLE` 源按月抽样复测，尽早发现站点改版导致的规则失效。

## 6. 修复检查清单（Checklist）

- [ ] 备份运行库（`/workspace/backups/runtime-db-*`）
- [ ] 确认失败环节与 `error_kind`（`report_json.stage_matrix`）
- [ ] 抓取真实页面并离线验证新选择器（`selectElements`/`evaluateRule`）
- [ ] 单条 `checkSource` 五列通过（脚本型源开 `scriptProbe`）
- [ ] `updateSource` + `recordValidation` 写运行库，确认 `valid/ENABLE`
- [ ] `VACUUM INTO` 重建种子库、清 `backup_records`、核对统计
- [ ] 同步 Web 测试断言、README 统计、`docs/PROJECT-STATUS.md`
- [ ] `npm test` + Python `unittest discover` 全通过
- [ ] 提交推送，确认本地与远端一致
