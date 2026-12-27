# KUreader 书源导入规则与字段规范

> 本文依据 CalibreMD3（KUreader 主工程）实际代码整理，适用于本仓库的 Legado 格式漫画书源（`bookSourceType = 2`）。
> 代码依据：`BookSource.kt`、`BookSourceViewModel.kt`、`BookSourceType.kt`、`BookSourceScreen.kt`、`ImportComponents.kt`、`AnalyzeRule.kt`、`AnalyzeByJSoup.kt`、`AppPattern.kt`、`BookSourceEditScreen.kt`、`MangaConfigScreen.kt`、`strings.xml`、`app/build.gradle.kts`。

---

## 1. 四种导入方式与菜单路径

入口：**主界面 → 书源管理**（`R.string.book_source_manage`）→ 右上角菜单，对应 `BookSourceScreen.kt` 的 `source_actions` 菜单组：

| 导入方式 | 菜单项 | 代码入口 | 实际行为 |
|---|---|---|---|
| 网络导入 | `网络导入`（`import_on_line`） | `SourceInputDialog(title="网络导入", hint="请输入 URL 或 JSON")` → `BookSourceIntent.Import(input)` | 输入以 `http://` / `https://` 开头走 `input.isAbsUrl()`，由 OkHttp 下载后解析；URL 结尾可加 `#requestWithoutUA` 以去掉默认 UA |
| 本地文件导入 | `本地导入`（`import_local`） | `importDocument.launch(arrayOf("application/json", "text/plain", "text/*"))` | 经 `input.isUri()` 打开系统文件选择器，读取文件流解析 |
| 二维码导入 | `二维码导入`（`import_by_qr_code`） | `qrCodeImport.launch(null)` | 扫码得到书源 URL 或 JSON 文本，再交给 `BookSourceIntent.Import` |
| 剪贴板 / 粘贴 JSON | 在「网络导入」输入框直接粘贴 JSON；或书源编辑页菜单 `粘贴源`（`paste_source`） | `else -> StringReader(input)` / `BookSourceEditRoute.kt` 读取剪贴板 | 非 URL、非 Uri 的输入按原始 JSON 文本解析（空剪贴板提示 `clipboard_empty`） |

此外，应用还支持 `initialImportUrl` 深链直接进入书源管理并触发导入，以及导入结果中的 `sourceUrls` 远程地址清单（递归拉取）。

### 导入解析流程（BookSourceViewModel.kt）

1. `importSources(input)` 按 URL / Uri / 纯文本分发，得到 `Reader`。
2. `parseBookSourceImport(reader)` 创建 `JsonReader` 并设置 `strictness = Strictness.LENIENT`：
   - 顶层 `BEGIN_ARRAY`：逐元素 `GSON.fromJson(jsonReader, BookSource::class.java)` 流式反序列化，避免整份文本入内存；
   - 顶层 `BEGIN_OBJECT`：`JsonParser.parseReader` 建树；若含 `sourceUrls` 数组则逐个远程拉取并递归解析，否则按**单个书源对象**解析。
3. `parseImportSources` 校验 `require(sources.all { it.bookSourceUrl.isNotBlank() })`，失败提示「不是书源」(`book_source_invalid_source`)；Gson 解析异常统一翻译为「格式不正确」(`invalid_format`)。
4. 进入 `BatchImportDialog` 导入预览：按 `bookSourceUrl` 与本地已有源对比，标记「新增 / 更新 / 已存在」（`lastUpdateTime > old.lastUpdateTime` 判为更新），可勾选、编辑，并可设置是否保留原名称、分组与启用状态。

---

## 2. BookSource 关键字段及类型

以 `BookSource.kt` 为准（Kotlin 声明，`@PrimaryKey` 为 `bookSourceUrl`）：

