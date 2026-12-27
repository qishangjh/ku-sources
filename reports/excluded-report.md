# 被清洗 / 剔除书源独立集合与分级报告

生成日期：2026-12-27　｜　原始输入：`/root/uploads/1798353635673770049-bookSource.json`（670 条，只读）
本目录 `/workspace/excluded/` 为独立产物，**未修改** `/workspace/sources/` 中的 `all.json`（394）、`books.json`（246）、`manga.json`（67）。

## 一、产出文件清单

| 文件 | 条数 | 说明 |
| --- | ---: | --- |
| `all-excluded.json` | 389 | 全部被清洗/剔除书源（L0∪L1∪L2∪L3），纯 JSON 数组，每条附 `_excludeLevel`、`_excludeReason`、`_sourceOrigin` |
| `L0-structural-invalid.json` | 15 | 结构校验不通过（非法主键、缺必需规则对象/规则键等） |
| `L1-duplicate-merged.json` | 27 | 结构通过但重复合并（根键重复 26 + 同域镜像指纹一致 1），附保留下来的目标源名称 |
| `L2-status-disabled.json` | 266 | 结构通过且唯一，但因状态标签/原禁用未纳入可行版（含番茄小说），逐条标注状态标签与原 `enabled` |
| `L3-category-filtered.json` | 81 | 启用且通过校验，但被 `books.json` 分类口径剔除；**全部仍保留在 `all.json`** |
| `excluded-index.json` | — | 分级统计、番茄小说完整条目定位与原因、总账与成品关系说明 |
| `excluded-report.md` | — | 本报告 |

分级互斥优先级：**L0 > L1 > L2 > L3**；先判结构失效，再判重复，再判状态禁用，最后判分类剔除。

## 二、总账守恒核验

### 清洗阶段：原始 670 条

```
670 = 15 (L0 结构失效隔离) + 27 (L1 去重合并) + 628 (cleaned-all.json)
```

- **真正从 670 中移除的只有 42 条**（L0 15 + L1 27），与备份分支 `backup/before-cleanup-20261227` 的 `quarantine-invalid.json` 及 `dedupe-map.json` 完全对齐；根键重复合并 21 组删除 26 条，同注册域+规则指纹镜像合并 1 条。
- `cleaned-all.json` 628 条中，`enabled=true` 362 条全部进入当前 `all.json`；`enabled=false` **266 条即 L2**（其中 247 条因「校验超时/搜索失效/待验证/发现失效/已禁用」等失效状态标签被禁用，19 条原始即为 `enabled=false`）。

### 可行版阶段：all.json 394 条

```
394 (all.json) = 362 (cleaned-all 启用) + 32 (仓库 legacy 注入)
32 = 29 (新增 type=2 漫画源) + 3 (同根键的 legacy 启用版替代)
394 (all.json) = 246 (books.json) + 67 (manga.json, 全为 type=2) + 81 (L3)
```

- **L3 的 81 条不是从全库删除**：`all.json - books.json - manga.json = 81` 条，全部仍然保留在 `all.json` 中，只是不进 `books.json`。构成为成人向非漫画 77、非书源工具 3（`海词木稽`、`上古卷轴5`、`爱发电`）、AO3 1（`https://archiveofourown.org`）；差集中 `bookSourceType=2` 为 **0 条**（所有 67 条 type=2 均在 `manga.json` 中）。
- **避免重复计数**：L0+L1 的 42 条是从 670 中移除，L2 的 266 条是清洗后禁用未入可行版，L3 的 81 条仅从 `books.json` 剔除（与 `all.json` 有交集）。四者按书源身份互斥，合计 `15 + 27 + 266 + 81 = 389` 条独立排除集合。

### L2 状态标签分布（247 条禁用源共 333 处标签）

| 状态标签 | 次数 |
| --- | ---: |
| 校验超时 | 118 |
| 搜索失效 | 70 |
| 发现失效 | 44 |
| 搜索目录失效 | 35 |
| 待验证 | 21 |
| 发现目录失效 | 20 |
| 搜索正文失效 | 14 |
| 发现正文失效 | 6 |
| 已禁用 | 3 |
| 发现规则为空 | 2 |

