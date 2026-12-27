# Legado/KUreader 书源整理审计报告

## 一、输入与产出

- 输入文件：`/root/uploads/1798353635673770049-bookSource.json`（只读，共 670 条）
- `cleaned-all.json`：628 条（全部通过校验、完成去重与脱敏）
- `cleaned-curated.json`：261 条（enabled=true 且非成人向、非「非书源工具」）
- `manga-type2.json`：40 条（bookSourceType=2，对齐仓库默认校验器 `--expected-type 2`）
- `adult-archive.json`：120 条（成人向归档）
- `quarantine-invalid.json`：15 条（校验失败原始书源隔离）
- `dedupe-map.json`：合并与隔离明细

数量核验：输入 = 清洗输出 + 去重合并删除 + 隔离；670 = 628 + 27 + 15

## 二、分类分布

最终主分类（按数量降序）：

| 主分类 | 数量 |
| --- | ---: |
| 综合小说 | 374 |
| 成人向 | 120 |
| 笔趣阁镜像 | 66 |
| 正版书城 | 26 |
| 漫画 | 17 |
| 文件/视频 | 11 |
| 有声音频 | 9 |
| 非书源工具 | 5 |

清洗后 `bookSourceType` 分布：0=560、1=8、2=40、3=15、4=5

原始分组标签分布（含状态污染标签）：综合书源(401)、校验超时(135)、成人向(121)、搜索失效(70)、待验证(70)、笔趣阁(66)、发现失效(44)、搜索目录失效(35)、正版书城(21)、发现目录失效(20)、漫画(16)、搜索正文失效(14)、女频言情(14)、游戏(12)、有声(10)、发现正文失效(6)、发现规则为空(6)、玄幻武侠(5)、已禁用(3)、📖 小说(2)、书库(1)、音乐(1)

## 三、失效状态标签剥离统计

- 共剥离状态标签 403 处，涉及 282 条保留书源；原状态转记至 `bookSourceComment` 的 `[原校验状态]`，原有非状态分类标签全部保留并与主分类合并（主分类在前）。
- 因含失效/超时/禁用类状态被置 `enabled=false` 的书源：247 条（仍保留在 `cleaned-all.json` 供人工复核）。

| 状态标签 | 剥离次数 |
| --- | ---: |
| 校验超时 | 135 |
| 搜索失效 | 70 |
| 待验证 | 70 |
| 发现失效 | 44 |
| 搜索目录失效 | 35 |
| 发现目录失效 | 20 |
| 搜索正文失效 | 14 |
| 发现正文失效 | 6 |
| 发现规则为空 | 6 |
| 已禁用 | 3 |

## 四、去重统计

- 根键去重（去 `#`/`?`、去尾斜杠、小写）：21 组重复，合并删除 26 条；按评分择优顺序（非失效状态 > enabled > 规则完整性 > lastUpdateTime > 评论长度 > URL 不含 `#` > weight）保留最优源，被合并源名称记入 `[去重合并]` 注释。
- 同注册域 + 规则指纹（searchUrl + ruleSearch + ruleToc + ruleContent 规范化 JSON SHA256）镜像合并：1 条。

### 根键合并摘要（前 20 条）

- `https://www.heiyan.com`：保留「黑岩阅读」 ← 合并 黑岩
- `http://music.163.com`：保留「网易」 ← 合并 音乐-网易
- `https://dushu.baidu.com`：保留「百度小说·贰」 ← 合并 百度小说 #一程
- `https://www.douhuawenxue.com`：保留「豆花文学2」 ← 合并 豆花文学🎃
- `https://www.zongheng.com`：保留「纵横中文」 ← 合并 纵横中文网api[搜书专用]
- `http://www.maojiuxs.com`：保留「猫九小说maojiuxs」 ← 合并 猫九小说
- `http://www.daomubiji.com`：保留「盗墓笔记1」 ← 合并 盗墓笔记🎃
- `https://wap.faloo.com`：保留「飞卢小说3」 ← 合并 飞卢小说
- `http://m.shubl.com`：保留「书耽 🔥 #一程1101」 ← 合并 书耽网站
- `https://m.shuhaige.net`：保留「书海阁子」 ← 合并 书海网络、书海阁吧、书海阁🎃
- `https://m.zjsw.org`：保留「瓜机书屋」 ← 合并 爪机小说
- `http://qmbook.taoyuewenhua.net`：保留「淘悦文化」 ← 合并 全免小说（优）
- `https://api-bc.wtzw.com`：保留「七猫小说」 ← 合并 事貓小说
- `https://m.kanman.com`：保留「看漫画M」 ← 合并 彩绘漫画（优）
- `https://www.56zw.com`：保留「五六中文2」 ← 合并 五六中文网
- `https://www.20xs.org`：保留「二宝小说」 ← 合并 壹二小说
- `https://m.idejian.com`：保留「得间小说」 ← 合并 得间小说⭐、得间渊呀
- `http://xiaoshuo.uc.cn`：保留「阿巴小说」 ← 合并 UC小说 #一程1101、狐狸小说
- `https://www.douban.com`：保留「豆瓣读书」 ← 合并 豆瓣读书▪︎书评
- `https://www.mkzhan.com`：保留「漫客栈子」 ← 合并 漫客栈

