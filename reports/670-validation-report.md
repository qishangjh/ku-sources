# 书源分层校验报告

- 生成时间：2026-12-28T09:27:18.724Z
- 模式：probe　工具版本：1.0.0
- 总数：656　缓存命中：0
- 三态：{'QUARANTINE': 164, 'REVIEW': 269, 'ENABLE': 223}
- verdict：{'invalid': 22, 'unreachable': 44, 'auth_required': 39, 'needs_client_test': 152, 'valid': 223, 'rule_mismatch': 142, 'timeout': 29, 'unknown': 5}

> 铁律：超时 ≠ 失效；软失败（timeout / unreachable / auth_required / needs_client_test / unknown）绝不自动禁用 enabled。

## 逐条结论

| 名称 | identity_key | verdict | disposition | error_kind | 置信度 | 说明 |
|---|---|---|---|---|---:|---|
| 书库 | `calibre://library|8` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 废文网 | `https://xn--pxtr7m.com|0` | unreachable | REVIEW | EMPTY_RESPONSE | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| AO3 | `https://archiveofourown.org|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 番茄小说 | `https://fanqienovel.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 长佩文学1 | `https://m.gongzicp.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 创世中文 | `http://chuangshi.qq.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 17k小说 | `http://api.17k.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| QQ阅读 | `https://ubook.reader.qq.com/?g_f=4000001|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁1 | `http://8biquge.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 看书书屋 | `https://www.kanshuw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 绿柠小说 | `绿柠app|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁4 | `http://m.abcbiquge.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁5 | `http://m.b5200.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁7 | `http://m.biqu520.net|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 女生文学 | `https://www.dmx5.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 三八小说2 | `https://www.38xs.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 中华典藏1 | `https://www.diancang.xyz|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁17 | `http://m.xbiqukun.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 百度网盘 | `https://pan.baidu.com|3` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 黑岩 | `https://www.heiyan.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁22 | `http://wap.biqige.info|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 学外漫画 | `https://www.xwmanhua.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁153 | `https://www.bqgns.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 磨铁中文 | `http://app2.motie.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 情人游戏 | `https://m.qingrenyouxi.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁30 | `http://www.biquge.site|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 笔趣阁32 | `http://www.biqugem.cc|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 过期杂志 | `https://www.52dzxy.com/|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 和图书 | `https://hetushu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁35 | `http://www.biqukun.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁36 | `http://www.biqule.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁37 | `http://www.biqun.cc|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 书耽书屋 | `https://app.shubl.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 米读小说 | `https://api.midukanshu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 全本小说quanben | `https://www.quanben.io|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| Lofter | `https://newsmiss.lofter.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 网易 | `http://music.163.com|1` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁56 | `http://www.xbiquta.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱下小说（优） | `https://apiv2hans.aixdzs.com##@尐哖|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁58 | `http://www.xbqgxs.vip/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁60 | `http://www.xinbqg.la/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁62 | `http://www.xwbiquge.cc|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 松鹤庭沐🕸 | `https://so.html5.qq.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 猫耳FM广播剧 | `https://www.hhlqilongzhu.cn##猫耳fm广播剧|1` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁65 | `http://www.zfangchan.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁67 | `https://apibi.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁68 | `https://biquge42.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁70 | `https://m.biquge.one|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁74 | `https://m.biquge700.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁75 | `https://m.biqukun.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁78 | `https://m.bqg225.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁80 | `https://m.bqg6.xyz|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁81 | `https://m.bqg9.xyz|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 肉肉屋书2 | `https://www.rourouwu.in|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 武芊漫画 | `https://comic.mkzcdn.com|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 燕山 | `http://www.yanshan33.com/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 名著阅读 | `https://api.520diandu.com/|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁89 | `https://m.piaotianbiquge.com/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 笔趣阁90 | `https://m.piaotianwxz.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 百度小说 #一程 | `https://dushu.baidu.com#♤yc|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁92 | `https://m.qbiqus.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 追书神器 | `http://www.zhuishushenqi.com/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 找小说api | `https://www.hhlqilongzhu.cn|3` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁104 | `https://wap.bequw.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 笔趣阁108 | `https://wap.t965.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁109 | `https://wap.xbiqugu.info|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 悦读小说 | `https://hareading.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁112 | `https://www.1bqg.net/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁113 | `https://www.8tsw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁115 | `https://www.biqg8.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁116 | `https://www.biqooge.com/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 腾讯漫画 | `https://m.ac.qq.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁121 | `https://www.biquge.casa|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁124 | `https://www.biquge.xin|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 黑岩小说 | `https://w2.heiyan.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 开心文学网 | `https://www.kxwx.org#🎃|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 起点中文·发现（无搜索） | `https://m.qidian.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁129 | `https://www.biquge5200.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 自制书源【永久有效】 | `https://poto.rouwenapp.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁131 | `https://www.biquge7.top|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁132 | `https://www.biquge7.xyz/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 豆花文学2 | `https://www.douhuawenxue.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁134 | `https://www.biquge99.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁135 | `https://www.biqugej.net/|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁140 | `https://www.biquluo.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱看小说 | `http://m.2kk.la#🎃|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁142 | `https://www.biqusan.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁146 | `https://www.biqvge99.cc/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 飞卢小说1 | `http://tongren.faloo.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁148 | `https://www.blquge99.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁150 | `https://www.bqg2.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 纵横中文网api[搜书专用] | `https://www.zongheng.com/##zhbyjm7783|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁154 | `https://www.bqquge.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁155 | `https://www.bqquge.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁161 | `https://www.hqrgjtcw.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 猫九小说maojiuxs | `http://www.maojiuxs.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 笔趣阁168 | `https://www.piaotian.org/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱搬文屋 | `https://www.banwenwu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 行轻小说 | `http://s.sfacg.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁175 | `https://www.tpyyc.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁177 | `https://www.x520xs.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁179 | `https://www.xbiquge2345.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 玩文学小2 | `https://www.wanwx.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| txt | `http://txt520.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁182 | `https://www.xbqg66.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁183 | `https://www.xbqg777.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁187 | `https://www.xxbiqu.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁192 | `https://www.yuanzunxs.cc/|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 笔趣阁194 | `https://www.zzxx.org/|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 上古卷轴5 | `https://wiki.biligame.com/skyrim|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 修真堂书 | `http://www.xiuzhent.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 武侠小说2 | `https://www.wuxiayue.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 玄幻文学1 | `https://m.xhwx3.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 玄幻文学2 | `https://m.xhwx8.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 玄幻阁子 | `http://wap.xuanyge.info|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 五二书库 | `https://www.52shuku123.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 百度小说·贰 | `https://dushu.baidu.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 三三言情 | `https://m.x33yq.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 盗墓笔记1 | `http://www.daomubiji.com|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 免费言情 | `https://wap.k798.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱发电 | `https://afdian.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 呗言情网 | `https://www.123yqaa.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 云起书院 | `https://yunqi.qq.com|0` | unreachable | REVIEW | HTTP_410 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 晋江书斋 | `http://app.jjwxc.org|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 稻草人书2 | `https://www.dcrbk.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 花语女生 | `http://huayu.zongheng.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 南极小说 | `🐧|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 言情小说1 | `http://m.xianqihaotianmi.org/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 百度图片 | `https://image.baidu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 言情小说2 | `http://m.yqxxs.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 言情小说3 | `http://www.szhhlt.com/|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 言情小说4 | `http://www.xianqihaotianmi.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 言情小说6 | `https://www.xs.cn|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 飞卢小说3 | `https://wap.faloo.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 万层中文 | `http://www.oneceng.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 言情小说8 | `https://www.xs99.org|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 言情小说吧 | `https://m.xs8.cn|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 疯读小说🎃 | `https://fiction.fengduxiaoshuo.com#🎃|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 言情网书 | `http://www.yqw.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 言情网吧 | `http://www.123yqw.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 天地中文网 | `http://m.tiandizw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 飞言情书 | `https://www.feiyanqing.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 一七小说 | `https://www.1qxs.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 一五中文 | `http://www.15zw.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 一曲书屋 | `https://m.yiqushuku.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 一流书院 | `http://www.1616ys.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 一流小说 | `https://www.yi16.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 书耽网站 | `http://m.shubl.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 一页书小 | `https://www.yiyeshu.cc/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 菠萝包 | `https://book.sfacg.com##发现|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 丁丁小说5 | `http://www.idingdiange.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 七步阁阅 | `https://www.qibuge.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 七百小说 | `https://m.x700txt.com/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 七色小说1 | `http://m.qisexs.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 九五小说🎃 | `http://www.jwdushu.com#🎃|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 万相书城 | `https://www.wxsck.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 万象书城1 | `https://www.wwxsc.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 三一读书 | `http://www.31xr.org|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 阅友小说1 | `http://m.suixkan.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 三六小说 | `http://www.36xs.net/|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书耽 🔥 #一程1101 | `http://m.shubl.com#yc1101|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 三叠书阁1 | `https://www.noveltri.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 三叠书阁2 | `https://www.noveltri.com/zh-cn/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 世界名著 | `http://t.icesmall.cn/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 梦远书城🎃 | `https://www.mengyuanshuchengcn.com#🎃|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 中文看书1 | `http://wap.zwkan.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 中文看书2 | `http://wap.zwkan.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 久久小说1 | `http://www.ijjxs.org/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 乐乐小说1 | `http://m.leletxt.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 爱得间组 | `http://m.idejian.net/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 移动阅读 | `http://m.ndlib.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 乐文小说2 | `http://www.lwshuku.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 塔读网站 | `https://www.tadu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 书海阁🎃 | `https://m.shuhaige.net#🎃|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 瓜机书屋 | `https://m.zjsw.org/##@曦灵|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 西瓜免费 | `🥝西瓜免费小说app🍒|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 九一中文 | `https://www.91zww.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 九九藏书1 | `https://www.99csw.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 九九藏书2 | `https://www.sangshixs.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 九霄中文 | `https://jiuxiaozw.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 书书小说 | `http://www.shushun.cc|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 书仙窝书 | `http://m.shuxianwo.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 书出荒慌1 | `http://m.shuhuanghuang.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 哎爱巴士 | `https://www.ibus233.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书吧书苑 | `https://66shuba.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| QB男生<qq♛ | `dragonquestqball|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 书坊文学 | `http://www.sfwx.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书城书轩 | `http://www.shucw.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| QB女生<kd♛ | `dragonquestqbkd1|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 书客吧书 | `https://www.shuke8.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书小说书 | `https://m.301book.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书屋阅读 | `http://sangtacviet.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 潇湘书院 | `https://www.xxsy.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 吾爱破解 | `https://www.52pojie.cn|0` | unreachable | REVIEW | DNS_FAILURE | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书斋书苑2 | `https://www.royalroad.com/home|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 书本书阅 | `https://www.shubenshu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 色腐小说 | `http://m.sfacg.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 书海阁阅 | `https://book.washai.net/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 中华诗词 | `https://m.zhonghuashici.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 网易云 | `http://m.yuedu.163.com#♤yc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书苑书屋4 | `https://syosetu.org/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| po18城 | `https://www.po18.city|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书荒网吧 | `https://shuhuangw.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书荒部落 | `https://noveless.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁91 | `https://m.ptwxz.org/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书趣阁书2 | `https://www.ishuquge.la|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书轩书斋1 | `http://www.acgzc.com|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 全本小说网⑤ | `https://www.quanben5.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 书迷楼书 | `https://www.shumilou.co/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 书院书城 | `https://m.19shuyuan.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 淘悦文化 | `http://qmbook.taoyuewenhua.net/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爱因贝小 | `http://www.aiyinbei.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 阅友小说 | `https://goway.reader.yueyouxs.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 云读小说 | `https://m.yundu9.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 悸花文学 | `http://api.lestory.cn|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 五二书库1 | `https://po.net|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 五五读书1 | `http://www.changduge.com|0` | unknown | REVIEW | INVALID_URL | 0.07 | 尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。未禁用，建议待复核。 |
| 爱优漫📱 #Haxc1107 | `https://m.iyouman.com#haxc1107|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 五八书阁 | `http://m.5859ycdh.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 五六中文1 | `https://www.56yz.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 事貓小说 | `https://api-bc.wtzw.com#md|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 五本书书 | `https://m.wubenshu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 看漫画M | `https://m.kanman.com#♤haxc|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 企鹅小说 | `http://www.qiexs.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 传奇中文 | `http://www.cqzww.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 伪版主小 | `http://m.ltxswu.me/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 何以笙箫1 | `http://m.yetianlian.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 何以笙箫2 | `http://www.yetianlian.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 五六中文2 | `https://www.56zw.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 偶遇小说 | `https://m.oue8.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 元尊阁小 | `http://www.yuanzunge.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 企鹅阅读 | `https://bookshelf.html5.qq.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 免费小说1 | `https://api.wnreader.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 免费小说2 | `https://cn.zhys.tw|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 松庭鹤沐🇨🇳 | `dquestqball|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 免费小说4 | `https://www.quanwenyuedu.io|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 壹二小说 | `https://www.20xs.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 次元姬网 | `https://www.ciyuanji.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 兔九三网1 | `https://www.tu93.biz|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书旗小说🎃#2 | `https://t.shuqi.com#🎃|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 书耽小说 | `https://www.shubl.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 企鹅读书 | `https://h5.reader.qq.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 霸王游戏 | `https://www.yikm.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 全本小说5 | `http://www.sh5300.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 盒子游戏 | `https://h.4399.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 全本小说16 | `https://www.qbxs.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 新浪小说 | `http://book.sina.cn|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 八一中文2 | `http://www.81zw.tv/|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 八一中文3 | `http://www.x81zws.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 刺猬猫 | `http://www.ciweimao.com#🎃|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 古龙武侠 | `http://m.gulongbbs.com/wuxia|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 飞卢小说 | `https://wap.faloo.com#111|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 八块小说 | `http://www.8kbook.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 八月小说 | `http://www.oread8.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 八毛小说 | `http://m.bamxs.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 刚够小说 | `https://m.ganggou.net/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 创国漫吧 | `http://www.guoman.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 刺猬猫猫 | `https://www.ciweimao.com|0` | unknown | REVIEW | INVALID_URL | 0.07 | 尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。未禁用，建议待复核。 |
| 豆花文学1 | `https://m.douhuawenxue.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 晋江纯爱 | `晋江纯爱/无cp标签|0` | invalid | QUARANTINE | INVALID_URL | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 得间小说 | `https://m.idejian.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 博览群书 | `https://readnovelfull.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 五六中文网 | `https://www.56zw.com/#♤pb|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 去读书阅2 | `http://www.quduwx.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 自制书源[禁][永久有效] | `https://api.rouwenapp.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| UC小说 #一程1101 | `http://xiaoshuo.uc.cn#yc1101|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 可乐小说4 | `https://www.rrssk.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 可阅文学 | `https://m.kepub.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 台湾小说2 | `https://twshux.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 轻小说小 | `https://minipapi.sfacg.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 同人小说2 | `https://209.74.105.61|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 同人小说4 | `https://www.trxs.cc/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 磨铁小说 | `http://www.motiexs.com#🎃|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 海棠书房🎃 | `https://www.haitangshufang.com#🎃|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 品书斋书 | `https://www.pinshuzhai.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 海词木稽 | `http://dict.cn|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 酷我音乐 | `https://www.kuwo.cn|1` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 快看漫画 | `http://m.kuaikanmanhua.com|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 啃书小说1 | `http://www.kenshuzw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 啃书小说2 | `http://www.kenshuzw.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 圣武书屋 | `https://www.sswsk.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 神魔书库 | `https://book.eayue.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 蜻蜓FM | `https://m.qingting.fm|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 基友书屋 | `https://www.gaysay.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 三四娱乐[无发现] | `https://www.san421.com/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 企鹅浏览 | `https://novel.html5.qq.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 夜伴书屋1 | `https://www.ybswa.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 夜伴书屋3 | `https://www.yybsw.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 夜天连看1 | `http://www.yetianlian.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 大唐小说 | `https://www.dtxsw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 红薯网站 | `https://g.hongshu.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 速更中文[api] | `https://api.foreader.com.cn/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 大米小说3 | `https://www.dmxs2.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 小说阅读网 | `https://www.xsyueduw.com/|3` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| SF轻小说 | `https://m.sfacg.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 极速漫画 | `https://m.1kkk.com|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 天天书吧2 | `https://m.ttshu8.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 天意文学 | `https://m.tywx.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 天涯书库 | `https://tianyashuku.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 头文字书 | `https://m.touwz.org/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 掌阅小说 | `http://m.zhangyue.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 奇塔小说 | `http://www.feishuwx.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 西瓜小说 | `https://xgmf.zuanqianyi.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 安分短文 | `https://www.asianfanfics.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 完本小说3 | `https://www.wanbenshuwu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 对小说夜 | `http://www.duixs.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 七猫小说 | `https://api-bc.wtzw.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 久久漫画 | `https://www.jjmhw.cc|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 看的书网 | `https://www.rourouwu18.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 书旗小说 | `https://read.xiaoshuo1-sm.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 小说书城7 | `http://www.xyetianlian.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 晋江百合 | `https://m.jjwxc.net/channel|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 双语小说 | `http://www.shubang.net/book/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 小说屋书2 | `https://www.xiaoshuo5.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 海棠书屋 | `https://www.haitangshuwu.info/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 小说狂人 | `https://czbooks.net/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 豆瓣读书 | `https://www.douban.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 笔趣阁54 | `http://www.qbiqus.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 哪读吧 | `https://www.nadu8.com|3` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 漫客栈子 | `https://www.mkzhan.com#♤haxc|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 脸红心跳 | `https://www.po18.in|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| WebToon | `https://m.webtoons.com|3` | unreachable | REVIEW | HTTP_400 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 书屋阅读3 | `https://www.webtoons.com|3` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 小小阅读/书香之家 | `https://s.mysignal.cn|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 就爱读小2 | `https://m.95dxs.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 就爱读小3 | `https://m.95kxs.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 知音漫客 | `https://m.zymk.cn|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 年代小说2 | `http://www.8xiaoshuo.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 丁斐 | `http://comic.321mh.com|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 年梦阅读 | `https://api.shaoniandream.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 废文网书1 | `https://www.feiwenshu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 八零阅读 | `http://www.txt80.cc|3` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 开心文学1 | `https://www.kxdu.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 开源书源 | `http://www.uww.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 美图网 | `https://meitulu.me/|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 得奇小说1 | `https://www.deqitxt.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| WebtoonXYZ | `https://www.webtoon.xyz/|3` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 得奇小说2 | `https://www.deqixs.cc/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 得奇小说3 | `https://www.deqixs.co/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 漫画狗 | `https://dogemanga.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 得奇小说6 | `https://www.deqixss.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| U酷资源 | `https://ukuzy.com/|3` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 御书屋网 | `https://m.wmp8.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 御宅屋书5 | `https://m.yuzhai.info|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 当书网 | `https://www.downbook.cc/|3` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 海棠书屋🎃#1 | `https://m.haitang4.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 超星网站 | `http://yz4.chaoxing.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 天堂深圳 | `http://tiantangxiangzuoshenzhenwangyou.qwyd.net|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁147 | `https://www.bixiange.top|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 总裁书库1 | `https://mobile.zongcai.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 总裁书库2 | `https://mobile.zongcai666.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 总裁阅读 | `https://www.yuedupark.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱推书君2 | `https://pre-api.tuishujun.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 贼吧网 | `https://www.zei8.vip|3` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 轻音潇社 | `http://fuciyuanbang.ciyuans.com|1` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 我是盐神 | `https://onehu.xyz|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 新人漫画 | `https://xapi.xinmanhua.net|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 全免漫画 | `https://api-cdn.kaimanhua.com|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 妙华台藏 | `https://m.manhuatai.com|2` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 恋听网吧 | `https://ting55.com/|1` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 找书神器 | `https://mianfei22.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 抖音小说1 | `https://m.douxsw.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 挥笔书屋 | `http://m.hbpas.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 推书书库 | `https://www.52tuishu.com|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 趣悦小说 | `https://vreader.vivo.com.cn|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 搜小说书 | `https://www.sou78.com/|0` | unknown | REVIEW | INVALID_URL | 0.07 | 尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。未禁用，建议待复核。 |
| 搜小说网 | `https://wap.sou78.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 一个阅读 | `http://m.wufazhuce.com#🎃|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 摸鱼小说 | `https://sj.downbook.cc|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 故事族书 | `https://www.gushizu.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 阿巴小说 | `http://xiaoshuo.uc.cn|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 灯读文学 | `https://s30007.zhongyue001.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 落霞小说 | `https://luoxiadushu.com/|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 文学书轩2 | `https://shu9999.com|0` | unknown | REVIEW | INVALID_URL | 0.07 | 尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。未禁用，建议待复核。 |
| 新书包网 | `https://m.jywad.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 新御书屋4 | `https://m.yy228.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 齐鲁文学 | `https://www.qiluwx.com#🎃|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 万象书城3 | `https://www.wxscs.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 无奈书库1 | `https://www.52shuku123.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 涩涩小说 | `https://sesebooks.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 无错小说2 | `https://m.wucuoxs.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 星星小说2 | `https://m.xiifan.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 木里书屋 | `https://mulides-pyfq.ms.show/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 新御书屋6 | `https://m.yushuwu.club|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 格格党站 | `https://www.huilingtian.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 格格党网 | `https://www.ggd66.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 海棠书屋2 | `https://www.haitangshuwu.vip|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 梦阮读书1 | `https://www.kunnu8.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 梦阮读书2 | `https://www.mengruan.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 华语中文 | `https://www.cnnovel.xyz|1` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 森林文学 | `http://23.224.242.55|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 肉色屋🎃 | `https://m.rousewu.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 去读书啊 | `http://www.qudushu.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 免费小说网 | `http://www.freexiaoshuo.com|3` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 沱书文存 | `https://tuoverse.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 河豚小说 | `http://www.hetunxs.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 笔迷读吧 | `https://www.bimidu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 恋听网🎼 | `https://m.ting55.com/|1` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 海马书屋 | `https://www.seahobook.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 瀚海书阁 | `https://www.ingml.cc|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 灰机小说 | `https://lgqm.huijiwiki.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 点众阅读 | `https://asgportal.kkyd.cn|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 燃文小说1 | `https://m.ranwen.tw|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 爪机书屋 | `https://zjsw.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 晋江文学 | `https://m.jjwxc.net/free|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爪机小说 | `https://m.zjsw.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱下书书1 | `http://m.aixiawx.com|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 爱下书小2 | `http://www.aixiashu.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 晋江 | `https://wap.jjwxc.net/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱下书小3 | `https://www.aixiawx.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 爱下书小4 | `https://www.aixiaxsw.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱下书网2 | `http://www.aixiashu.la/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 火星小说 | `https://mobile.hotread.com/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 书海网络 | `https://m.shuhaige.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱巴士书1 | `https://www.ibus2333.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爱巴士阅 | `https://www.ibusrm.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爱看书吧3 | `https://m.ikshu8.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爱看吧书 | `https://ik8.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱看小说2 | `https://m.aikanxs.cc/|0` | invalid | QUARANTINE | TEMPLATE_UNRESOLVABLE | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 新御书屋 | `https://www.yushuwx.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 多看阅读 | `https://www.dkmi.com/#wenmoux|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 山林小说 | `http://m.30xs.net|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 独行小说 | `http://www.dxtxt.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 一纸倾城 | `https://www.yizhiqc.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 玩文学小1 | `http://www.baowx.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 甜梦文库1 | `https://www.tmwk.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 生活琐碎 | `https://www.ibusread.com/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 桃色小说 | `https://www.powenwu2.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 男友书屋 | `https://www.nanyou15.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 白鹿书院 | `https://s.bailushuyuan.org|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 皇帝之家1 | `https://m.huangdizhijia.com/|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 看情言小 | `https://www.gaoyuantong.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 神书网阅 | `http://wap.shenshuzw.info|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 福书网分1 | `http://m.fushutxt.cc|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 福书网分2 | `https://m.fushuw.org|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 稻草人书3 | `https://www.iidcr.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 穿越小说2 | `http://m.kk169.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 中文万维 | `http://cread.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔仙阁阅 | `https://bxg123.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔尖中文1 | `http://www.badaoge.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔文斋书 | `https://m.biwenzhai.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 第一版主7 | `https://m.diyibanzhu2.online|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 第一版主8 | `https://m.diyibanzhu6.shop|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 第一版主10 | `https://www.111bz.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 第二书包 | `https://www.shubaoju.cc/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 米读小说2 | `https://api.midureader.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 精品小说1 | `https://jpxs123.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 精品小说2 | `https://jpxs123.top|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 精品小说3 | `https://m.jpxs123.top|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 精武小说2 | `https://www.jwxs.org|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 红薯阅读 | `https://androidv2.hongshu.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 老站书库 | `https://www.verint.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 老站小说1 | `https://www.8kana.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 御书屋 | `https://www.eyushuwu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 老站小说2 | `https://www.kana.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 聚合书库 | `https://book4.cc|0` | unknown | REVIEW | INVALID_URL | 0.07 | 尚未做在线探测（或命中缓存 / 限频保护），不能据此判断可用性。未禁用，建议待复核。 |
| 肉书屋书 | `https://www.roushuwu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 云中书库（导入） | `http://www.yunxs.info/##@遇知|3` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 笔趣阁③ | `http://www.boquku.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 英文小说1 | `http://novel.tingroom.com/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 茶马小说 | `https://www.chamabooks.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 落霞小说3 | `https://www.luoxia123.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 快看漫画json | `https://api.kkmh.com|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 要撸小说 | `https://www.yaoluku.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 书海阁子2 | `https://www.shuhaige.net/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 读下小说 | `http://m.duswx.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 不爱小说 | `https://m.20xs.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 豆瓣读书▪︎书评 | `https://www.douban.com#guaner|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 云图有声 | `https://library.yuntuys.com/|1` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 贝壳读书1 | `https://www.beikeyuedu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 贝壳读书2 | `https://www.shuwu2025.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 就爱读小说网 | `https://m.92dxs.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 板栗文学 | `https://www.c1rp.com#🎃|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 轻之国度 | `https://api.lightnovel.fun|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 轻小说书2 | `https://lnovel.tw/|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 优品学习 | `https://www.ypppt.com|3` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 读书网吧 | `https://m.dushu.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 轻小说百 | `https://lnovel.org|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 逐浪小说 | `https://www.zhulang.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 速读谷书1 | `https://www.sudugu.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 酷书阁小 | `https://www.kushuge.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 新笔趣阁xsbiquge（必应搜索） | `http://m.xsbiquge.la|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 酷狗小说 | `https://gateway.kugou.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 金银小说 | `https://www.fdxrz.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 镇魂小说 | `https://www.zhenhunxiaoshuo.com/chaxun.html|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 长佩文学2 | `https://webapi.gongzicp.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 长佩文学3 | `https://www.gongzicp.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 闪爵小说2 | `https://www.pokemon-card.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 搜搜小说 | `http://www.soeo.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 阅读书屋1 | `https://www.vikbook.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 阅读电子 | `https://book.vik.im/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 陌上阁书1 | `https://m.xszww2.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| PO18③ | `https://m.3322t.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 女钱小说 | `https://www.exs99.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 零点看书1 | `http://23.225.143.232|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 二次元 | `https://www.cyxsw.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 露露书书 | `https://m.lulushu123.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 露露书小 | `https://m.lulushu18.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 露露书屋 | `http://m.lulushuwu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 霹雳书屋3 | `https://www.pilishuwu.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 青藤文学 | `https://www.deanmachine.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点中文1 | `http://www.bbqsk.info|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点中文2 | `http://www.ddsk.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点中文3 | `http://www.ddsk.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点小说3 | `http://www.23uswx.la|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点小说8 | `http://www.x23us.us|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 顶点小说10 | `https://m.terry-haass.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 顶点小说17 | `https://www.dingdian888.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 领域书库 | `http://www.lysxh.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 风扇枕说 | `https://kakuyomu.jp|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 飞速中文1 | `http://wap.feisuwx.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 饿狼小说2 | `http://m.elkoparts.info|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 鲤鱼乡书2 | `https://www.liyuxiangku.org/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 鲸云轻小 | `https://jyapi.jyacg.com|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 百度知道 | `https://zhidao.baidu.com/msearch/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 黄区书斋 | `https://zwtoacvqie3.hq777.icu|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 久久小说网 | `https://m.ijjjxsw.com|3` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 中文书城 | `https://m.cread.com|0` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 龙腾小说1 | `https://www.10000api.net|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 龙腾小说2 | `https://www.longtengxiaoshuo.org/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 种田小说 | `https://zhongtianwen.cn|0` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 奈奈书城 | `https://www.nncos.com/|3` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 漫蛙书苑 | `https://www.manwaku.com/|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18全本🎃 | `https://www.sougou.work|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| PO18文学3 | `https://wap.po18bl.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18文学⑩ | `https://www.po18m.vip/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| bl书阁🎃 | `https://www.blshuge.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| po18gw | `https://www.po18gw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 成人笔趣阁 | `https://www.aakkcc.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 扣扣阅读 | `https://book.qq.com/#hu|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 月色书屋◎辞晨◎ | `https://www.yuesekanshu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 欲望社 | `https://m.yuwangshe.one/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 海棠搜书🔞蓝海搜书 | `https://www.booksoyes.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 海棠文学(优)-夜明空🐄 | `https://www.htwenxe.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 漫客栈辞 | `https://m.mkzhan.com/|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 爱腐文 | `https://yanyan.life/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 禁漫大王 | `https://jmdw7.org/|3` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 禁漫大王2 | `https://jmdw7.com/|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 禁漫辞晨 | `https://m.18mhx.com/|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 笔趣阁成人版 | `https://www.bbqqgg.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 第一版主132 | `http://www.3diyibanzhu.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 第一版主142 | `https://i.12bz.net/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 耽美小说 | `https://m.dmx5.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 耽美小说3 | `https://www.danmeis.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁8 | `http://m.biquge5200.cc|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 肉文NP#2 | `https://www.rouwennp.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 肉肉屋🎃#5 | `https://m.rourouwu3.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 腐书堂 | `https://www.fushutang.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 荔枝短剧🔞 | `https://liz04.com|4` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 辣肉文 | `https://www.yiyechunxiao.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 黄果短剧🔞 | `https://l205.arj2ftl0.cc|4` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| PO52 | `https://www.pokanshu.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18文学🎃#2 | `https://m.po18as.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18文学🎃#3 | `https://m.po18yq.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18文学🎃#4 | `https://m.po18sf.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO18文学🎃#5 | `https://m.po18gw.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 笔趣阁 | `https://m.bqgxsw.com/modules/article/|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 笔趣阁🎃#2 | `http://www.b5200.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 耽美小说🎃#3 | `https://m.danmei.info|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 无遮挡韩漫🔞 | `https://wzdhm.cc|3` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 18色漫画 | `https://18seman.com|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 友漫画 | `https://www.seyoumanhua.top|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 大人漫画 | `https://drmh3.com/|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 大树漫画 | `https://www.dashumanhua.com|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 开心看漫画 | `https://kxmanhua.com|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 污污漫画 | `https://www.wu55comic.store|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 漫小肆 | `https://www.jjmh.top/|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 漫蛙 | `https://manwapm.cc|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 瑟瑟屋漫画 | `https://xn--tck7azhb-vy0n87wcxg40t.shuanghecha.com:7987/|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 秘密韩漫-夜明空 | `https://mimihanman.com/|2` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 老司机 | `https://www.laosijix.com|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 知轩藏书 | `https://zxcs.zip/##@鱼|3` | invalid | QUARANTINE | REQUIRED_KEY | 0.3 | 书源格式、字段类型或必需规则不满足客户端契约，直接导入会报错。仅产出隔离建议，是否禁用由你确认。 |
| 肉肉漫画 | `https://18rouman.org/|2` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 海棠文学 | `https://m.haitangwx.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 连连看漫画 | `https://www.hmmfk.com|2` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 鸟鸟韩漫 | `https://nnhm91.com|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| xanimu成人动漫 | `https://xanimu.ws/zh-cn/|4` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 黄豆短剧 | `https://huangdoudj.com|4` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 新御宅 | `https://m.xyuzhaiwu10.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 夜书吧po18mx | `https://www.po18mx.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 肉肉屋⑤ | `https://m.rourouwu5.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 日居月诸 | `https://m.po18yu.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 版主123 | `http://m.dybz123.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 柳树爱丽丝 | `https://xn--vcsx64d.alicesw2.buzz/|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 三四娱乐 | `https://www.3004gg.com/|2` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 秀人集 | `https://www.quanjixiu.com|2` | unreachable | REVIEW | HTTP_5XX | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 二宝小说 | `https://www.20xs.org/#pb1101|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| Linpx | `https://furrynovel.ink|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| Linpx2 | `https://linpx.ink|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 十八书屋 | `https://www.shibashuwu.net/|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 18文学 | `https://wap.po18.in|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 52书库 | `https://www.52shuku.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 豆瓣阅读 | `https://read.douban.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 8小说网 | `https://www.texasreadyblog.net/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| BL小说2 | `https://m.xtfree1.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| Bi话 | `https://lbxjtjs.com/bh|2` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| Jk小说 | `https://rrs0c03ak.fssd5ib.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| Nhentai漫( 日漫+ ) | `https://ch.hentai-one.com/|2` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| PO1 | `https://www.pokanwen.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO2 | `https://www.po18.xyz|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 英文阅读网 | `http://enread.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| PO18文学2 | `https://wap.po18bit.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| PO文屋 | `https://m.powenwu16.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| PO文屋2 | `https://www.powenwu1.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 免费h小说 | `https://www.langrenxiaoshuo.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 八叉书库 | `https://bcshuku.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 兽人小说站 | `https://furrynovel.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 内裤奇缘小说 | `https://101016.xyz|0` | unreachable | REVIEW | HTTP_404 | 0.35 | 站点暂时连不上或持续报错，并不代表规则已经改版；3 天后可重测。未禁用，建议待复核。 |
| 吾爱耽美 | `https://www.520danmei.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 夜书库 | `https://m.yeshuku.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 夜读集 | `https://www.chunxiaoge.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 寂寞书库 | `https://m.jimoshuku.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 少数派库 | `https://sspwk.vip|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 御宅屋 | `https://m.yuzhai.life|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 搬山人小说网 | `https://www.banshanren.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 新龙小说 | `https://www.longshuwu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 月色书屋 | `https://www.yueguangge.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 月色书屋辞晨 | `https://www.yueseshufang.com/|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 海棠/蓝海搜书 | `https://www.bookseek2027.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 海棠看书 | `https://www.feixingwen.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 环安小说网 | `https://www.savilletailor.com|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 疯情书库 | `https://fqbook.cc|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 疯情书库² | `https://aabook.net|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 久久下载 | `http://m.9191net.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 紫云宫 | `https://www.ziyunbook.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 独步小说 | `https://www.dbxsd.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 肉电子书-δ | `http://www.rstxt.com|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 肉肉屋 | `https://www.rourouwu.co|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 龙腾小说城 | `https://m.longtengxiaoshuo.org|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| hanime1.life | `https://www.hanime1.life|4` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| UXX | `https://www.uxxtv.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 禁漫天堂 | `https://jmtt1.net|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 耽美小说[分页/下载] | `https://www.dmxs.org|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| PO18[分页] | `https://m.po18.xyz|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 话本小说 | `https://so.ihuaben.com/search?keyword=我是|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 肉书屋 | `https://m.roushuwu.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 蓝海搜书ᵃ | `https://www.lanlanbo.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 夜书文苑 | `https://www.yeshuyuan.com/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 天地中文 | `http://www.tiandizw.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 梧桐中文 | `https://www.wtzw.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 纵横中文 | `https://www.zongheng.com#🎃|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
| 休闲文学 | `https://www.xxwx8.com/|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| Cin漫 | `https://cin.onl/|2` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 手机看书2 | `https://www.sjks88.com|0` | rule_mismatch | QUARANTINE | CSS_TOKEN_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 若初文学 | `http://www.ruochu.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 歌书网站 | `http://m.gashuw.com/##@遇知|3` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 猫耳听书 | `https://www.missevan.com/|1` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 喜马拉雅 | `https://www.ximalaya.com|1` | rule_mismatch | QUARANTINE | JSON_PATH_MISS | 0.4 | 站点能打开，但声明式规则明确 0 命中，可能是站点改版。仅产出隔离建议，是否禁用由你确认。 |
| 顶点小说 | `http://www.23us.tw#🎃|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 画本阅读 | `https://so.ihuaben.com|0` | valid | ENABLE | - | 0.68 | 证据充分，规则在实测中命中。可以导入使用。 |
| 铅笔小说 | `https://www.23qb.com|0` | auth_required | REVIEW | HTTP_403 | 0.35 | 站点要求登录、Cookie 或签名鉴权；工具不会注入登录态或构造签名。未禁用，建议待复核。 |
| 就去看网 | `https://www.97k.cc|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 鲸云轻说 | `https://jyapi.jyacg.com#yc1101|0` | needs_client_test | REVIEW | RULE_UNSUPPORTED | 0.4 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 鲸云轻小说 | `https://jyapi.jyacg.com#yuan1107|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 乐读小说 | `http://api.book.bookld.com/|0` | needs_client_test | REVIEW | JS_RUNTIME_REQUIRED | 0.3 | 这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。 |
| 爱尚小说 | `https://www.23hh.la/|0` | timeout | REVIEW | READ_TIMEOUT | 0.35 | 超时不等于失效：重试后仍没等到回应，可能是网络慢、站点临时限流或响应过大。未禁用，建议待复核。 |
