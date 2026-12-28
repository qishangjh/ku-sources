# KU Sources — 后端升级说明（迁移 / 事务 / 备份恢复 / 持久化任务 / 统一 API）

- **基线**：`main` @ `fd57c4f`（已合并 P0 安全修复 PR #1 后的正式版本）
- **开发分支**：`backend-upgrade`（从更新后的 `main` 拉出，未改动前端 UI / 规则引擎 / 种子库数据）
- **运行环境**：Node.js 22+（内置 `node:sqlite`），零额外依赖；Web 仅监听 `127.0.0.1`

---

## 一、修改文件清单

### 新增
| 文件 | 说明 |
|---|---|
| `tools/db/backup.js` | SQLite 原生备份（`VACUUM INTO`）、完整性检查、列表、保留策略清理、安全路径解析 |
| `tools/db/migrator.js` | 版本化迁移执行器：`schema_migrations` / `schema_version` / `PRAGMA user_version`、迁移前备份、失败回滚与安全停止 |
| `tools/db/migrations/001_baseline.js` | 基线 schema 与旧库升级（补齐 `sort_order`、保序、登记 `book_groups`） |
| `tools/db/migrations/002_jobs_and_backups.js` | `jobs` / `job_items` / `backup_records` 表 |
| `tools/db/migrations/003_query_indexes.js` | 列表/任务/备份查询索引 |
| `tools/db/jobs.js` | 持久化 JobManager（排队/运行/成功/失败/取消、取消、重试、并发控制、重启恢复、幂等） |
| `tools/db/test/migration-backup.test.js` | 旧库迁移、失败回滚、备份/恢复/保留/周期备份测试（5 项） |
| `tools/db/test/transaction.test.js` | 合并/批量写中途失败回滚、嵌套事务、多进程并发合并测试（4 项） |
| `tools/db/test/jobs.test.js` | 任务生命周期、重试、取消、重启恢复、merged 中间态、幂等测试（6 项） |
| `tools/web/test/backend-api.test.js` | 统一 API、Job API、幂等重试顺序、重启恢复、恢复失败降级、备份恢复 API 测试（5 项） |
| `docs/backend/BACKEND-UPGRADE.md` | 本说明 |

### 修改
| 文件 | 说明 |
|---|---|
| `tools/db/store.js` | 事务包装 `withTransaction`、默认运行库与种子库分离、迁移/备份/恢复方法、分页查询、重要写操作前自动备份、事务边界加固、错误状态码补充 |
| `tools/db/import-existing.js` | 整批导入包进单个事务（失败完整回滚）；导入前自动备份 |
| `tools/db/cli.js` | 新增 `migrate` / `backup` / `backups` / `prune-backups` / `verify-backup` / `restore` / `periodic-backup` / `jobs` / `job` / `jobs-cleanup` |
| `tools/web/server.js` | 统一 API 信封与错误结构、`/api/v1` 别名、参数校验、2MB 体积限制 413、请求 ID 与日志、分页、Job API、Backup API、Meta API；旧接口响应结构保持兼容 |
| `tools/db/test/store.test.js` | 旧库迁移用例补齐模拟真实旧库（删除迁移元数据表） |
| `README.md` | 运行库/备份/迁移/任务队列/新 API/测试数说明 |
| `docs/PROJECT-STATUS.md` | 记录本轮安全修复与后端升级状态 |

> 未改动：`tools/web/public/**` 前端 UI、规则引擎业务逻辑（`tools/mvp/src/rules.js` 等）、`tools/db/data/library.sqlite` 种子数据内容。

---

## 二、数据库与 Schema 变更

### 2.1 三类数据库/目录严格区分

| 类型 | 路径 | 说明 |
|---|---|---|
| 内置种子库 | `tools/db/data/library.sqlite`（随 Git 提交） | 只读基线快照；`LibraryStore(SEED_DB)` 直接抛出 `SEED_DB_READONLY` |
| 用户运行库 | 默认 `.runtime/library.sqlite`（`BOOKSOURCE_DB` 可指定） | 首次启动自动从种子库复制；运行时读写只发生在这里；`.runtime/` 已在 `.gitignore` |
| 备份目录 | 默认 `<运行库目录>/backups`（`.runtime/backups`，`BOOKSOURCE_BACKUP_DIR` 可指定） | 只存 `VACUUM INTO` 原生备份，不写回种子库 |

### 2.2 新增表 / 索引（迁移 001–003）

