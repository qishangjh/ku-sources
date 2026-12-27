# 单源实测日志：晋江文学（https://m.jjwxc.net/free）

## 1. 目标地址原始响应

```text
HTTP=200 size=33788 time_total=0.333357s redirect=

HTTP/2 200 
server: nginx
content-type: text/html
x-frame-options: ALLOW-FROM http://my.jjwxc.net/,https://my.jjwxc.net/,http://wap.jjwxc.net/,https://wap.jjwxc.net/
jj-tag: 1
cache-control: must-revalidate, no-cache, no-store, post-check=0, pre-check=0
date: Sun, 27 Dec 2026 10:39:46 GMT
eo-log-uuid: 4706504700774698202
eo-cache-status: MISS
```

响应体为 gb18030 编码的 WAP/XHTML 页面（33788 字节），站点本身在线。

## 2. 酷阅五列口径实测

- 书源：`晋江文学` | `https://m.jjwxc.net/free` | type=0 | group=`综合书源`

- searchUrl：`https://www.jjwxc.net/bookbase.php?searchkeywords={{key}}&page={{page}},{"charset":"gbk"}`

- 命令：`python3 scripts/validate_sources.py --mode kuyue --input source.json --out kuyue-report.json --workers 1 --timeout 10 --max-retries 1 --refresh --kuyue-timeout-ms 10000 --kuyue-threads 1`

- 结论：**`verdict = needs_client_test` / `disposition = REVIEW`**，`error_kind = RULE_UNSUPPORTED`，confidence = 0.45，未禁用

- 人话解释：这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。

## 3. 五列分项矩阵（酷阅口径）

| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |
|---|---|---|---:|---|
| 搜索 | `needs_client_test` | RULE_UNSUPPORTED | 53 | 声明式规则不可静态判定，需客户端实测 |
| 发现 | `needs_client_test` | JS_RUNTIME_REQUIRED | 0 | JS_UNOBSERVABLE: 酷阅 js失效 属客户端运行时异常，本工具不执行 JS，不可判定 |
| 详情 | `skipped` | - | 0 | 无首条书，跳过详情 |
| 目录 | `skipped` | - | 0 | 无首条书，跳过目录 |
| 正文 | `skipped` | - | 0 | 无首条书，跳过正文 |

- `all_four_pass = False`（未达四端全通：search=needs_client_test，discovery=needs_client_test，info=skipped，toc=skipped，content=skipped）
- `entry_branch = 无`
- `kuyue_groups = []`｜`kuyue_invalid_group_names = []`
- `kuyue_respond_time_ms = 10973`（酷阅失败口径 = timeoutMillis + 实际耗时；本次仅诊断，不写回源）

## 4. 阶段明细与证据

| 阶段 | passed | verdict | error_kind | 耗时(ms) | 证据 |
|---|---|---|---|---:|---|
| S0 | True | valid | - | 0 | - |
| S1 | True | valid | - | 0 | - |
| S2 | True | valid | - | 0 | - |
| S3 | True | valid | - | 158 | HTTP 200，响应 98516 字节 |
| S4 | False | needs_client_test | RULE_UNSUPPORTED | 0 | HTTP 200，响应 98516 字节 |
| S5 | False | unknown | - | 0 | - |

证据记录：

- `S3` `checked_at=2026-12-27T10:43:41.890Z` `latency_ms=80` `HTTP 200` `https://www.jjwxc.net/bookbase.php?searchkeywords=abc123&page=1` content_type=text/html body_len=97707
- `S4` `checked_at=2026-12-27T10:43:41.890Z` `latency_ms=80` `HTTP 200` `https://www.jjwxc.net/bookbase.php?searchkeywords=abc123&page=1` content_type=text/html body_len=97707
- `KUYUE_SEARCH` `checked_at=2026-12-27T10:43:42.863Z` `latency_ms=53` `HTTP 200` `https://www.jjwxc.net/bookbase.php?searchkeywords=abc123&page=1` content_type=text/html body_len=97707

## 5. 为什么不能自动判定通过（规则源码依据）

- `ruleSearch.bookList` = `@css:tbody tr:lt(5)` → 使用 Legado 扩展 `@css:` 前缀与 `:lt(5)`，我们的声明式 CSS token 解析器不支持该语法，因此 S4/Search 落 `RULE_UNSUPPORTED / needs_client_test`。
- `ruleExplore.bookList` = `tbody@tr!0||class.b module@tag.li!-1`；`ruleExplore.name` / `bookUrl` / `author` 均为 `@js:`（含 `java.getElement`），`exploreUrl` 为 34 KB 的分类 JSON；脚本式规则不可由工具代跑，落 `JS_RUNTIME_REQUIRED / needs_client_test`。
- `ruleToc.chapterList` = `@css:tr[itemprop~=chapter]`；`ruleContent.content` 使用 `@textNodes`；均为客户端专用语法，且因无首条书而跳过详情/目录/正文。

## 6. 结论与下一步

源站可达、搜索端点 `HTTP 200`（97,707 字节，87ms），但规则含 `@css:` / `@js:` / `@textNodes` 等客户端扩展语法，工具按安全边界不执行脚本，给出「待复核」而非「失效」。
下一步：在 KUreader 中导入该源，实测搜索、发现、目录、正文四项，把实测结果登记到修改页客户端证据；或让我们扩展声明式解析器支持 `@css:` / `:lt(n)` / `@textNodes`，再重跑一次。

完整原始日志见同目录 `run.log`（264 行），结构化报告见 `kuyue-report.json`。
