# 漫画书源全量可用清单（含成人向）

排查时间：2026-12-27；按用户要求放宽题材过滤，仅以「站点可达 + 搜索规则命中 + 规则字段完整」为准。

## 数据来源与筛选

| 来源 | 图片型源数 | 说明 |
|---|---:|---|
| Yiove 实时书源库（2026 年更新） | 173 | 按「漫画」检索 995 条元数据，有效 740 条，批量拉取 bookSourceType=2 |
| `luanmuc/legado-book-sources`（12-26 更新） | 35 | 含此前被排除的成人向图片源 |
| `shidahuilang/shuyuan-bak`（09-25 更新） | 39 | 同上 |
| 合并去重后 | 232 | 逐一探测根域与搜索接口（84 个可达），再做全文规则校验 |

**最终结果：44 个可用源**（41 个规则命中 + 3 个 JS/JSON 规则待应用内实测），已修复 `weight` 等字段类型不兼容问题，经 KUreader 同款 Gson 宽容模式验证 44/44 解析通过。

## 可用清单（44 个）

| # | 书源 | 域名 | 来源 | 判定 | 规则 |
|---:|---|---|---|---|---|
| 1 | 免耽漫画 | `https://www.fuman.me` | yiove | 可用 | JS/JSON规则 |
| 2 | 韩国漫画 | `https://www.manhuav.com` | yiove | 可用 | JS/JSON规则 |
| 3 | 漫画库 | `https://www.manhuaku.com.cn` | yiove | 可用 | CSS规则 |
| 4 | 快看漫画 | `https://www.kuaikanmanhua.com` | yiove | 可用 | JS/JSON规则 |
| 5 | 🍅番茄漫画(APP) | `https://fanqienovel.com` | yiove | 可用 | JS/JSON规则 |
| 6 | 🎨包子漫画 | `https://cn.bzmanga.com` | yiove | 可用 | CSS规则 |
| 7 | G站漫画 | `https://m.g-mh.org` | yiove | 可用 | CSS规则 |
| 8 | 🌟卡拉漫画 | `https://www.kalamanhua.com` | yiove | 可用 | CSS规则 |
| 9 | 绅士漫画（下拉） | `https://www.wnacg.com` | yiove | 可用 | CSS规则 |
| 10 | 爱看漫画 | `https://www.0592cr.com` | yiove | 可用 | CSS规则 |
| 11 | 绅士漫画 | `http://www.hentaicomic.ru` | yiove | 可用 | CSS规则 |
| 12 | 全免漫画（优） | `https://api-cdn.kaimanhua.com` | yiove | 可用 | JS/JSON规则 |
| 13 | 腾讯漫画 | `https://ac.qq.com` | yiove | 可用 | CSS规则 |
| 14 | 蛙漫漫画 | `https://www.manwamh.com` | yiove | 可用 | CSS规则 |
| 15 | 友漫画 | `https://www.seyoumanhua.top` | yiove | 可用 | CSS规则 |
| 16 | 污污漫画 | `https://www.comics.com` | yiove | 可用 | CSS规则 |
| 17 | 漫画天堂tt | `http://www.manhuatt.com` | yiove | 可用 | CSS规则 |
| 18 | 🎨 腾讯漫画  #一程 | `https://m.ac.qq.com` | yiove | 可用 | CSS规则 |
| 19 | 包子漫画 | `https://cn.webmota.com` | yiove | 可用 | CSS规则 |
| 20 | 丽图漫画 | `https://litu100.xyz` | yiove | 可用 | CSS规则 |
| 21 | 🎨大树漫画 | `https://www.dashumanhua.com` | yiove | 可用 | CSS规则 |
| 22 | 酸奶漫画 | `https://m.1kkk.com` | yiove | 可用 | CSS规则 |
| 23 | 曼哈漫画（优+） | `https://www.mangabz.com` | yiove | 可用 | JS/JSON规则 |
| 24 | 漫画人吧（良） | `http://www.manhuaren.com` | yiove | 可用 | CSS规则 |
| 25 | 🎨 极速漫画💰 | `http://www.1kkk.com` | yiove | 可用 | CSS规则 |
| 26 | 漫画小屋 | `https://m.dm5.com` | yiove | 可用 | CSS规则 |
| 27 | 爱奇艺漫画 | `https://www.iqiyi.com/manhua` | yiove | 可用 | CSS规则 |
| 28 | 爱奇艺漫画$ | `https://www.iqiyi.com` | yiove | 可用 | CSS规则 |
| 29 | 漫蛙书苑 | `https://www.manwaku.com` | luanmuc | 可用 | JS/JSON规则 |
| 30 | 禁漫辞晨 | `https://m.18mhx.com` | luanmuc | 可用 | JS/JSON规则 |
| 31 | 🎨🔞漫小肆 | `https://www.jjmh.top` | luanmuc | 可用 | CSS规则 |
| 32 | 🎨🔞瑟瑟屋漫画 | `https://xn--tck7azhb-vy0n87wcxg40t.shuanghecha.com:7987` | luanmuc | 可用 | JS/JSON规则 |
| 33 | 🎨🔞老司机 | `https://www.laosijix.com` | luanmuc | 可用 | CSS规则 |
| 34 | 🎨🔞鸟鸟韩漫2 | `https://nnhm91.com` | luanmuc | 可用 | CSS规则 |
| 35 | 📷🔞美图网 | `https://meitulu.me` | luanmuc | 可用 | CSS规则 |
| 36 | 🔞Bi话 | `https://lbxjtjs.com/bh` | luanmuc | 可用 | CSS规则 |
| 37 | 图宅网-夜明空 | `https://www.tuzac.com` | shuyuan-bak | 可用 | CSS规则 |
| 38 | ✈️ JComic | `https://jcomic.net` | shuyuan-bak | 可用 | CSS规则 |
| 39 | 爱奇艺 | `https://m.iqiyi.com` | shuyuan-bak | 可用 | CSS规则 |
| 40 | Cosplaytele-幕惜 | `https://cosplaytele.com` | shuyuan-bak | 可用 | CSS规则 |
| 41 | 👑 话本小说 | `https://so.ihuaben.com` | shuyuan-bak | 可用 | CSS规则 |
| 42 | 爱看漫画网🔞 | `http://www.ikanmh.xyz` | yiove | JS/JSON 待实测 | JS/JSON规则 |
| 43 | 开心漫画（优+） | `https://www.kaixinman.com` | yiove | JS/JSON 待实测 | JS/JSON规则 |
| 44 | 漫画100 | `https://m.manhua100.com` | yiove | JS/JSON 待实测 | JS/JSON规则 |

## 导入步骤

1. 将 `sources/latest-all-usable.json` 传到手机。
2. KUreader →「我的」→「书源管理」→「导入书源」→「文件导入」，勾选出需要的源保存。
3. 在「搜索」里输入关键词验证；建议对个别不出结果的源点「校验书源」或单独编辑规则。
4. 确认「设置 → 漫画 → 漫画浏览」已开启；core 与 comic 同包名互斥，端侧 OCR 翻译仅在 comic 版可用。

## 说明

- 判定基于本沙箱网络与静态规则校验，JS/`@js:` 与图片抓取链路需在应用内实测；部分站点可能有反爬或地区限制。
- 44 个源中混有常规漫画、成人向漫画、写真/图站等不同题材，请按需勾选导入，并自行留意版权与合规风险。
- 若只想导入常规向，可继续使用上一轮交付的 `sources/latest-curated.json`（6 个）。