| 对象 | 字段/说明 |
|---|---|
| `schema_version` | `id=1, version, updated_at`；与 `PRAGMA user_version` 同步 |
| `schema_migrations` | `version PK, name, checksum, status(running/applied/failed), started_at, finished_at, execution_ms, error, backup_path` |
| `jobs` | `id PK, type, status(queued/running/succeeded/failed/cancelled), created_at/started_at/finished_at, total/completed/success/failed, current_item, error_json, result_json, payload_json, progress_json, workers, attempts, max_attempts, cancel_requested, idempotency_key UNIQUE, updated_at` |
| `job_items` | `id PK, job_id FK→jobs ON DELETE CASCADE, seq, item_key, label, status(pending/running/done/failed/cancelled/merged), success, payload_json, result_json, error, attempts, updated_at, UNIQUE(job_id,item_key)` |
| `backup_records` | `id PK, filename UNIQUE, path, reason, trigger_op, created_at, size_bytes, sha256, schema_version, integrity, counts_json` |
| 索引（003） | `book_sources(name COLLATE NOCASE)`、`updated_at`、`last_checked_at`、`(verdict,disposition)`；`jobs(status,type)`、`created_at`；`job_items(job_id,status,seq)`；`backup_records(created_at)` |

对既有 `book_sources` / `book_groups` 无破坏性修改：仅旧库补齐 `sort_order`（按原 `updated_at DESC, id DESC` 初始化保序）与补登用户分组清单；不删除、不重建、不覆盖用户数据。

---

## 三、迁移（Migration）方案

1. 迁移文件位于 `tools/db/migrations/NNN_name.js`，导出 `{ version, name, up(db, ctx) }`；按 version 升序执行，版本重复或格式非法直接拒绝。
2. `schema_migrations` 记录每次执行状态（先 `running`，成功后 `applied`；失败更新 `failed` 并记录错误与耗时）；已应用迁移的 **文件 checksum 不可漂移**，否则抛 `MIGRATION_CHECKSUM_MISMATCH` 安全停止。
3. 每个迁移在独立 `BEGIN IMMEDIATE` 事务中执行：`up()` 与 `schema_version` / `user_version` / `applied` 状态同一事务提交；失败先 `ROLLBACK` 当前迁移再写 `failed` 状态，**不执行后续迁移**。
4. 旧库（已有业务表且存在待执行迁移）在修改任何 schema 前自动用 `VACUUM INTO` 做迁移前备份；备份失败抛 `MIGRATION_BACKUP_FAILED` 并拒绝迁移。新空库无需备份。
5. 升级流程：现有旧 schema 数据库（无迁移元数据表）由 `LibraryStore` 打开时自动应用 001→002→003；迁移前快照保留在备份目录并登记 `backup_records`。
6. 不提交运行库/备份到 Git；种子库保持只读。

---

## 四、事务与数据安全

- `LibraryStore.withTransaction(fn, { immediate=true })`：`BEGIN IMMEDIATE`，支持嵌套 `SAVEPOINT`；回调必须同步；失败 `ROLLBACK`；`SQLITE_BUSY` 自动退避重试最多 8 次；异常后事务深度归零。
- 所有批量/合并/导入/删除/分组写操作均在显式事务内：
  - `replaceGroupWithMerged`：读旧行 → 删除其他旧行 → 保留行更新/新身份插入 → 成功基线保护 → 一致性校验（目标存在、身份唯一、计数匹配、旧行清理）全部在同一事务；任一步失败完整回滚；并发/重放按 `identity_key` 幂等复用已有记录，不产生重复。
  - `importExistingSources`：整批导入 + 回填校验结果单事务，任一条失败全部回滚。
  - `applyClientValidation`、`batchGroup`、`renameGroup`、`deleteGroup`、`delete`、`reorder`、`backfillFailGroups`、`recordValidation`、`upsert`、`updateSource`、`updateGroup` 均带事务边界。
  - Web 单条校验写回（`updateSource` + `recordValidation`）包在同一外层事务；批量校验与合并任务按项在“业务写入 + 任务项完成”同一事务内提交。
- 并发写：SQLite `journal_mode=WAL`、`busy_timeout=5000`、`foreign_keys=ON`、`synchronous=NORMAL`、`wal_autocheckpoint=1000`；关闭时 `wal_checkpoint(TRUNCATE)`。
- 重要写操作前自动备份（默认开启，`autoBackup:false` 可关闭）：删除、重命名/删除分组、批量打标签、客户端结果合并、合并替换、历史批量导入；备份失败则取消操作（`BACKUP_FAILED`）。

---

## 五、备份与恢复

