# 书源问题求助（请帮我修复这条 Legado/KUreader 书源）
> 隐私提醒：以下内容已做脱敏，请**不要**在回复中要求我提供个人 Cookie、登录态、GitHub PAT 或任何鉴权凭据。
## 1. 基本信息
- 书源名称：晋江文学
- 书源地址：https://m.jjwxc.net/free
- 类型：bookSourceType=0（0小说/1音频/2漫画/3文件/4视频）
- 目标网页：https://m.jjwxc.net/free
## 2. 校验结论（酷阅口径）
- verdict: needs_client_test ｜ disposition: REVIEW ｜ authoritative: true
- all_four_pass: true
- 酷阅诊断分组：无（仅诊断，不自动禁用）
- 校验时间：2026-12-27T11:29:32.415Z ｜ 耗时：3548ms
## 3. 五列分项矩阵
| 环节 | 状态 | error_kind | 耗时(ms) | 原因 |
|---|---|---|---:|---|
| 搜索 | passed | - | 56 | 命中首条书「请你不要靠近我，先生」 |
| 发现 | needs_client_test | JS_RUNTIME_REQUIRED | 1373 | 发现列表规则含 @js: 脚本 |
| 详情 | passed | - | 993 | ruleBookInfo.name=passed |
| 目录 | passed | - | 1012 | 解析出 45 章，取前 2 章 |
| 正文 | passed | - | 39 | 正文规则命中 2753 字 |
## 4. 逐环节规则命中日志
- `搜索.bookList`: passed hits=4 → 请你不要靠近我，先生
- `发现.bookList`: passed hits=101 → 字段规则含 @js:，需客户端实测
- `info.name`: passed hits=1 → 请你不要靠近我，先生#古鉴_晋江文学城_【原创小说|纯爱小说】
- `toc.chapterList`: passed hits=45 → <tr itemprop="chapter" itemscope="" itemtype="http://schema. | <td align="center">
- `content.content`: passed hits=2 → 一。
　　[因为是第一个位面，所以你的任务很轻]
　　〔……THEN？〕
　　[任务很轻并不能说明你就可以因此掉以轻心，主要就是让你能更快更好地融入环境]
　　〔……SO？〕
　　[你需要注意你的人设——这非常重要。如果被人发现，你就有可能
## 5. 沙箱事件（脚本/联网拦截）
- 无
## 6. 书源 JSON（已脱敏）
```json
{
  "bookSourceComment": "",
  "bookSourceGroup": "正版书城,综合书源",
  "bookSourceName": "晋江文学",
  "bookSourceType": 0,
  "bookSourceUrl": "https://m.jjwxc.net/free",
  "bookUrlPattern": "",
  "customButton": false,
  "customOrder": 417,
  "enabled": true,
  "enabledCookieJar": false,
  "enabledExplore": false,
  "eventListener": false,
  "exploreUrl": "[\n{\n\"title\": \"-------- 分类 --------\",\n\"url\": \"\",\n\"style\": {\n\"layout_flexBasisPercent\": 1,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"现代无cp\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx5=5&mainview0=0&sd1=1&lx0=0&fg0=0&collectiontypes=ors&null=0&searchkeywords=&page={{page}}\",\n\"style\": {\n\"layout_flexBasisPercent\": 0.25,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"无cp\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx5=5&mainview0=0&sd0=0&lx0=0&fg0=0&collectiontypes=ors&null=0&searchkeywords=&page={{page}}\",\n\"style\": {\n\"layout_flexBasisPercent\": 0.25,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"古代无cp\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx5=5&mainview0=0&sd2=2&lx0=0&fg0=0&collectiontypes=ors&null=0&searchkeywords=&page={{page}}\",\n\"style\": {\n\"layout_flexBasisPercent\": 0.25,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"现代GL\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx3=3&mainview0=0&sd1=1&lx0=0&fg0=0&sortType=0&isfinish=0&collectiontypes=ors&searchkeywords=&page={{page}}\",\n\"style\": {\n\"layout_flexBasisPercent\": 0.25,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"GL\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx3=3&mainview0=0&sd0=0&lx0=0&fg0=0&collectiontypes=ors&null=0&searchkeywords=&page={{page}}&isfinish=2\",\n\"style\": {\n\"layout_flexBasisPercent\": 0.25,\n\"layout_flexGrow\": 1\n}\n},\n{\n\"title\": \"古代GL\",\n\"url\": \"http://www.jjwxc.net/bookbase.php?fw0=0&fbsj=0&ycx0=0&xx3=3&mainview0=0&sd2=2&lx0=0&fg0=0&sortType=0&is…(已截断，原长 34148 字符，可用 --scope full 查看完整文件)",
  "lastUpdateTime": 1680672641728,
  "loginUrl": "{\n  \"url\": \"http://m.jjwxc.net/\"\n}",
  "respondTime": 152094,
  "ruleBookInfo": {
    "coverUrl": "class.noveldefaultimage@src",
    "intro": "@js:\nli=String(java.getString('@@class.smallreadbody!0@span@text&&class.rightul.0@tag.li.1@text')).replace(/\\n/g,'•');\nintro=String(java.getString('@@id.novelintro.0@html'));\nresult=String(li+'\\n————————————————————'+intro);\na=result.replace(/作品视角/,'◎作品视角').replace(/\\s{2,}/g,'\\n').replace(/立意/,'◎立意').replace(/内容标签/,'    ◎标签').replace(/一句话简介/,'◎短简').replace(/搜索关键字：/,'◎').replace(/ ┃ /g,'\\n◎').replace(/•◎/g,'\\n◎').replace(/：•/,'：').replace(/(?:◎标签：|◎主角：|◎配角：|◎其它：|◎短简：|◎作品视角：)\\n/g,'').replace(/•$/gm,'')\n##手机地址：",
    "kind": "//*[@itemprop=\"updataStatus\"]/text()&&//*[@itemprop=\"genre\"]/text()&&//*[@itemprop=\"updataStatus\"]/font/text()##-##,",
    "lastChapter": "id.oneboolt@tag.tr.-2@tag.span.0@text&&id.oneboolt@tag.tr.-2@tag.td.-1@tag.span@text\n@js:result.replace(/\\n/g,'·').replace(/(.*?)\\[VIP\\]/,'🔒$1')",
    "name": "tag.title@text##《(.*?)》##$1###",
    "wordCount": "//span[@itemprop=\"wordCount\"]/text()"
  },
  "ruleContent": {
    "content": "class.b module@tag.li.0@textNodes&&class.b module@tag.li.1@textNodes##网友：|评分：|.*分\\｜.{4}",
    "imageStyle": "0",
    "themeAware": false
  },
  "ruleExplore": {
    "author": "@js:if(baseUrl.match(/www/)){\njava.getElement(\"@@tag.a.0\").text()\n}else{java.getElement(\"@@tag.a.1\").text()}",
    "bookList": "tbody@tr!0||class.b module@tag.li!-1",
    "bookUrl": "@js:if(baseUrl.match(/www/)){\njava.getElement(\"@@tag.a.1\").attr(\"href\")\n}else{result=java.getElement(\"@@tag.a.0\").attr(\"href\");\nif(result.match(/\\/(\\d+)/)){\nvar id=result.match(/\\/(\\d+)/)[1]\nresult=\"http://www.jjwxc.net/onebook.php?novelid=\"+id}\nelse{result=java.getElement(\"@@tag.a.p\").attr(\"href\");}}",
    "coverUrl": "tag.td.2@a@href||tag.a.1@href@js:result.replace(/.+novelid=/, 'http:\\/\\/i9-static.jjwxc.net\\/novelimage.php?novelid=')",
    "intro": "class.tooltip@rel&&tag.td.1@a@title##<br>|标签：|简介：|size=\"\\d+\"",
    "kind": "{{@@tag.td.4@text}},{{@@tag.td.5@text}},{{@@tag.td.3@text}},{{@@tag.span@text}}##(\\d+)",
    "lastChapter": "tag.td.8@text||tag.td.-1@text",
    "name": "@js:if(baseUrl.match(/www/)){\nresult=java.getElement(\"@@tag.a.1\").text()\n}else{\na=String(result).match(/有更新/)?'🔥有更新':'';\nresult=String(java.getElement(\"@@tag.a.0\").text()).replace(/《|》/g,'')+a}",
    "wordCount": "tag.td.-3@text"
  },
  "ruleSearch": {
    "author": "tag.a.0@text",
    "bookList": "@css:tbody tr:lt(5)",
    "bookUrl": "tag.a.1@href",
    "intro": "tag.td.2@text",
    "kind": "font@text&&tag.td.3@text&&tag.td.5@text",
    "lastChapter": "<js>\nvar a=String(result).match(/href=\"(onebook.php\\?novelid=\\d+)/)[1];\nvar url=\"http://www.jjwxc.net/\"+a;\norg.jsoup.Jsoup.connect(url).get()</js>\nid.oneboolt@tag.tr.-2@tag.span.0@text##(.*?)\\[VIP\\]##🔒$1",
    "name": "tag.a.1@text"
  },
  "ruleToc": {
    "chapterList": "@css:tr[itemprop~=chapter]",
    "chapterName": "tag.font@text&&tag.a.0@text##\\[VIP\\]\\n*##🔒",
    "chapterUrl": "tag.a.0@href||tag.a.0@rel\n<js>\nid=result.match(/ovelid=(\\d+)&chapterid=(\\d+)/);\nif(String(chapter.title).indexOf('🔒')>-1){\nresult='https://wap.jjwxc.net/vip/'+id[1]+'/'+id[2]\n}else{\nresult='https://m.jjwxc.net/book2/'+id[1]+'/'+id[2]}\n</js>",
    "updateTime": "tag.td.3@text&&tag.td.2@text&&tag.span.-1@text\n@js:result.replace(/\\n/g,'·').replace(/·/,'字·')"
  },
  "searchUrl": "https://www.jjwxc.net/bookbase.php?searchkeywords={{key}}&page={{page}},{\n  \"charset\": \"gbk\"\n}",
  "weight": 0
}
```
## 7. 我想让你做什么
- 用户诉求：请定位失败环节，给出可直接替换的规则字段或一条修复后的完整书源 JSON。
- 请按「搜索 → 发现 → 详情 → 目录 → 正文」逐项说明原因，优先给出声明式（CSS/JSONPath）修复方案；
- 若必须使用 `@js:` / `<js>`，请说明依赖的客户端环境与可能的登录要求；
- 返回 JSON 时请用 ```json 代码块包裹，方便我直接粘贴回工具复验。
