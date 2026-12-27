# 原始书源全量处理记录

- 输入：/root/uploads/1798353635673770049-bookSource.json（670 条，SHA-256 c0ccc90bdd9d80cd）
- 开始时间：2026-12-27T17:18:55+08:00（Unix 1798363135）
- 结束时间：2026-12-27T17:21:51+08:00（Unix 1798363311）
- **总耗时：176 秒**
- 策略：单根域 1 并发、≥1000ms 间隔、workers=8、timeout=8s、max_retries=1、max_requests=700、--refresh；不因软失败自动禁用或删除源。

## 分阶段耗时（真实 shell date 记录）

| 阶段 | 开始 | 结束 | 耗时(秒) | 说明 |
|---|---|---|---:|---|
| 输入读取与规范化 | 2026-12-27T17:18:55+08:00 | 2026-12-27T17:18:56+08:00 | 1 | 读取 670 条，规范化 670 条，发生变化 668 条，状态标签 {'校验超时': 135, '搜索目录失效': 35, '搜索失效': 70, '发现失效': 44, '待验证': 70, '发现目录失效': 20, '发现正文失效': 6, '搜索正文失效': 14, '发现规则为空': 6, '已禁用': 3 |
| 去重与分类 | 2026-12-27T17:18:56+08:00 | 2026-12-27T17:18:56+08:00 | 0 | 清洗后 670 -> 最终 656，去重 14，分类 {'内置工具': 6, '综合小说': 288, '成人向': 83, '有声音频': 161, '正版书城': 17, '笔趣阁镜像': 48, '漫画': 39, '非书源工具': 9, '文件视频': 5} |
| S0/S2 离线校验 | 2026-12-27T17:18:56+08:00 | 2026-12-27T17:18:57+08:00 | 1 | exit=1，静态记录 656，verdict={'invalid': 26, 'needs_client_test': 409, 'unknown': 221} |
| S1 Gson 兼容检查 | 2026-12-27T17:18:57+08:00 | 2026-12-27T17:18:57+08:00 | 0 | 结果=passed |
| S3/S4 在线探测 | 2026-12-27T17:18:57+08:00 | 2026-12-27T17:21:44+08:00 | 167 | exit=1，策略 workers=8 timeout=8 max_retries=1 max_requests=700 |
| 报告生成与 S5 样本抽检 | 2026-12-27T17:21:44+08:00 | 2026-12-27T17:21:51+08:00 | 7 | 抽检 5 条，S5 通过 5 条，exit=0 |

## 数量守恒

输入 670 → 规范化 670 → 一级根键去重 667 → 二级同域规则指纹合并 656；去重删除 14 条；实际完成探测 656 条（未覆盖 0 条）。

主分类分布：{'内置工具': 1, '综合小说': 396, '成人向': 89, '正版书城': 24, '笔趣阁镜像': 69, '有声音频': 30, '漫画': 40, '文件视频': 7}

verdict 分布：{'invalid': 26, 'unreachable': 59, 'auth_required': 30, 'needs_client_test': 144, 'valid': 154, 'unknown': 146, 'rule_mismatch': 77, 'timeout': 20}

三态分布：{'QUARANTINE': 103, 'REVIEW': 399, 'ENABLE': 154}

## 番茄小说结果

- identity_key：`https://fanqienovel.com|0`，verdict=`needs_client_test`，disposition=`REVIEW`，error_kind=`JS_RUNTIME_REQUIRED`，HTTP=None，耗时=0ms，重试=0，置信度=0.35；prior_tags=[]（仅排序提示，不作判决）。
- 人话解释：这条用了 @js: 脚本或依赖 jsLib / 登录态，工具不能代跑，请在 KUreader 里实测。未禁用，建议待复核。

## 耗时最长 / 最慢的若干源

- 猫九小说maojiuxs（`http://www.maojiuxs.com|0`）：60092ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:19:19.533Z
- 书旗小说（`https://read.xiaoshuo1-sm.com|0`）：14116ms，needs_client_test，HTTP=200，retries=0，checked_at=2026-12-27T09:20:13.342Z
- 阿巴小说（`http://xiaoshuo.uc.cn|0`）：14016ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:20:30.381Z
- UC小说 #一程1101（`http://xiaoshuo.uc.cn#yc1101|0`）：13716ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:20:00.267Z
- 晋江文学（`https://m.jjwxc.net/free|0`）：13070ms，needs_client_test，HTTP=200，retries=0，checked_at=2026-12-27T09:20:37.672Z
- 色腐小说（`http://m.sfacg.com|0`）：13038ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:19:38.362Z
- 潇湘书院（`https://www.xxsy.net|0`）：12092ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:19:38.133Z
- 神魔书库（`https://book.eayue.com|0`）：10422ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:20:04.665Z
- 书耽小说（`https://www.shubl.com|0`）：10102ms，needs_client_test，HTTP=200，retries=0，checked_at=2026-12-27T09:19:52.407Z
- 知音漫客（`https://m.zymk.cn|2`）：10064ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:20:22.697Z

## 异常与限制说明

- S1 Gson 兼容检查：passed
- CLI 退出码：1（1=存在硬失败建议隔离，不代表运行异常）；stderr：无
- S5 样本抽检：抽检 5 条，S5 通过 5 条，exit=0
- 超时、401/403、需客户端实测等软失败均落 REVIEW，未自动禁用 enabled；硬失败仅产出隔离建议，需人工确认。
- 本处理未访问 GitHub、未推送、未修改 /workspace/sources/、/workspace/excluded/、/root/uploads/。

## 输出纠正记录

- 2026-12-27T17:22:45+08:00（Unix 1798363365）：修正分类误匹配与 S5 样本报告覆盖主列表问题；探测结论、时间戳与数量守恒均未改动。

## 报告重建记录

- 重建时间：2026-12-27T17:27:43+08:00（Unix 1798363663）；原因：修复 BUG-A/BUG-B 报告脱敏一致性，仅重建报告文件与列表，未重新探测；原始处理时间 2026-12-27T17:18:55+08:00 → 2026-12-27T17:21:51+08:00（176 秒）与全部 verdict 证据保持不变。
