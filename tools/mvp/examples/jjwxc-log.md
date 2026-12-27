# 单条书源校验日志
- 书源：晋江文学 | https://m.jjwxc.net/free
- 时间：2026-12-27T11:29:32.415Z ｜ 耗时：3548ms
- 结论：needs_client_test / REVIEW ｜ all_four_pass=true
- 酷阅诊断分组：无
## 逐环节日志
- [2026-12-27T11:29:32.416Z] S0: 契约校验通过（字段类型与必需规则键齐全）
- [2026-12-27T11:29:32.473Z] SEARCH: HTTP 200 gb18030 98516字节 56ms · https://www.jjwxc.net/bookbase.php?searchkeywords=abc123&page=1
- [2026-12-27T11:29:32.486Z] SEARCH: 命中首条书「请你不要靠近我，先生」 bookUrl=onebook.php?novelid=3177348
- [2026-12-27T11:29:33.860Z] DISCOVERY: HTTP 200 gb18030 237688字节 · https://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx5=5&mainview0=0&sd1=1&lx0=0&fg0=0&collectiontypes=ors&null=0&searchkeywords=&page=1
- [2026-12-27T11:29:34.874Z] INFO: HTTP 200 · ruleBookInfo.name=passed 请你不要靠近我，先生#古鉴_晋江文学城_【原创小说|纯爱小说】
- [2026-12-27T11:29:35.890Z] TOC: HTTP 200 · chapterList 命中 45 章 → <tr itemprop="chapter" itemscope="" item | <td align="center">
- [2026-12-27T11:29:35.963Z] CONTENT: HTTP 200 · passed · 正文规则命中 2753 字
- [2026-12-27T11:29:35.963Z] DONE: verdict=needs_client_test / disposition=REVIEW / all_four_pass=true / 酷阅分组=无
## 五列矩阵
| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |
|---|---|---|---:|---|
| search | passed | - | 56 | 命中首条书「请你不要靠近我，先生」 |
| discovery | needs_client_test | JS_RUNTIME_REQUIRED | 1373 | 发现列表规则含 @js: 脚本 |
| info | passed | - | 993 | ruleBookInfo.name=passed |
| toc | passed | - | 1012 | 解析出 45 章，取前 2 章 |
| content | passed | - | 39 | 正文规则命中 2753 字 |