> 注：上述次数为清洗后进入 `cleaned-all.json` 的 247 条禁用源所携带标签；原始 670 全量剥离状态标签 403 处（含被去重合并源携带的标签）。

## 三、番茄小说专项说明

| 字段 | 值 |
| --- | --- |
| 定位 | 原始第 **4** 条；`L2-status-disabled.json`（`_sourceOrigin`: `raw[4] / cleaned-all.json[...]`），亦在 `all-excluded.json` 中 |
| 名称 / URL | **番茄小说** / `https://fanqienovel.com` |
| 类型 / 原始启用 | `bookSourceType=0`，原始 `enabled=true` |
| 分组 | `正版书城,校验超时` |
| 评论 | 含 `// Error: Timed out waiting for 180000 ms` 与 `2026.10.16 🍅番茄小说(APP)2.0版本更新公告 by狼崽儿`（x-argus/x-ladon 签名 + CM DH 通道解密、搜索翻页修复、插图与段评等） |
| 结构校验 | **通过**：`ruleSearch.bookList`、`ruleToc.chapterList`、`ruleContent.content` 等必需规则齐全，字段类型合规 |
| 被排除原因 | 仅因分组含「校验超时」状态标签，清洗时被置 `enabled=false`，未进入可行版 `all.json`（标签转记至 `bookSourceComment` 的 `[原校验状态] 校验超时`） |

**易混淆项提示**：`all.json` 中存在一条 `🍅番茄漫画(APP)`（`https://fanqienovel.com##漫画版`，`bookSourceType=2`，`enabled=true`），其注释明确写明「书源URL带##后缀仅作身份区分」。该条是漫画频道源，与 L2 中的 type=0 小说源「番茄小说」并非同一条书源，不能视作番茄小说已恢复。

**可选恢复建议（供主理人向用户提问）**：
1. **恢复 enabled=true**：若用户认可 2.0 更新公告并愿意承担超时风险，可将原始第 4 条 `enabled` 改回 `true` 后导入（保留 `[原校验状态]` 备注以便回溯）。
2. **重新在线校验后决定**：在 Legado/KUreader 中单独导入并实测搜索/目录/正文，通过后再启用（推荐，因失败原因确为 180000 ms 超时，未做在线复验）。
3. **保持排除**：维持 `enabled=false`，仅保留在 `excluded/` 供后续按需恢复。

## 四、按校验程度分级的可选处理方式（供主理人询问用户）

### L0 — 结构校验不通过（15 条）
结构层面不可用，导入会被 Gson 或校验器拒绝。
- A. 保持隔离（`excluded/` 留档，`sources/` 不导入）——默认推荐；
- B. 人工补全缺失规则 / 修正非法 `bookSourceUrl` 后重新校验，再决定是否并入可行版；
- C. 确认无用后彻底删除，不再保留。

### L1 — 结构通过但重复合并（27 条）
已被评分更优的保留源替代；每条 `_excludeReason` 已写明保留目标源名称与 URL。
- A. 保持合并（默认推荐，避免同源重复导入）；
- B. 逐条对比保留源与被合并源的规则差异，对个别失效保留源回退为被合并源；
- C. 全部恢复导入（会出现同根键重复，需客户端自行去重）。

### L2 — 结构通过且唯一，因状态标签/原禁用未纳入（266 条）
结构合规，仅状态未通过或未验证，含 247 条状态禁用 + 19 条原始禁用。
- A. 全部保持禁用（默认推荐，等待在线复验）；
- B. 按状态标签细分处理：例如仅放宽「待验证」(21) 或「校验超时」(118) 类，仍排除明确的「搜索失效/发现失效」类；
- C. 指定恢复（如仅恢复「番茄小说」）；
- D. 批量在线复验，实测通过的置 `enabled=true` 并并入可行版；
- E. 全部恢复 `enabled=true`（风险最高，可能引入大量失效源）。