| 字段 | 类型 & 默认值 | 说明 |
|---|---|---|
| `bookSourceUrl` | `String = ""` | **主键**，源站根地址（含 http/https），不能为空；重复 URL 会覆盖/更新 |
| `bookSourceName` | `String = ""` | 书源显示名称 |
| `bookSourceGroup` | `String? = null` | 分组，可用逗号分隔多分组 |
| `bookSourceType` | `Int = 0` | 书源类型，漫画源固定为 `2` |
| `bookUrlPattern` | `String? = null` | 详情页 URL 正则 |
| `customOrder` | `Int = 0` | 手动排序编号（**数值**） |
| `enabled` | `Boolean = true` | 是否启用 |
| `enabledExplore` | `Boolean = true` | 是否启用发现 |
| `enabledCookieJar` | `Boolean? = true` | 是否启用 OkHttp CookieJar 自动保存 Cookie |
| `concurrentRate` | `String? = null` | 并发率，如 `2/1000` |
| `header` | `String? = null` | 请求头 JSON 字符串，如 `{"User-Agent":"...","Referer":"..."}` |
| `jsLib` / `loginUrl` / `loginUi` / `loginCheckJs` / `coverDecodeJs` | `String? = null` | JS 库、登录与封面解密相关规则 |
| `bookSourceComment` / `variableComment` | `String? = null` | 注释 / 自定义变量说明 |
| `lastUpdateTime` | `Long = 0` | 最后更新时间（毫秒时间戳，**数值**），用于排序与导入更新判定 |
| `respondTime` | `Long = 180000L` | 响应时间（毫秒，**数值**），用于智能排序 |
| `weight` | `Int = 0` | 智能排序权重（**数值**） |
| `searchUrl` | `String? = null` | 搜索地址表达式 |
| `ruleSearch` | `SearchRule? = null` | 搜索结果规则（关键：`bookList`、`name`、`author`、`bookUrl`、`coverUrl`…） |
| `ruleBookInfo` | `BookInfoRule? = null` | 详情页规则（关键：`init`、`name`、`coverUrl`、`intro`、`tocUrl`…） |
| `ruleToc` | `TocRule? = null` | 目录规则（关键：`chapterList`、`chapterName`、`chapterUrl`、`nextTocUrl`…） |
| `ruleContent` | `ContentRule? = null` | 正文/图片规则（关键：`content`、`imageStyle`、`imageDecode`、`replaceRegex`…） |
| `ruleExplore` / `ruleReview` | `ExploreRule?` / `ReviewRule?` | 发现页与段评规则 |
| `exploreUrl` / `exploreScreen` | `String? = null` | 发现地址与筛选规则 |
| `eventListener` / `customButton` | `Boolean = false` | 事件监听回调 / 自定义按钮开关 |
| `homepageModules` | `String? = null` | 首页模块定义（JSON 字符串） |

### ⚠️ 数值字段类型：漫画大全旧源导入失败的根因

`weight: Int`、`lastUpdateTime: Long`、`respondTime: Long`、`customOrder: Int` 在 `BookSource.kt` 中都是 **Kotlin 数值类型**，不是 `List`、也不是字符串。旧版「漫画大全」书源常把这些字段写成数组或字符串，例如：

```json
{"weight": [0], "lastUpdateTime": ["1621916079630"], "customOrder": ["-118191"]}
```

Gson 在 `BEGIN_ARRAY` 处直接抛出 `JsonSyntaxException: java.lang.IllegalStateException: Expected an int but was BEGIN_ARRAY`，客户端提示「格式不正确」，整批导入失败。本仓库 `sources/legacy-manhuadaquan-fixed.json` 已修复为数值类型；`scripts/validate_json.py` 与 `scripts/CheckGsonCompat.java` 会检查此类问题。

> 补充说明：Gson 的 `Int`/`Long` 适配器能容忍纯数字字符串（如 `"weight": "5"`），因此部分字符串数值也能通过解析；但它不符合 `BookSource` 类型声明，本仓库已统一规范化为 JSON 数值，避免依赖容错行为。布尔字段（如 `enabled`）必须是 `true`/`false`，不能写成 `1`/`"true"`。

---

## 3. bookSourceType 常量

来自 `BookSourceType.kt`：

| 值 | 常量名 | 含义 |
|---:|---|---|
| `0` | `default` | 文本（小说） |
| `1` | `audio` | 音频（有声书） |
| `2` | `image` | **图片 / 漫画** |
| `3` | `file` | 文件下载（如只提供打包下载的站点） |
| `4` | `video` | 视频 |

