# 酷阅口径全量重测摘要

- 开始：2026-12-27T18:25:56+08:00（1798367156）　结束：2026-12-27T18:31:22+08:00（1798367482）　总耗时：326 秒
- 策略：{'workers': 8, 'timeout': 8, 'max_retries': 1, 'min_host_interval_ms': 1000, 'check_domain': False, 'quick_mode': False, 'write_source_comment': False}

| 批次 | 耗时(秒) | exit | verdict | 三态 | 四端全通 |
|---|---:|---:|---|---|---:|
| manga.json | 31 | 1 | {'auth_required': 2, 'needs_client_test': 18, 'invalid': 2, 'valid': 25, 'unknown': 2, 'rule_mismatch': 16, 'timeout': 1, 'unreachable': 1} | {'REVIEW': 24, 'QUARANTINE': 18, 'ENABLE': 25} | 5 |
| normalized-all.json | 295 | 1 | {'invalid': 26, 'unreachable': 55, 'auth_required': 26, 'needs_client_test': 139, 'valid': 131, 'unknown': 194, 'rule_mismatch': 68, 'timeout': 17} | {'QUARANTINE': 94, 'REVIEW': 431, 'ENABLE': 131} | 5 |