- **原生备份**：`VACUUM INTO` 生成一致快照（不是裸拷贝正在写的文件）；先写临时文件 → `PRAGMA integrity_check` 校验 → 原子重命名；记录 sha256、大小、schema 版本与计数到 `backup_records`。
- **手动/周期**：`POST /api/backup`、`store.createPeriodicBackup({intervalHours})` / `POST /api/backup/periodic`（距上次备份未到期返回 `created:false, reason:not_due, due_at`）；CLI `backup` / `periodic-backup`。
- **保留策略**：默认保留最近 20 个；`pruneBackups({keep,maxAgeDays,protectedFiles})` 至少保留最新 1 个并支持保护指定文件；`POST /api/backup/prune`、CLI `prune-backups`。
- **完整性与列表**：`verdict`/`verify`（`POST /api/backup/verify`、`GET /api/backup`、`store.listBackups`）。
- **一键恢复**：`POST /api/backup/restore` / `store.restoreFromBackup(file,{confirm:true})`：
  1. 必须显式 `confirm:true`（否则 `RESTORE_CONFIRM_REQUIRED`）；
  2. 校验路径（禁止路径穿越，限制在备份目录内）与备份完整性（损坏返回 `BACKUP_CORRUPTED`，拒绝恢复）；
  3. 恢复前先做当前库安全备份（`pre-restore`）；
  4. 复制备份到临时文件并再次校验 → 关闭当前连接（checkpoint）→ 替换数据库文件 → 打开并 `integrity_check` → 自动执行迁移（旧备份可升级）→ 完成结果读取后才删除旧文件；任一步失败切回原库并恢复 sidecar，原数据保持不变；
  5. 有进行中的任务/单条校验时禁止恢复（409 `JOB_ACTIVE`）。

---

## 六、持久化 Job Manager

- **状态机**：任务 `queued → running → succeeded | failed | cancelled`；任务项 `pending → running → done | failed | cancelled`，合并任务额外使用 `merged` 中间态。
- **持久化字段**：任务 ID、类型、状态、创建/开始/结束时间、总数/完成/成功/失败数、当前项、错误、结果、进度（active/recent/last_item/stopped）、尝试次数等完整写入 `jobs`/`job_items`。
- **处理器注册**：`registerHandler(type, { processItem(item, job, ctx), setup, finalize, activeStatuses })`；内置 `validate`（批量校验）与 `apply_merge`（合并并校验）。
- **幂等与原子提交**：处理器在 `store.withTransaction` 内完成业务写入并调用 `ctx.completeItem()`；`completeItem` 检查任务项终态，重复调用返回 `false`，不会重复计数或覆盖首次结果；`apply_merge` 把“替换书库 + 标记 merged 中间态（含合并结果）”放在同一事务，重启后只补校验、不重复合并；校验网络请求在事务外执行，避免长时间锁库。
- **取消**：排队任务直接取消并标记未开始项；运行中任务通过 `AbortController` 逐层中断在途请求，已完成项保留、未完成项标 `cancelled`，任务 `progress.stopped=true`。
- **重试**：仅 `failed` / `cancelled` 可重试；已完成项跳过，失败/取消/未开始项重置（`merged` 中间态保留），尝试次数累加，重新入队。
- **并发控制**：`JobManager({maxConcurrent})` 限制同时运行任务数；单任务 `workers` 控制任务项并发（1–8）；校验/合并任务在 API 层互斥（同一时间一个活动任务），避免并发合并冲突。
- **重启恢复**：服务启动 `createApp` 自动 `jobs.recover()`：遗留 `queued/running` 任务重新入队；`running` 项重置为 `pending`（若结果已是 `merged` 则保留 `merged`）；带取消标记的遗留任务直接安全终结；已完成项不重跑、不重复写。
- **恢复失败降级**：`recover()` 抛错时不再静默吞掉——未传自定义 logger 时默认用 `console.error` 输出错误；传入 logger 时写入该 logger；同时将 app 标记 `degraded=true`、`degradedReasons=['JOB_RECOVERY_FAILED']` 并记录 `recoveryError`。`GET /api/meta` 显式返回 `degraded` / `degraded_reasons` / `recovery_error`，启动日志输出降级警告；降级期间新任务提交与重试返回 `503 SERVICE_DEGRADED`（幂等重放已存在任务仍可返回原任务，读取/排障接口保持可用）。
- **历史与清理**：`GET /api/jobs`（type/status/limit/offset 过滤分页）、`GET /api/jobs/:id`（含 items）、`DELETE /api/jobs/:id`（仅终态）、`POST /api/jobs/cleanup`（按时间/状态/保留最新 N 个清理）；CLI `jobs` / `job` / `jobs-cleanup`。
- **任务 API**：`POST /api/jobs` 支持 `type: validate`（scope/days/ids/workers/timeoutMs/scriptProbe/idempotencyKey）与 `type: apply_merge`（groups/validate/timeoutMs/idempotencyKey），返回 202 + `job` 与 `Location`；幂等键重放返回 200 + 原任务（`deduped:true`）。处理顺序固定为「幂等键查询 → 活动任务冲突检查 → 创建/返回」，因此网络重试即使发生在原任务仍在运行时也能取回原任务而不是 409；同键不同任务类型返回 409 `IDEMPOTENCY_CONFLICT`，并发竞争由唯一幂等索引兜底。

