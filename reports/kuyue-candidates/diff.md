# 酷阅口径可行版候选与字段级 diff

- 生成时间：2026-12-27T12:17:51.847Z
- 权威报告：670-validation-report.json
- 候选源输入：full-670-normalized.json, manga.json
- 诊断报告：未提供（仅按三态权威口径，见下方说明）
- **口径说明**：启停只看三态 `disposition == ENABLE`；酷阅五列矩阵与分组仅作诊断，不进入启停判决。
- **安全说明**：默认 dry-run，未改写 `sources/*.json`；写回需显式 `--confirm-write`，写回前自动备份。

| 目标文件 | 当前 | 候选 | 新增 | 移除 | 字段变更 |
|---|---:|---:|---:|---:|---:|
| `sources/all.json` | 394 | 154 | 86 | 326 | 68 |
| `sources/books.json` | 246 | 119 | 77 | 204 | 42 |
| `sources/manga.json` | 67 | 13 | 3 | 57 | 10 |

## 字段级变更明细

### `sources/all.json`
- `http://23.224.242.55|0`：bookSourceGroup、ruleContent
- `http://23.225.143.232|0`：bookSourceGroup、ruleContent
- `http://m.sfacg.com|0`：bookSourceGroup、ruleContent
- `http://m.tiandizw.com|0`：bookSourceGroup、header、ruleContent
- `http://tongren.faloo.com|0`：bookSourceGroup、header、ruleContent
- `http://www.8xiaoshuo.net|0`：bookSourceGroup、header、ruleContent
- `http://www.aixiashu.net|0`：bookSourceGroup、ruleContent
- `http://www.bbqsk.info|0`：bookSourceGroup、header、ruleContent
- `http://www.ddsk.la|0`：bookSourceGroup、enabledExplore、header、ruleContent
- `http://www.ddsk.org|0`：bookSourceGroup、enabledExplore、header、ruleContent
- `http://www.feishuwx.la|0`：bookSourceGroup、enabledExplore、ruleContent
- `http://www.guoman.cc|0`：bookSourceGroup、ruleContent
- `http://www.kenshuzw.la|0`：bookSourceGroup、ruleContent
- `http://www.lysxh.com|0`：bookSourceGroup、header、ruleContent
- `http://www.tiandizw.com|0`：bookSourceGroup、header、ruleContent
- `http://www.xyetianlian.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `http://xiaoshuo.uc.cn|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://18seman.com|2`：header、ruleContent
- `https://aabook.net|0`：ruleContent
- `https://fqbook.cc|0`：header、ruleContent
- `https://h.4399.com|0`：bookSourceGroup、header、ruleContent
- `https://huangdoudj.com|4`：enabledExplore、header、ruleContent
- `https://kakuyomu.jp|0`：bookSourceGroup、ruleContent
- `https://lbxjtjs.com/bh|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://m.92dxs.org|0`：bookSourceGroup、ruleContent
- `https://m.95dxs.com|0`：bookSourceGroup、ruleContent
- `https://m.95kxs.net|0`：bookSourceGroup、ruleContent
- `https://m.xs8.cn|0`：bookSourceGroup、ruleContent
- `https://m.zymk.cn|2`：ruleContent
- `https://meitulu.me/|2`：bookSourceComment、bookSourceName、customOrder、enabledExplore、respondTime、ruleContent
- `https://mobile.zongcai.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://mobile.zongcai666.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://nnhm91.com|2`：bookSourceComment、bookSourceName、customOrder、header、respondTime、ruleContent
- `https://w2.heiyan.com|0`：bookSourceGroup、ruleContent
- `https://wap.faloo.com|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://wap.po18.in|0`：ruleContent
- `https://wiki.biligame.com/skyrim|0`：bookSourceGroup、ruleContent
- `https://www.52shuku.net|0`：header、ruleContent
- `https://www.56yz.com|0`：bookSourceGroup、ruleContent
- `https://www.8tsw.com|0`：bookSourceGroup、ruleContent
- `https://www.aixiaxsw.com|0`：bookSourceGroup、ruleContent
- `https://www.biqg8.com|0`：bookSourceGroup、ruleContent
- `https://www.biquluo.la|0`：bookSourceGroup、ruleContent
- `https://www.bookseek2027.com|0`：enabledExplore、header、ruleContent
- `https://www.booksoyes.com|0`：enabledExplore、header、ruleContent
- `https://www.chamabooks.net|0`：bookSourceComment、bookSourceGroup、enabledExplore、header、ruleContent
- `https://www.dashumanhua.com|2`：bookSourceComment、bookSourceName、customButton、customOrder、enabledExplore、eventListener、respondTime、ruleContent、ruleReview
- `https://www.deqitxt.com|0`：bookSourceGroup、ruleContent
- `https://www.douhuawenxue.com|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://www.feixingwen.com|0`：bookSourceComment、ruleContent
- `https://www.feiyanqing.com|0`：bookSourceGroup、ruleContent
- `https://www.haitangshuwu.vip|0`：bookSourceComment、enabledExplore、ruleContent
- `https://www.jjmh.top/|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://www.kxdu.net|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://www.laosijix.com|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://www.longshuwu.com|0`：bookSourceComment、enabledExplore、header、ruleContent
- `https://www.manwaku.com/|2`：bookSourceComment、customOrder、header、respondTime、ruleContent、ruleExplore
- `https://www.po18.in|0`：ruleContent
- `https://www.rourouwu.co|0`：bookSourceComment、ruleContent
- `https://www.seahobook.com|0`：bookSourceGroup、ruleContent
- `https://www.seyoumanhua.top|2`：bookInfoRule、bookSourceComment、bookSourceGroup、contentRule、customButton、customOrder、eventListener、exploreRule、header、key、lastUpdateTime、respondTime、ruleContent、ruleExplore、searchRule、tag、tocRule
- `https://www.uxxtv.com|0`：bookSourceComment、header、ruleContent
- `https://www.wanbenshuwu.com|0`：bookSourceGroup、ruleContent
- `https://www.xxsy.net|0`：ruleContent
- `https://www.ypppt.com|3`：bookSourceGroup、ruleContent
- `https://www.yuedupark.com|0`：bookSourceGroup、ruleContent
- `https://www.yueguangge.com|0`：header、ruleContent
- `https://www.ziyunbook.com|0`：ruleContent

