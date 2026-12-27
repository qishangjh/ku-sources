# 仓库漫画源（67 条）S0–S5 补测记录

- 输入：`/workspace/sources/manga.json`（67 条，SHA-256 d487f9312d386b8c）
- 开始：2026-12-27T17:35:09+08:00（Unix 1798364109）
- 结束：2026-12-27T17:35:22+08:00（Unix 1798364122）
- **总耗时：13 秒**
- 策略：`--mode probe --workers 8 --timeout 8 --max-retries 1 --max-requests 100 --refresh`，单根域 1 并发、≥1000ms 间隔。

## 分阶段耗时（真实 shell date）

| 阶段 | 开始 | 结束 | 耗时(秒) | 说明 |
|---|---|---|---:|---|
| S0–S4 全量在线探测（67 条） | 2026-12-27T17:35:09+08:00 | 2026-12-27T17:35:21+08:00 | 12 | exit=1，workers=8 timeout=8 max_retries=1 max_requests=100 refresh=true |
| S5 链路抽检（valid 样本） | 2026-12-27T17:35:21+08:00 | 2026-12-27T17:35:22+08:00 | 1 | 抽检 5 条，exit=0，verdict={'valid': 5} |
| 与 670 轮次对比与差异报告 | 2026-12-27T17:35:22+08:00 | 2026-12-27T17:35:22+08:00 | 0 | 重合 36，独有 31，结论变化 5 |

## 结论摘要

- 覆盖：67/67（无遗漏），CLI 退出码 1（1=存在硬失败建议隔离，非运行异常）
- verdict：{'auth_required': 2, 'needs_client_test': 18, 'invalid': 2, 'valid': 26, 'unknown': 2, 'rule_mismatch': 15, 'timeout': 1, 'unreachable': 1}
- 三态：{'REVIEW': 24, 'QUARANTINE': 17, 'ENABLE': 26}
- error_kind：{'HTTP_403': 2, 'JS_RUNTIME_REQUIRED': 17, 'TEMPLATE_UNRESOLVABLE': 2, 'null': 26, 'INTERNAL_ERROR': 2, 'CSS_TOKEN_MISS': 9, 'JSON_PATH_MISS': 6, 'RULE_UNSUPPORTED': 1, 'READ_TIMEOUT': 1, 'HTTP_5XX': 1}
- 与 670 原始文件重合（root_key + type）：36 条；仓库独有：31 条（{'valid': 15, 'timeout': 1, 'rule_mismatch': 6, 'needs_client_test': 9}）
- 重合 36 条中结论变化：5 条（两次处理时间、网络环境与请求配额不同，详见 diff-vs-670.md）
- S5 样本抽检：抽检 5 条，exit=0，verdict={'valid': 5}
- 软失败（timeout / unreachable / auth_required / needs_client_test / unknown）绝不自动禁用 enabled；脚本式规则不执行。

## 耗时最长 / 最慢的若干源

- 🎨 极速漫画💰（`http://www.1kkk.com|2`）：6634ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:35:09.900Z
- 知音漫客（`https://m.zymk.cn|2`）：6556ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:35:12.907Z
- 名著阅读（`https://api.520diandu.com|2`）：5670ms，rule_mismatch，HTTP=200，retries=0，checked_at=2026-12-27T09:35:14.601Z
- 爱看漫画网🔞（`http://www.ikanmh.xyz|2`）：5051ms，timeout，HTTP=None，retries=1，checked_at=2026-12-27T09:35:09.805Z
- 漫蛙书苑（`https://www.manwaku.com/|2`）：4180ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:35:09.794Z
- 看漫画M（`https://m.kanman.com|2`）：3184ms，rule_mismatch，HTTP=200，retries=0，checked_at=2026-12-27T09:35:14.465Z
- 漫画库（`https://www.manhuaku.com.cn|2`）：2948ms，valid，HTTP=200，retries=0，checked_at=2026-12-27T09:35:10.413Z
- 🎨 腾讯漫画  #一程（`https://m.ac.qq.com|2`）：2704ms，rule_mismatch，HTTP=200，retries=0，checked_at=2026-12-27T09:35:10.156Z

## 异常与说明

- stderr：无
- 未访问 GitHub、未推送；`/workspace/sources/`、`/workspace/excluded/`、`/root/uploads/` 与 `/workspace/processed/` 既有文件均未改动。