---

## 七、统一 API 规范

### 7.1 响应契约（保留旧前端兼容字段）

成功（`200`/`202`）：
```json
{
  "success": true,
  "code": 0,
  "data": { "…": "业务数据" },
  "meta": { "request_id": "…", "api_version": "1", "timestamp": "…", "duration_ms": 1 },
  "…旧版顶层业务字段（items / stats / groups / result / prompt …）": "兼容保留"
}
```
失败：
```json
{
  "success": false,
  "code": 400,
  "message": "错误说明",
  "error": { "code": "VALIDATION_ERROR", "message": "错误说明", "details": null },
  "meta": { "request_id": "…", "api_version": "1", "timestamp": "…" }
}
```
- 访问日志：`[web] METHOD PATH STATUS 耗时ms request_id=…`；响应头 `X-Request-Id` 与 `meta.request_id` 一致（支持传入合法 `X-Request-Id`）。
- 路由兼容：旧 `/api/*` 不变；新增 `/api/v1/*` 前缀别名（被重写映射到 `/api/*`）。
- 请求体限制 2MB，超限 `413 REQUEST_TOO_LARGE`；非法 JSON `400 INVALID_JSON`；非对象 `400 INVALID_BODY`；未知路由 `404 NOT_FOUND`；非法方法 `405 METHOD_NOT_ALLOWED`；参数错误 `400 VALIDATION_ERROR` / `BAD_REQUEST`；资源冲突 `409 BUSY / JOB_ACTIVE`。
- 脱敏 fail-closed 保留：成功响应仍执行明文密钥断言（单条源读取按原规则允许公开规则 token 模板）。
- 分页：`GET /api/library?page=&pageSize=` 时返回 `data.pagination = {page,page_size,total,pages}` 与 `items`；**未传分页参数时保持旧行为返回全部**。

### 7.2 新增/扩展接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/meta` | 当前 schema 版本与迁移记录、运行库路径、种子库路径、备份目录、功能列表 |
| GET | `/api/library?page=&pageSize=` | 兼容旧列表 + 可选分页 |
| POST | `/api/jobs` | 创建持久化任务（validate / apply_merge），支持幂等键 |
| GET | `/api/jobs`、`/api/jobs/:id` | 任务历史列表、任务详情（含任务项） |
| POST | `/api/jobs/:id/cancel`、`/api/jobs/:id/retry` | 取消任务、重试失败/取消任务 |
| DELETE | `/api/jobs/:id` | 删除终态任务（活动任务 409） |
| POST | `/api/jobs/cleanup` | 清理历史任务 |
| GET/POST | `/api/backup` | 备份列表 / 手动创建原生备份 |
| POST | `/api/backup/periodic`、`/api/backup/verify`、`/api/backup/prune`、`/api/backup/restore` | 周期备份、校验、保留清理、一键恢复（需 `confirm:true`） |

旧接口（`/api/extract`、`/api/validate`、`/api/prompt`、`/api/evidence*`、`/api/library/*`）路径与响应字段全部保留；`/api/library/validate` 与 `/api/library/apply-merge` 内部改走持久化任务并等待完成后返回原结构，`/api/library/validate/stop` 取消当前活动校验/合并任务，`/api/library/validate/status` 返回原进度字段（`running/total/completed/successful/failed/stopped/active/last_item/recent`）。

---

## 八、性能优化

- 迁移 003 为列表筛选/排序、任务状态查询、任务项恢复、备份历史添加索引。
- 列表支持数据库层 `LIMIT/OFFSET` 分页（`listPage` + `countList`），避免一次性加载/序列化 682+ 行；导出仍按需全量。
- 批量校验/合并的网络 I/O 在事务外并发执行（任务项 workers / 根域限频不变），数据库仅在每项收尾短暂事务，减少锁占用；避免长事务阻塞 Web 列表/备份。
- SQLite WAL + `busy_timeout` + 写事务 `BEGIN IMMEDIATE` + 忙重试；关闭时 checkpoint；批量导入单事务减少提交次数。
- 未引入 Redis / PostgreSQL / ORM；仍为零额外依赖。