### L3 — 启用且通过校验，仅被 `books.json` 分类口径剔除（81 条）
全部仍在 `all.json` 中，未从全库删除。
- A. 保持现状：`all.json` 保留、不进 `books.json`（默认推荐）；
- B. 单独导出成人向 77 条归档文件（仅限技术存档，不面向未成年人）；
- C. 将「非书源工具」3 条与 AO3 1 条也从 `all.json` 移除，进一步精简总库；
- D. 放宽 `books.json` 口径，允许部分类别重新纳入书源子集。

## 五、数据异常与一致性说明

1. **L2 与 `all.json` 的 3 处同根键碰撞**（按完整书源身份判定为不同条目，非清洗遗漏）：

| L2 被排除源 | all.json 启用源 | 说明 |
| --- | --- | --- |
| 番茄小说 (`https://fanqienovel.com`, type=0) | 🍅番茄漫画(APP) (`https://fanqienovel.com##漫画版`, type=2) | URL 带 `##漫画版` 身份后缀，类型不同 |
| 腾讯漫画 (`https://m.ac.qq.com#`, type=2) | 🎨 腾讯漫画  #一程 (`https://m.ac.qq.com`, type=2) | 规则语法不同（raw 用 `tag.*@` 语法，all.json 用 CSS 选择器），legacy 版已启用 |
| 画本阅读 (`https://so.ihuaben.com#`, type=0) | 👑 话本小说 (`https://so.ihuaben.com`, type=2) | 名称与类型均不同，legacy 漫画版已启用 |

   若主理人希望严格按「根键」互斥，需要用户确认是否将这 3 条改判为「被 all.json legacy 源替代」；当前按完整书源身份（名称+完整URL+type）核验，L0/L1/L2 与 `all.json` 无交集。
2. **L0 第 63 条「找小说api」**（`https://www.hhlqilongzhu.cn`）因缺 `ruleToc.chapterList` / `ruleContent.content` 被隔离，但该根键在 `all.json` 中存在另一条合法书源；属同源不同条目。
3. **L1 与 `all.json` 的 19 条条目 / 16 个根键重叠**：这正是被合并掉的重复源与其保留源共享根键所致；其中 `音乐-网易`、`壹二小说`、`鲸云轻小` 与原 `enabled` 版本 URL 完全相同（但名称不同）。L1 集合内部有 5 组被合并源彼此共享根键（27 条 / 22 个根键），且 L1 与 L2 另有 5 个共享根键（http://m.shubl.com, http://www.maojiuxs.com, https://dushu.baidu.com, https://m.shuhaige.net, https://m.zjsw.org）——均为同一根键下多条原始源分别被判为「重复合并」与「保留源状态禁用」，属原数据重复分组，非生成错误；分级按原始条目下标互斥。
4. **元字段兼容性**：`_excludeLevel`、`_excludeReason`、`_sourceOrigin` 为纯说明字段，Gson LENIENT 反序列化与 `scripts/validate_json.py` 均忽略未知字段，不影响 BookSource 字段契约。L0 文件保留原始非法结构，故其校验失败属预期；L1/L2/L3 与 `all-excluded.json` 除 L1 原生的组内根键重复外不引入任何新校验错误。

## 六、全局一致性审查

- 分级互斥（L0 > L1 > L2 > L3）：**通过**，670 中 L0/L1/L2 对应原始下标互不重叠（15+27+266=308），L3 与三者按完整书源身份不重叠；
- 并集完整：L0 15 + L1 27 + L2 266 + L3 81 = 389 = `all-excluded.json` 条数；
- 与 `all.json` 按完整书源身份无交集，L3 81 条全部存在于 `all.json`、`books.json`/`manga.json` 无交集；
- 番茄小说在 `L2-status-disabled.json` 与 `excluded-index.json` 中可检索到，定位为原始第 4 条；
- 所有 JSON 为 UTF-8、`ensure_ascii=False`、`indent=2`、末尾换行，元字段齐全。

**IS_PASS: YES**