### 同域镜像合并摘要（前 20 条）

- `rouwenapp.com`：保留「自制书源【永久有效】」（https://poto.rouwenapp.com） ← 合并 自制永久有效】

## 五、脱敏与规范化统计

- 清理含个人凭据的 `header`：8 条；删除敏感头键 7 个（cookie×4、authorization×1、Cookie×1、token×1）
- 全字段字符串令牌扫描脱敏：1 处（jwt×1）
- 规范化：数值字段统一为 JSON int，布尔字段统一为 JSON bool，规则字段统一为 JSON 对象；空 `ruleExplore` 移除并置 `enabledExplore=false`；`bookSourceUrl` 去除 `#` 注解与尾斜杠。

## 六、隔离明细摘要

- #1 「书库」（calibre://library）：缺少 ruleSearch.bookList；缺少 ruleToc.chapterList；缺少 ruleContent.content
- #11 「绿柠小说」（绿柠APP）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #63 「找小说api」（https://www.hhlqilongzhu.cn）：缺少 ruleToc.chapterList；缺少 ruleContent.content
- #127 「南极小说」（🐧）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #178 「西瓜免费」（🥝西瓜免费小说App🍒）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #190 「QB男生<qq♛」（DragonQuestQBall）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #194 「QB女生<kd♛」（DragonQuestQBkd1）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #240 「松庭鹤沐🇨🇳」（DQuestQBall）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #266 「晋江纯爱」（晋江纯爱/无cp标签）：bookSourceUrl 非法（须为 http(s) 或 calibre://library）
- #342 「八零阅读」（http://www.txt80.cc）：缺少 ruleToc.chapterList；缺少 ruleContent.content
- #355 「当书网」（https://www.downbook.cc/）：缺少 ruleToc.chapterList；缺少 ruleContent.content
- #366 「轻音潇社」（http://fuciyuanbang.ciyuans.com）：缺少 ruleContent.content
- #403 「华语中文」（https://www.cnnovel.xyz）：缺少 ruleContent.content
- #407 「免费小说网」（http://www.freexiaoshuo.com）：缺少 ruleToc.chapterList；缺少 ruleContent.content
- #586 「知轩藏书」（https://zxcs.zip/##@鱼）：缺少 ruleToc.chapterList；缺少 ruleContent.content

## 七、已知风险

1. 失效状态标签仅依据原始 `bookSourceGroup` 判定，转记至 `[原校验状态]` 后未对书源发起在线复验；被禁用源需人工确认或使用 Legado 校验后决定是否重新启用。
2. 规则 URL 中用于站点请求的 `_token=...` CSRF 参数属于书源运行所需公开参数，并非用户个人凭据，为避免破坏规则未做脱敏；`header` 中的 Authorization/token/Cookie 凭据已清理，部分依赖登录态的源可能需重新配置。
3. 同域镜像合并要求规则指纹完全一致，仅域名相同但规则有差异的源保留，可能存在少量同质源。
4. `bookSourceType` 未知的源按原值保留；漫画子集仅包含 `bookSourceType=2` 的书源。

## 八、全局一致性审查

检查项：输出根键唯一、无状态标签残留、必需规则键完整、数值/布尔/规则类型契约合规、失效状态源已禁用、`enabledExplore` 一致、无敏感令牌残留、子集与计数一致。

**IS_PASS: YES**
