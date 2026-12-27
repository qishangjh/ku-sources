# 670 混合书源清洗包（2026-12-27）

本目录是对一份 670 条 Legado/KUreader 混合书源清单执行**校验、分组分类、优化、脱敏、两级去重**后的产物，由 `scripts/clean_book_sources.py` 生成，完整审计见 [`reports/2026-12-27-booksource-670-audit.md`](../../reports/2026-12-27-booksource-670-audit.md)。

> ⚠️ 与仓库根目录 `sources/latest-*.json` 不同，本目录**不是纯漫画源包**：仅 `manga-type2.json` 满足本仓库 `bookSourceType=2` 的漫画契约并通过 `scripts/validate_json.py --expected-type 2`。其余 JSON 为混合类型（小说 0 / 音频 1 / 文件 3 / 视频 4），请勿整批导入漫画阅读器。

| 文件 | 数量 | 说明 |
| --- | ---: | --- |
| `cleaned-all.json` | 628 | 通过校验、去重、脱敏后的全量结果，含已禁用源供人工复核 |
| `cleaned-curated.json` | 261 | `enabled=true` 且非成人向、非「非书源工具」的精选子集 |
| `manga-type2.json` | 40 | `bookSourceType=2` 漫画源子集，对齐本仓库默认校验器 |
| `adult-archive.json` | 120 | 成人向归档，仅作技术存档，不面向未成年人 |
| `quarantine-invalid.json` | 15 | 非法主键或缺失必需规则的原始书源，保留供排查（未通过校验属预期） |
| `dedupe-map.json` | — | 根键合并、同域镜像合并与隔离明细 |

**数量守恒**：670 = 628（清洗输出）+ 27（去重合并删除：根键 26 + 同域镜像 1）+ 15（隔离）。

**主要清洗动作**：
- 剥离 403 处混入分组的校验状态标签（如「校验超时」「搜索失效」「待验证」），转记至 `bookSourceComment` 的 `[原校验状态]`，并保留用户原有非状态分类标签（如「女频言情」「游戏」「玄幻武侠」）。
- 因失效/超时/禁用状态置 `enabled=false` 共 247 条（总禁用 266 条）；状态仅依据原始标签，未做在线连通性复验。
- 规范数值/布尔/规则字段类型，去除 `bookSourceUrl` 的 `#` 注解，清理 `header` 中的个人凭据并全字段脱敏；输出不含任何账户令牌或 GitHub PAT。
- 两级去重：根键去重 21 组（删除 26 条）+ 同注册域且规则指纹一致镜像合并 1 条；被合并名称记入 `[去重合并]` 注释。

**复现与校验**：

```bash
python3 scripts/clean_book_sources.py --input <原始 bookSource.json> --out ./cleaned
python3 scripts/validate_json.py --input sources/cleaned-670/manga-type2.json --expected-type 2
```

> 注：当前 `scripts/validate_json.py` 的 `--expected-type -1` 在帮助文案中说明为「跳过类型一致性校验」，但实现仍按字面值 `-1` 比较；对混合类型文件校验时应改用 `--expected-type` 省略以外的方式或先按类型拆分。
