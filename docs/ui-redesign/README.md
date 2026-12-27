# 书源工具全新界面设计方案

> 项目：`qishangjh/ku-sources`（本地工作树 `D:/caliber/ku-sources`）
> 适用对象：`tools/web`（3 步向导 + ④ 源库，服务绑定 `127.0.0.1:8765`）
> 状态：设计定稿 · 配套高保真交互原型 [`prototype.html`](./prototype.html)
> 日期：2026-12-27

---

## 1. 设计背景与目标

现有 `tools/web/public` 是功能优先的单页原型：顶部横向步骤条 + 纯文本框 + 密集表格，「未成功窗口」下拉放在批量操作区、与表格统计脱节，「结论」列与「成功时间 / 失败类型」语义重叠，列宽固定、798 行下横向扫读成本高，批量删除/校验的状态提示也不够明确。

本次重构目标是**美观、易用、符合桌面端数据工具习惯**，同时严格收敛到既有后端接口契约（无需改动后端）：

1. **筛选入口收敛**：移除顶部「未成功窗口」下拉，筛选统一放到「成功时间」列头浮层，条件可见、可清除、与统计数字同源。
2. **状态表达去重**：删除「结论」列，成功与否由「成功时间 + 失败类型」两列表达。
3. **密度与可读性平衡**：针对 798 条书源优化列宽、行高、截断、悬停提示与空状态，支持列宽拖拽并持久化。
4. **批量操作防误触**：勾选集合跨筛选保留，计数实时可见，危险操作二次确认，长耗时校验有进度与禁用约束。
5. **零回归**：三步向导、源库导入/校验/导出/证据登记、脱敏 fail-closed 完全保留。

---

## 2. 设计原则