---

## 九、测试与实测结果

执行命令：`npm test`（根目录，MVP + DB + Web 全量离线回归）

| 子包 | 测试数 | 通过 | 失败 | 说明 |
|---|---:|---:|---:|---|
| `tools/mvp` | 53 | 53 | 0 | 含安全 19 项 |
| `tools/db` | 32 | 32 | 0 | 原 17 + 迁移/备份 5 + 事务 4 + 任务 6 |
| `tools/web` | 15 | 15 | 0 | 原 10 + 后端 API/任务/备份 5 |
| **合计** | **100** | **100** | **0** | 实际运行约 55s |

新增自动化覆盖：
- 正常/异常：旧库升级与保序、迁移 checksum 漂移拒绝、迁移前备份失败拒绝、迁移中途失败回滚并停止后续、修复后续跑；合并/批量打标签/客户端合并/批量导入中途失败完整回滚；嵌套 SAVEPOINT；备份/恢复二次确认、损坏备份保护、恢复后校验失败回滚原库；备份保留/周期/自动备份。
- 并发：3 个子进程多连接同时合并同一重复组，最终仅 1 条、无重复/丢失/部分提交，各进程幂等成功。
- 重启：模拟进程崩溃后重新打开库并 `recover()`，仅重跑未完成项、业务写入表无重复；`merged` 中间态只补校验不重复合并；带取消标记遗留任务直接终结；服务重启自动恢复校验任务。
- API：统一信封/错误结构、请求 ID、v1 别名、分页、413/400/404/405、异步任务创建/幂等/取消/重试/删除/清理、**运行中任务幂等重放优先于 409 冲突**、恢复与活动任务互斥、备份创建/校验/二次确认恢复/安全备份/损坏保护/路径穿越拦截/保留清理/周期接口、服务端重启恢复、**恢复失败默认错误日志 + 降级标记 + 503 拒绝新任务**。

---

## 十、兼容性说明

- **旧前端**：未改任何 `tools/web/public/**`；响应保留 `code:0` 与顶层业务字段，`success`/`data`/`meta`/`error` 为新增；既有 10 项 Web 测试全通过。
- **旧 API**：路径与请求参数兼容；`/api/library/validate`、`/api/library/apply-merge` 仍同步返回原结构；`GET /api/library` 未传分页参数仍返回全部记录。
- **规则引擎 / 安全修复**：`tools/mvp` 代码未改动（仅安全分支已合入）；本轮无前端/规则引擎改动。
- **数据**：682 条种子库未改动；旧用户库打开自动迁移并保留数据顺序；运行库与备份在 `.runtime/`（不进 Git）；`BOOKSOURCE_DB` / `BOOKSOURCE_BACKUP_DIR` 可继续指定路径。
- **CLI**：原命令全部保留并可用；新增迁移/备份/任务查询命令。自动备份日志/临时文件在运行库目录。

---

## 十一、剩余风险与后续建议

1. **单进程任务调度假设**：JobManager 的 `active` 锁与 `recover()` 按单进程设计；同一运行库若同时启动多个 Web 进程，可能重复认领同一遗留任务。当前保持单实例部署（仅 `127.0.0.1`）；后续如需多实例，应加数据库级租约/`worker_id` 行锁。
2. **自动重试未启用**：`max_attempts` 已持久化，但目前只提供手动 `retry`，没有失败项自动重试；可按需要扩展。
3. **周期备份为拉取式 API**：`/api/backup/periodic` 需外部定时器/CLI 调用，未内置守护定时线程。
4. **同步旧接口等待任务完成**：旧 `/api/library/validate` 与 `/api/library/apply-merge` 为兼容同步 await 任务结束，超长批量请求会占用一个 HTTP 连接；新异步调用方建议使用 `POST /api/jobs` 轮询/查询。
5. **备份本地存储**：备份文件位于本地备份目录，未做异地/加密；恢复期间不应有外部进程直接操作 SQLite 文件。
6. **任务项结果体积**：`apply_merge` 的 `merged` 中间态会保存合并结果书源 JSON 到 `job_items.result_json` 以便崩溃恢复幂等；单条体积正常，但大批量合并后需注意历史清理。
7. **CLI 任务取消/重试**：CLI 仅提供任务列表/详情/清理；取消/重试请通过 Web API（避免跨进程直接改运行中任务状态）。
8. **单实例约束下与安全修复的关系**：`nobody` 沙箱、SSRF 防护等安全边界来自已合并的 PR #1；本轮未降低其约束，且 Web 新 API 同样经过统一异常处理与 2MB 请求体限制。