### `sources/books.json`
- `http://23.224.242.55|0`：bookSourceGroup、ruleContent
- `http://23.225.143.232|0`：bookSourceGroup、ruleContent
- `http://m.sfacg.com|0`：bookSourceGroup、ruleContent
- `http://m.tiandizw.com|0`：bookSourceGroup、header、ruleContent
- `http://tongren.faloo.com|0`：bookSourceGroup、header、ruleContent
- `http://www.8xiaoshuo.net|0`：bookSourceGroup、header、ruleContent
- `http://www.aixiashu.net|0`：bookSourceGroup、ruleContent
- `http://www.bbqsk.info|0`：bookSourceGroup、header、ruleContent
- `http://www.ddsk.la|0`：bookSourceGroup、enabledExplore、header、ruleContent
- `http://www.ddsk.org|0`：bookSourceGroup、enabledExplore、header、ruleContent
- `http://www.feishuwx.la|0`：bookSourceGroup、enabledExplore、ruleContent
- `http://www.guoman.cc|0`：bookSourceGroup、ruleContent
- `http://www.kenshuzw.la|0`：bookSourceGroup、ruleContent
- `http://www.lysxh.com|0`：bookSourceGroup、header、ruleContent
- `http://www.tiandizw.com|0`：bookSourceGroup、header、ruleContent
- `http://www.xyetianlian.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `http://xiaoshuo.uc.cn|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://h.4399.com|0`：bookSourceGroup、header、ruleContent
- `https://kakuyomu.jp|0`：bookSourceGroup、ruleContent
- `https://m.92dxs.org|0`：bookSourceGroup、ruleContent
- `https://m.95dxs.com|0`：bookSourceGroup、ruleContent
- `https://m.95kxs.net|0`：bookSourceGroup、ruleContent
- `https://m.xs8.cn|0`：bookSourceGroup、ruleContent
- `https://mobile.zongcai.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://mobile.zongcai666.com|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://w2.heiyan.com|0`：bookSourceGroup、ruleContent
- `https://wap.faloo.com|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://www.56yz.com|0`：bookSourceGroup、ruleContent
- `https://www.8tsw.com|0`：bookSourceGroup、ruleContent
- `https://www.aixiaxsw.com|0`：bookSourceGroup、ruleContent
- `https://www.biqg8.com|0`：bookSourceGroup、ruleContent
- `https://www.biquluo.la|0`：bookSourceGroup、ruleContent
- `https://www.chamabooks.net|0`：bookSourceComment、bookSourceGroup、enabledExplore、header、ruleContent
- `https://www.deqitxt.com|0`：bookSourceGroup、ruleContent
- `https://www.douhuawenxue.com|0`：bookSourceComment、bookSourceGroup、ruleContent
- `https://www.feiyanqing.com|0`：bookSourceGroup、ruleContent
- `https://www.kxdu.net|0`：bookSourceGroup、enabledExplore、ruleContent
- `https://www.seahobook.com|0`：bookSourceGroup、ruleContent
- `https://www.wanbenshuwu.com|0`：bookSourceGroup、ruleContent
- `https://www.xxsy.net|0`：ruleContent
- `https://www.ypppt.com|3`：bookSourceGroup、ruleContent
- `https://www.yuedupark.com|0`：bookSourceGroup、ruleContent

### `sources/manga.json`
- `https://18seman.com|2`：header、ruleContent
- `https://lbxjtjs.com/bh|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://m.zymk.cn|2`：ruleContent
- `https://meitulu.me/|2`：bookSourceComment、bookSourceName、customOrder、enabledExplore、respondTime、ruleContent
- `https://nnhm91.com|2`：bookSourceComment、bookSourceName、customOrder、header、respondTime、ruleContent
- `https://www.dashumanhua.com|2`：bookSourceComment、bookSourceName、customButton、customOrder、enabledExplore、eventListener、respondTime、ruleContent、ruleReview
- `https://www.jjmh.top/|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://www.laosijix.com|2`：bookSourceComment、bookSourceName、customOrder、respondTime、ruleContent
- `https://www.manwaku.com/|2`：bookSourceComment、customOrder、header、respondTime、ruleContent、ruleExplore
- `https://www.seyoumanhua.top|2`：bookInfoRule、bookSourceComment、bookSourceGroup、contentRule、customButton、customOrder、eventListener、exploreRule、header、key、lastUpdateTime、respondTime、ruleContent、ruleExplore、searchRule、tag、tocRule

## 写回与回滚

```bash
python3 scripts/build_kuyue_sources.py --confirm-write
# 如需回滚：
python3 scripts/build_kuyue_sources.py --rollback <backup-dir>
```
