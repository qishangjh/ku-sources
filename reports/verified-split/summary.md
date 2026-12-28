# 全量书源「已校验 / 未通过」整理报告

- 生成时间：2026-12-28T09:27:43.808Z
- 全量源池：798 条（来自 full-670-normalized.json, manga.json, all.json, books.json, excluded-389.json 按 identity_key 去重）
- 权威报告：670-validation-report.json
- 酷阅诊断报告：未提供（仅作诊断，不参与启停）

| 输出文件 | 条数 | 口径 |
|---|---:|---|
| `sources/verified.json` | 223 | 已校验通过：权威 `disposition == ENABLE` |
| `sources/not-passed.json` | 575 | 未通过自动校验：REVIEW + QUARANTINE + UNVALIDATED |

## 未通过细分（重要）

| 分类 | 条数 | 含义 |
|---|---:|---|
| `REVIEW` | 269 | 待复核（超时 / 鉴权 / 脚本 / 部分链路等软失败），**绝不自动禁用** |
| `QUARANTINE` | 164 | 结构失效或规则硬失败，隔离建议 |
| `UNVALIDATED` | 142 | 尚无权威校验记录（旧导入库独有条目），需补测 |

## 使用说明

- 两个文件均为纯 BookSource JSON，剥离 `_` 内部元数据，可直接导入 KUreader。
- 原 `sources/all.json` / `books.json` / `manga.json` 未改动，既有网络导入直链保持不变。
- 逐条诊断见 `reports/verified-split/index.json`；`REVIEW` 与 `UNVALIDATED` 不应直接当作失效删除。
- `verified.json` 已通过 `validate_json.py --expected-type -1 --allow-root-collisions` 契约校验；`not-passed.json` 含结构失效条目，契约校验不通过属预期，仅作复核清单。
- 如需重新划分，运行 `python3 scripts/split_verified.py`。
