# 仓库漫画源与 670 原始文件处理结果对比

- 重合口径：`root_key + bookSourceType`；重合 36 条，仓库独有 31 条。
- 上一轮 670 处理：2026-12-27T17:18:55+08:00 → 2026-12-27T17:21:51+08:00（策略 timeout=8, max_retries=1, max_requests=700）
- 本轮漫画源补测：2026-12-27T17:35:09+08:00（策略 timeout=8, max_retries=1, max_requests=100，refresh=true）
- 两次处理时间、网络环境与请求配额不同，结论变化属真实观测，不代表规则必然改版。

## 仓库独有漫画源（31 条）逐条 verdict

| 名称 | identity_key | verdict | disposition | error_kind | HTTP | 耗时(ms) |
|---|---|---|---|---|---:|---:|
| 绅士漫画（下拉） | `https://www.wnacg.com|2` | valid | ENABLE | - | 200 | 1198 |
| 爱看漫画网🔞 | `http://www.ikanmh.xyz|2` | timeout | REVIEW | READ_TIMEOUT | - | 5051 |
| 🎨 极速漫画💰 | `http://www.1kkk.com|2` | valid | ENABLE | - | 200 | 6634 |
| 丽图漫画 | `https://litu100.xyz/|2` | valid | ENABLE | - | 200 | 1500 |
| 爱奇艺漫画$ | `https://www.iqiyi.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 768 |
| 免耽漫画 | `https://www.fuman.me|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 200 | 594 |
| 韩国漫画 | `https://www.manhuav.com|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| 快看漫画 | `https://www.kuaikanmanhua.com|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| 漫画库 | `https://www.manhuaku.com.cn|2` | valid | ENABLE | - | 200 | 2948 |
| 🍅番茄漫画(APP) | `https://fanqienovel.com##漫画版|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 200 | 1334 |
| 🎨包子漫画 | `https://cn.bzmanga.com|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| G站漫画 | `https://m.g-mh.org/|2` | valid | ENABLE | - | 200 | 538 |
| 🌟卡拉漫画 | `https://www.kalamanhua.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 1146 |
| 爱看漫画 | `https://www.0592cr.com/|2` | valid | ENABLE | - | 200 | 1798 |
| 开心漫画（优+） | `https://www.kaixinman.com|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| 曼哈漫画（优+） | `https://www.mangabz.com|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 200 | 1742 |
| 👑 话本小说 | `https://so.ihuaben.com|2` | valid | ENABLE | - | 200 | 2000 |
| 蛙漫漫画 | `https://www.manwamh.com/|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| 图宅网-夜明空 | `https://www.tuzac.com/|2` | valid | ENABLE | - | 200 | 1998 |
| 污污漫画 | `https://www.comics.com/|2` | valid | ENABLE | - | 200 | 778 |
| 漫画100 | `https://m.manhua100.com/|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | - | 0 |
| Cosplaytele-幕惜 | `https://cosplaytele.com|2` | valid | ENABLE | - | 200 | 1820 |
| 爱奇艺 | `https://m.iqiyi.com/|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 366 |
| 腾讯漫画 | `https://ac.qq.com|2` | valid | ENABLE | - | 200 | 1028 |
| ✈️ JComic | `https://jcomic.net|2` | valid | ENABLE | - | 200 | 1932 |
| 漫画小屋 | `https://m.dm5.com|2` | valid | ENABLE | - | 200 | 648 |
| 包子漫画 | `https://cn.webmota.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 446 |
| 漫画人吧（良） | `http://www.manhuaren.com|2` | valid | ENABLE | - | 200 | 676 |
| 爱奇艺漫画 | `https://www.iqiyi.com/manhua|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 324 |
| 绅士漫画 | `http://www.hentaicomic.ru/|2` | valid | ENABLE | - | 200 | 1670 |
| 漫画天堂tt | `http://www.manhuatt.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 200 | 850 |

## 重合漫画源（36 条）两次结论差异

结论变化 5 / 35 条。

| 名称 | 上轮 verdict | 本轮 verdict | 上轮三态 | 本轮三态 | 变化 |
|---|---|---|---|---|---|
| Nhentai漫( 日漫+ ) | auth_required | auth_required | REVIEW | REVIEW | 否 |
| 漫蛙 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 污污漫画 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 开心看漫画 | rule_mismatch | invalid | QUARANTINE | QUARANTINE | 是 |
| 🎨🔞鸟鸟韩漫2 | valid | needs_client_test | ENABLE | REVIEW | 是 |
| 🔞Bi话 | valid | valid | ENABLE | ENABLE | 否 |
| 三四娱乐 | auth_required | auth_required | REVIEW | REVIEW | 否 |
| 📷🔞美图网 | valid | valid | ENABLE | ENABLE | 否 |
| 🎨🔞漫小肆 | valid | valid | ENABLE | ENABLE | 否 |
| 🎨🔞老司机 | valid | valid | ENABLE | ENABLE | 否 |
| 禁漫大王2 | unknown | unknown | REVIEW | REVIEW | 否 |
| 肉肉漫画 | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| Cin漫 | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 连连看漫画 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 18色漫画 | valid | valid | ENABLE | ENABLE | 否 |
| 大人漫画 | valid | invalid | ENABLE | QUARANTINE | 是 |
| 🎨🔞瑟瑟屋漫画 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 漫蛙书苑 | valid | valid | ENABLE | ENABLE | 否 |
| 秘密韩漫-夜明空 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 禁漫辞晨 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
| 全免漫画（优） | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 友漫画 | valid | valid | ENABLE | ENABLE | 否 |
| 妙华台藏 | unreachable | unreachable | REVIEW | REVIEW | 否 |
| 知音漫客 | valid | valid | ENABLE | ENABLE | 否 |
| 快看漫画 | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 漫客栈子 | valid | valid | ENABLE | ENABLE | 否 |
| 漫画狗 | rule_mismatch | needs_client_test | QUARANTINE | REVIEW | 是 |
| 酸奶漫画 | valid | valid | ENABLE | ENABLE | 否 |
| 丁斐 | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 新人漫画 | unknown | unknown | REVIEW | REVIEW | 否 |
| 🎨大树漫画 | valid | valid | ENABLE | ENABLE | 否 |
| 看漫画M | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 名著阅读 | timeout | rule_mismatch | REVIEW | QUARANTINE | 是 |
| 学外漫画 | rule_mismatch | rule_mismatch | QUARANTINE | QUARANTINE | 否 |
| 久久漫画 | needs_client_test | needs_client_test | REVIEW | REVIEW | 否 |