本仓库全部书源均为 `bookSourceType: 2`，保证进入漫画阅读器流程；若误写成 `0`，会按小说流程解析，出现「正文只有图片链接」或目录/正文为空。

---

## 4. ruleSearch / ruleBookInfo / ruleToc / ruleContent 常用语法

规则对象既可以是 JSON 对象，也可以是承载 JSON 的字符串（见各 `*Rule.kt` 的 `jsonDeserializer`）；本仓库统一使用 JSON 对象。注意 `ruleExplore` 等字段在 `BookSource.kt` 中声明为可空对象，若写成 `[]`（部分旧书源导出工具会产生），Gson 会报 `Expected a JsonObject but was JsonArray`；本仓库已将此类空数组规范化为 `{}`。

### 4.1 CSS / Jsoup 选择器（最常用）

由 `AnalyzeByJSoup.kt` 解析，支持 Legado 扩展写法：

| 写法 | 含义 | 仓库真实示例 |
|---|---|---|
| `class.xxx` / `id.xxx` | 按 class / id 选取元素（多类名用空格） | `class.comics-card pure-u-1-2 pure-u-sm-1-2`（包子漫画 `ruleSearch.bookList`） |
| `.xxx` / `#xxx` | 等价 CSS class / id 选择器 | `#lst_searchResult .comic-link`（腾讯漫画） |
| `-id.xxx` / `-class.xxx` | 排除指定 id / class 的元素 | `-id.detail-list-select-1@li`（漫画人 `ruleToc.chapterList`） |
| `tag.a` / `tag.a.0` | 按标签名选取，`.0` 取第 0 个 | `tag.amp-img.0@src`（包子漫画 `ruleBookInfo.coverUrl`） |
| `@text` / `@href` / `@src` / `@html` | 取元素文本 / 链接 / 图片地址 / 内部 HTML | `class.name@text`、`tag.a@href`、`class.fm-chapter@html` |
| `@tag.a` | 对选中结果再取子标签 | `class.book-list@tag.li`（漫画人）、`class.fm-chapter-list-wrap@tag.a`（免耽漫画） |
| `##regex##replacement##` | 正则替换 | `class.fm-chapter@html##src="/loading.gif"\s+data-src="##src="`（图片懒加载还原） |
| `\|\|` | 多个规则依次回退或合并 | `class.book-list@tag.li\|\|UpdateComicItems.*`、`tag.dd.0@tag.a.0@text\|\|class.subtitle@tag.a@text` |

### 4.2 JS 规则与 `<js>` 块

`AppPattern.JS_PATTERN = Regex("<js>([\\w\\W]*?)</js>|@js:([\\w\\W]*)", IGNORE_CASE)`：

- `@js:` 前缀：后面的脚本以 `result`（上一步结果）、`baseUrl`、`java` 等内置变量执行并返回结果；
- `<js> ... </js>`：多行 JS 块，常与 CSS 选择器组合（先执行 JS 再继续用后续规则解析）；
- `@webjs:`：借助 WebView 执行页面 JS（用于强混淆/加密站点）；
- `ruleContent.content` 中的 `@js:` 常用于把图片 URL 列表拼成 `<img src="...">` HTML，供漫画阅读器按页渲染。

仓库真实示例：

```json
"ruleContent": {
  "content": "@js:\nlet n =java.getElements('class.comic-contain@amp-img')\nlet c=[];\nArray.from(n).forEach(x=>{\nc.push({link:x.attr('data-src')});\n});\nJSON.stringify(c)"
}
```

```json
"ruleToc": {
  "chapterList": "<js>java.t2s(result)</js>\nclass.pure-u-1-1 pure-u-sm-1-2 comics-chapters",
  "chapterName": "tag.span@text"
}
```

### 4.3 JSON 路径 / XPath / 正则

由 `AnalyzeRule.SourceRule` 按前缀分派（`AnalyzeRule.kt`）：