| 原则 | 具体体现 |
|---|---|
| **符合既有习惯** | 左侧主导航 + 顶部面包屑；统计卡可点击筛选；表格 sticky 表头、行悬停、列头漏斗筛选、右侧详情抽屉，均为桌面端后台/数据工具的commonsense 模式 |
| **口径一致** | 筛选、统计卡、列表三处使用同一套判定函数（`successful` / `last_validated_at` / `N 天前`），不出现「筛选 3 天但统计还是默认 3 天以外」的错位 |
| **安全可见** | 常驻脱敏提醒条、本地服务状态卡、导入/删除弹窗二次提示、「只入库不导出」「不改 sources/*.json」在关键位置明示 |
| **渐进披露** | 默认展示 10 列核心信息；详情抽屉分「概览 / 日志 / Prompt / JSON」四页签，避免主表过宽 |
| **效率与容错** | 勾选跨筛选保留、全选仅作用于当前筛选、批量按钮 X=0 时禁用并说明原因、操作统一 Toast 反馈 |

---

## 3. 信息架构与导航

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ 侧边导航 228 │ 顶部面包屑 + 最近校验时间 + 原型标识                      │
│              ├──────────────────────────────────────────────────────────┤
│ 单条制作     │ 常驻脱敏提醒条（安全边界、fail-closed、不自动禁用）        │
│  1 输入      ├──────────────────────────────────────────────────────────┤
│  2 预览/修改 │ 内容区                                                   │
│  3 日志/求助 │  ├ 源库管理（默认落地页）：统计卡 → 操作栏 → 批量进度 → 表格│
│              │  ├ 步骤 1：输入（URL / HTML / 单条书源 JSON）            │
│ 书源资产     │  ├ 步骤 2：预览与修改（表单 / JSON 双编辑）              │
│  源库 798    │  └ 步骤 3：日志与 AI 求助（结论 / 五列 / 日志 / Prompt / 证据）│
│              │                                                          │
│ 本机服务状态 │                                                          │
└──────────────┴──────────────────────────────────────────────────────────┘
```

- **侧边栏**：取代原顶部 4 个平铺步骤按钮，把「单条制作（1→2→3）」与「书源资产（源库）」分成两组，语义更清晰；侧栏底部常驻 `127.0.0.1:8765 · 仅本机` 状态卡。
- **顶部栏**：面包屑指示当前位置，右侧显示最近校验时间，避免用户在源库里迷失。
- **响应式**：视口 ≤1100px 时侧栏收为 62px 图标栏，统计卡 2 列，表格容器保持横向滚动（表格最小宽度 1200px）。

---

## 4. 视觉系统（Design Tokens）

### 4.1 色彩

| Token | 值 | 用途 |
|---|---|---|
| `--bg` / `--surface` / `--surface-2` | `#f4f5f7` / `#ffffff` / `#f8f9fb` | 页面底 / 卡片 / 次级底（表头、状态卡） |
| `--line` / `--line-strong` | `#e5e7eb` / `#d1d5db` | 分隔线 / 控件边框 |
| `--ink` / `--ink-2` / `--muted` / `--faint` | `#111827` / `#374151` / `#6b7280` / `#9ca3af` | 主文字 / 正文 / 辅助 / 弱化信息 |
| `--primary` / `--primary-soft` / `--primary-line` | `#4f46e5` / `#eef2ff` / `#c7d2fe` | 主按钮、激活导航、筛选徽标、勾选态 |
| `--ok` / `--ok-bg` / `--ok-line` | `#047857` / `#ecfdf5` / `#a7f3d0` | 成功时间、ENABLE 结论、通过矩阵 |
| `--warn` / `--warn-bg` / `--warn-line` | `#b45309` / `#fffbeb` / `#fde68a` | REVIEW 失败类型、常驻脱敏提醒条 |
| `--danger` / `--danger-bg` / `--danger-line` | `#dc2626` / `#fef2f2` / `#fecaca` | QUARANTINE 标签、删除按钮与确认弹窗 |
| `--info` / `--info-bg` / `--info-line` | `#1d4ed8` / `#eff6ff` / `#bfdbfe` | URL、提示 callout、天数徽标 |

> 全部颜色为浅色主题语义 Token，组件只引用 Token，不硬编码主题色；可平滑扩展暗色主题。

### 4.2 字体、间距与层级

- 字体：`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`；代码 / URL / 时间戳使用等宽字体栈，数字启用 `tabular-nums` 便于纵向对齐。
- 字号：页面标题 20px / 卡片标题 13.5px / 正文与控件 12.5px / 表头 11.5px / 辅助 11px（798 行数据下兼顾可读性与密度）。
- 圆角：控件 8px、卡片 12px、标签 5px；阴影 `sm / md / lg` 三级，仅用于卡片、浮层与抽屉。
- 行高：表格行 46px，粘性表头 44px；主按钮 32px、紧凑按钮 27px。

### 4.3 状态语义

| 数据状态 | 列头/卡片表达 | 视觉 |
|---|---|---|
| `successful === true` | 成功时间显示绿色时间 + ✓；失败类型 `—` | 绿色 `--ok` |
| `last_validated_at === null` 且从未校验 | 成功时间 `— 未成功`；失败类型「未校验」 | 灰色 `--faint` |
| 软失败 / REVIEW | 成功时间 `— 未成功`；失败类型「需客户端实测」「读取超时」等 | 琥珀 `--warn` |
| 硬失败 / QUARANTINE | 成功时间 `— 未成功`；失败类型「无法连接」「结构无效」等 | 红色 `--danger` |

> 「结论」列删除后，用户仅凭「失败类型」颜色 +「成功时间」有无/绿色即可快速判读，且悬停失败类型可见 `error_type` 原始码。

---

## 5. 核心页面：源库管理

### 5.1 页面分区

1. **页头**：标题 + 一句话规则说明（只入库不导出、成功时间自动写、规则变更清除、不改 `sources/*.json`）；右侧「刷新」「导入书源（主按钮）」。
2. **统计卡（4 张）**：`源库总数`、`已校验成功`、`N 天前未成功`、`最近校验`。前三张可点击，直接切换列头筛选条件，形成「统计 ↔ 筛选」双向联动；当前筛选对应卡片高亮。
3. **操作栏**：两组按钮（校验类 / 导出与选择类），按 X=0 禁用并给 tooltip；批量校验期间显示独立进度横幅并禁用全部按钮。
4. **表格卡**：顶部显示当前筛选条件徽标（可一键清除）与「已选 X / 当前筛选 Y / 共 Z 条」实时计数；中部可滚动表格；底部操作提示。
5. **详情抽屉**：点击行末「详情」从右侧滑出，四页签展示概览 / log.md / prompt.md / 书源 JSON，不打断主表上下文。

### 5.2 成功时间列头筛选（核心交互）

- **入口**：列头「成功时间」右侧漏斗按钮；激活时按钮变主色、列头下方显示当前条件徽标（如「3 天前未成功」），表格上方同步显示可清除的筛选 chip。
- **浮层选项**（各选项右侧实时显示命中条数）：

| 选项 | 判定公式 | 选项 | 判定公式 |
|---|---|---|---|
| 全部 | 恒真 | 3 天前未成功 | `last_validated_at === null \|\| Date.parse(...) < now - 3*86400000` |
| 已成功 | `successful === true` | 7 天前未成功 | 同上，`N = 7` |
| 未校验成功（成功时间为空） | `last_validated_at === null` | 30 天前未成功 | 同上，`N = 30` |

- **口径联动**：选择 `due3 / due7 / due30` 同步更新 `days`、统计卡第 3 张与「校验窗口内未成功」按钮上的天数徽标；浮层底部注明口径公式，消除理解歧义。
- **移除项**：原「未成功窗口」下拉彻底移除。

### 5.3 表格列规格（已删除「结论」列）

| 列 | 默认宽 | 最小宽 | 交互与内容 |
|---|---:|---:|---|
| 复选框 | 40 | 40 | 表头全选/取消仅作用于当前筛选行，带 indeterminate 语义；勾选集合跨筛选保留 |
| ID | 60 | 60 | 等宽只读 |
| 名称 | 160 | 60 | 加粗单行省略，`title` 显示全名 |
| 分组（可改） | 160 | 60 | 行内 input，Enter/失焦保存，Esc 撤销；调 `POST /api/library/group`，成功 Toast 且**不清除成功时间** |
| 源类型 | 80 | 60 | `type_label` 只读标签 |
| 失败类型 | 140 | 60 | `error_label` 状态标签；成功行显示 `—`，`title` 显示 `error_type` |
| 站点地址 / 来源 | 220 | 60 | 上行 URL（等宽蓝），下行小字 `origin · template` |
| 最近校验 | 150 | 60 | `last_checked_at` 短格式 `MM-DD HH:mm`，`title` 完整时间 |
| **成功时间（列头筛选）** | 170 | 60 | 漏斗按钮 + 条件徽标；成功行绿色 ✓ + 时间，空值 `— 未成功` |
| 操作 | 80 | 60 | 「详情」文字按钮，打开抽屉 |

- 表头右缘 8px 热区，`col-resize` 光标，悬停显示主色拖拽线；最小 60px；拖拽结束写入 `localStorage['ku-sources.lib.colWidths.v2']`；「重置列宽」恢复默认并清除该键。
- 表格容器横向滚动，`table` 最小宽度 1200px；表头 `position: sticky` 纵向吸附。

### 5.4 选择模型与计数

- `selected: Set<number>` 独立保存，**不随筛选清空**；刷新/导入/删除后按当前有效 id 集合修正。
- 计数公式：`已选 X = selected.size`，`当前筛选 Y = filtered().length`，`共 Z = stats.total`；无筛选时 `Y = Z`。
- 「全选当前筛选」与表头复选框一致地把当前筛选行加入/移出 `selected`；「清空选择」清空全部。
- 「校验选中 / 导出选中 / 删除选中」按 `selected` 执行；`X = 0` 时按钮 `disabled` 且 `title = 请先勾选书源`，点击不触发请求。

### 5.5 批量操作与安全反馈

| 操作 | 交互设计 |
|---|---|
| 校验全部 / 校验窗口内未成功 / 校验选中 | 点击后禁用全部工具栏按钮，展示进度横幅：范围文案、已用时、进度条、`done / total`，注明「礼貌限频 1s/根域，可能需数分钟」；完成后刷新统计与表格并 Toast 成功数 |
| 导出已校验成功 / 导出选中 | 前端直接下载 JSON 文件，服务端不落盘；Toast 显示导出条数与文件名 |
| 删除选中 | 打开自定义确认弹窗，列出条数并强调「不会改动 sources/*.json」，确认后执行并清空已删 id |
| 导入书源 | 弹窗内三态切换 URL / HTML / 单条书源 JSON，常驻「只入库不导出、脱敏 fail-closed」提示；成功后 Toast 并刷新表格 |
| 分组行内编辑 | 样式默认无边框，hover 显露边框、focus 主色描边；保存后 Toast「已保存 #id 分组「xxx」，成功时间未变动」；不整表重绘以保持输入焦点 |

---

## 6. 三步向导重设计

在统一侧栏 shell 下，原三步向导能力全部保留并提升信息层次：

- **步骤 1 · 输入**：分段控件切换 URL / HTML / 单条 JSON；示例快捷填入；右侧「站点模板已命中」与「只想管理已有书源？→ 源库」引导卡；提示「提取后仅进入预览，不会直接入库或导出」。
- **步骤 2 · 预览与修改（完整规则编辑器）**：按 `BookSource.kt` 反序列化契约与仓库真实书源字段全集展开，**8 个分区、86 个字段**，不再只暴露少数常用项：

  | 分区 | 字段数 | 覆盖内容 |
  |---|---:|---|
  | 基础信息（顶层） | 17 | `bookSourceName` / `bookSourceUrl` / `bookSourceType` / `bookSourceGroup` / `bookSourceComment` / `searchUrl` / `exploreUrl` / `bookUrlPattern` / `weight` / `customOrder` / `lastUpdateTime` / `respondTime` / `enabled` / `enabledExplore` / `enabledCookieJar` / `eventListener` / `customButton` |
  | `ruleSearch` 搜索规则 | 12 | `bookList`、`name`、`bookUrl`、`author`、`kind`、`intro`、`coverUrl`、`wordCount`、`lastChapter`、`checkKeyWord`、`updateTime`、`url` |
  | `ruleBookInfo` 详情规则 | 12 | `name`、`author`、`kind`、`intro`、`coverUrl`、`lastChapter`、`tocUrl`、`wordCount`、`init`、`canReName`、`downloadUrls`、`updateTime` |
  | `ruleToc` 目录规则 | 10 | `chapterList`、`chapterName`、`chapterUrl`、`nextTocUrl`、`updateTime`、`isVip`、`isVolume`、`isPay`、`preUpdateJs`、`formatJs` |
  | `ruleContent` 正文规则 | 11 | `content`、`imageStyle`、`themeAware`、`nextContentUrl`、`replaceRegex`、`sourceRegex`、`webJs`、`title`、`payAction`、`imageDecode`、`callBackJs` |
  | `ruleExplore` 发现规则 | 10 | `bookList`、`name`、`bookUrl`、`author`、`kind`、`intro`、`coverUrl`、`wordCount`、`lastChapter`、`updateTime` |
  | `ruleReview` 评论规则 | 1 | 评论规则对象（可选扩展） |
  | 登录与高级（顶层） | 13 | `header`、`loginUrl`、`loginUi`、`loginCheckJs`、`loginJs`、`jsLib`、`concurrentRate`、`coverDecodeJs`、`variableComment`、`exploreScreen`、`homepageModules`、`enabledSearch`、`enabledReview` |

  交互上提供：顶部 **S0 契约实时检查条**（7 项必填逐项 ✓/✗，2 项建议提示，口径与 `scripts/validate_json.py` 一致）；**字段搜索框**（按中文名 / JSON 键 / 提示过滤）与「全部展开 / 全部收起」；每个分区标题显示「已填 n/N」与折叠态；右侧**分区导航**一键跳转；必填 `*`、建议 `建议` 标识与等宽规则表达式输入；长文本（URL / JS / 正则 / header）使用多行 textarea，布尔项使用开关、数值项使用 number；「表单编辑 / JSON 编辑（双向同步）」双标签，JSON 页支持「从表单同步」「应用 JSON 到表单」与粘贴 AI 返回 JSON 回填；底部固定操作条明确「任何修改都会使成功时间失效」。
- **步骤 3 · 日志与 AI 求助**：绿色 `ENABLE · valid` 结论 Hero 卡 + 5 张五列矩阵卡（搜索 / 发现 / 详情 / 目录 / 正文，状态 + 耗时 + 命中说明）；深色等宽日志块（复制 / 下载 log.md）；主色描边的 AI 求助 prompt 卡（完整脱敏 JSON / 仅规则字段 / 自定义诉求 / 复制、全选、下载）；客户端实测证据登记卡；全部按钮与文案与原流程一致。

---

## 7. 交互与可用性细节

- **Toast**：右下角轻量提示，成功绿 / 错误红 / 信息深灰，3 秒自动消失；关键写操作均有反馈。
- **空状态**：筛选结果为 0 时给出图形、解释与「清除筛选」按钮。
- **键盘**：`Esc` 关闭筛选浮层、抽屉与弹窗；分组输入 `Enter` 保存、`Esc` 撤销；所有原生控件保持可 Tab 聚焦。
- **禁用态**：`X = 0` 的选中类按钮与批量校验中的全部动作按钮统一 `opacity .46 + not-allowed`，并给明确 tooltip/进度说明。
- **响应式**：≤1100px 侧栏收窄、统计卡两列、向导侧卡下移；表格始终可横向滚动，不裁切内容。
- **无障碍**：筛选选项使用 radio 语义视觉与 `aria` 可扩展结构；状态不只靠颜色，同时有文字与图标（✓ / — 未成功）。

---

## 8. 与后端契约及验收标准的对应

现有接口全部沿用，无需后端改动：`GET /api/library?days=3|7|30` 一次返回全量与 `stats`，前端客户端筛选；`POST /api/library/group|import|validate|export|delete` 与 `GET /api/library/:id` 按原契约调用。可选后端扩展 `scope=no_success` / `never_checked` 仅在未来数据量增大时启用。

| 验收项 | 本方案对应设计 |
|---|---|
| 列头筛选 6 选项与 `stats` / `successful` / `last_validated_at` 口径一致；切换 3/7/30 统计同步 | §5.2：统一 `isDue()` 判定；`dueN` 同步 `days`、统计卡与窗口按钮徽标；选项内显示实时命中数 |
| 勾选跨筛选保持，计数正确；全选仅作用于当前筛选行 | §5.4：`selected` Set 与 `filtered()` 解耦；表头复选框只增删当前筛选行 |
| 表格无「结论」列；分组修改刷新不丢失且成功时间不清空 | §5.3 + §5.5：10 列定义无结论；行内编辑调 `/group`，Toast 明示成功时间不变 |
| 拖拽列宽生效且刷新保持；重置恢复默认 | §5.3：`localStorage` 持久化 + 重置按钮 |
| 三步向导、导入/校验/导出/证据登记不回归；脱敏 fail-closed 不变 | §6 + 常驻脱敏条 + 弹窗二次提示 |

---

## 9. 落地建议（下一步实现）

1. **零依赖落地**：沿用 `tools/web/public/{index.html,style.css,app.js}` 纯原生方案，CSS 变量与组件类名可直接从原型摘取，不引入构建工具；`server.js` 与 `tools/db` 不改。
2. **状态结构**：在 `app.js` 中把 `libState` 扩展为 `{ items, selected:Set, filter:'all', days:3, widths }`，新增 `filtered()` / `isDue()` / `renderStats()` / `renderCounts()` 单一数据源函数。
3. **存储键**：列宽使用 `ku-sources.lib.colWidths.v2`；如未来升级列定义，递增版本号避免旧宽度错配。
4. **回归检查**：落地后复跑 `node tools/web/test/server.test.js`、`tools/db` 与 `tools/mvp` 单测，并按 §8 验收项逐条人工验证 798 条真实库；重点确认 `POST /api/library/group` 不触碰 `last_validated_at`。
5. **原型文件**：`prototype.html` 使用本地模拟的 798 条数据（分布参照真实库），可直接双击打开体验交互；真实实现时把模拟数据源替换为 `GET /api/library?days=` 即可。