- `@Json:`、`$.`、`$[`：JSONPath 模式，适用于 JSON 接口书源；
  - 例（咪咕动漫）：`ruleSearch.bookList = "data.comicResult.opusDetailList||data.opusList"`、`ruleToc.chapterList = "$.data.itemList"`；
  - 例（番茄漫画）：`ruleSearch.bookList` 指向 `ret_data` 下的列表并用 `@js:` 转换。
- `@XPath:` 或以 `/` 开头：XPath 模式；
- `@CSS:`、`@@`：强制按 CSS / 默认模式解析（避免 `&&`、`||` 冲突）；
- `{{key}}`、`{{page}}`、`{{page-1}}`、`{{page+10}}`：URL 模板变量（搜索关键字、页码）；
- `searchUrl` 尾部可附 `,{ "method": "POST", "body": "...", "headers": {...} }` 选项块声明请求方法、请求体与请求头。

### 4.4 关于 `@content`

CalibreMD3 的 `AnalyzeRule.SourceRule` 并不存在 `@Content` 原始页面内容语义；规则中出现的小写 `@content` 仅是 XPath 的属性取值写法，例如 `@XPath://meta[@name="description"]/@content` 用于读取 `<meta>` 标签的 `content` 属性。本仓库漫画源主要使用 `@js:` 与 CSS 规则生成图片 HTML，不依赖该写法。

---

## 5. 严格 JSON 合法性与 Gson 宽容模式

- **必须输出严格合法 JSON**：UTF-8 编码、双引号键名、无尾逗号、无注释、无单引号、字符串内正确转义换行与引号。任意一处语法错误都会让 `parseBookSourceImport` 抛出 `BookSourceImportFormatException`，界面提示「格式不正确」。
- **LENIENT 的真实边界**：`BookSourceViewModel.kt` 将 `JsonReader.strictness` 设为 `Strictness.LENIENT`，可容忍少量非标准语法（如部分尾逗号、未加引号的键名、单引号字符串）；但它**不会**放宽字段类型约束——`weight` 写成数组/对象仍然报错，**也不保证**整份文件的所有非标准写法都能通过。因此不要依赖宽容模式，务必在推送前用标准库 `json.loads` + `CheckGsonCompat` 双重验证。
- **流式解析 implication**：顶层数组逐元素反序列化，数组后残留的无关内容会被忽略；但这同样不是标准 JSON，不应作为发布格式。
- 本仓库校验工具：
  - `python3 scripts/validate_json.py --input sources/<file>.json`（标准库，严格类型检查）
  - `java -cp scripts:<gson-2.11.0.jar> CheckGsonCompat sources/<file>.json`（Gson 2.11.0 LENIENT 兼容性检查）

---

## 6. 导入后校验、漫画浏览开关与 core/comic 差异

1. **导入后校验**：书源管理 → 选中书源 → 「校验书源」。可配置超时、线程数、是否写入书源注释、快速模式以及校验项（根域 / 搜索 / 发现 / 详情 / 分类 / 正文）。校验结果会按分组写回 `bookSourceComment`（`// Error: ...`），并把失效分组标记为「失效」或「校验超时」。本仓库 `probe_sources.py` 只做本地脚本层探测，最终以客户端校验为准。
2. **漫画浏览开关**：设置 → 漫画设置（`manga_config`）→ 「漫画浏览」（`manga.show_manga_ui` / `R.string.show_manga_ui`）。导入 `bookSourceType = 2` 的源后，若搜索结果仍按文本列表展示，请确认该开关已开启；同页还有默认阅读模式（左右/上下/条漫等）设置。
3. **core / comic 版本差异**：`app/build.gradle.kts` 中，`comic` 风味额外引入 `onnxruntime.android` 与 `mlkit:text-recognition`（中/日/韩/通用）实现端侧漫画文字 OCR 与本地翻译；`core` 风味通过 `UnavailableMangaLocalEngine` 装配，不含端侧 OCR 模型。**端侧 OCR 仅 comic 版可用**；书源本身在两版中均可导入和浏览。
4. **网络与站点差异**：本仓库探测结果来自沙箱网络，手机运营商/DNS/代理环境可能不同；部分站点需要登录、Cookie 或特定 Referer，可在书源编辑页调整 `header` 与 `loginUrl` 后重试。
