# KU Sources — P0 安全审计与修复报告

- **基准分支 / 版本**：`main` @ `b47af5c`（2026-12-28）
- **修复分支**：`security/p0-ssrf-sandbox`（验收通过后经 Pull Request 合并至 `main`）
- **审计角色**：高级应用安全工程师（实际审计 + 代码修复 + 自动化测试 + 验证）
- **审计范围**：`tools/mvp/src/fetch.js`、`jsSandbox.js`、`scriptHttpWorker.js`、`check.js`、`tools/web/server.js` 及相关测试；以当前 main 源码为准。

---

## 一、威胁模型

| 要素 | 内容 |
|---|---|
| **攻击者** | 恶意或被入侵的书源站点（能通过 HTTP 响应、302 Location、DNS、正文 HTML/JSON 控制输入）；能诱导工具校验特定书源 JSON 的本地用户/自动化流程 |
| **受保护资产** | 本机文件系统（`/root`、`/workspace`、SQLite 源库、凭据文件）、本机/内网服务（127.0.0.1:8765 Web 管理端、数据库、SSH）、云元数据凭证（169.254.169.254 / fd00:ec2::254 / 100.100.100.200）、宿主机环境变量（PAT / GitHub Token / 会话密钥）、进程内存与 CPU/内存资源 |
| **信任边界** | ① 书源 JSON / 网页响应 → 校验引擎（不可信）<br>② 书源 JS 规则 → VM 沙箱（不可信）<br>③ 脚本 HTTP 出口 → 本机网络（受控白名单）<br>④ Web 本机服务 → 源库（仅 loopback 监听） |
| **攻击面** | 普通 HTTP 抓取（`fetch.js`）、脚本实测 HTTP（`scriptHttpWorker.js`）、`@js:` / `<js>` 规则求值（`jsSandbox.js`）、Web `/api/extract` 与 `/api/validate` 入口 |

### 审计发现（基准版本）

| # | 级别 | 文件 | 问题 |
|---|---|---|---|
| F-01 | **P0 严重** | `fetch.js:64` | `fetch(..., { redirect: 'follow' })` 对整个重定向链不做任何复核；书源站点可 302 到 `http://169.254.169.254/latest/meta-data/...` 或 `http://127.0.0.1:8765/api/library/delete`，造成凭据窃取或本机管理接口越权 |
| F-02 | **P0 严重** | `fetch.js` | 无协议白名单、无 DNS 解析校验、无 DNS Rebinding 防护；校验与连接之间域名可重解析到内网 IP |
| F-03 | **P0 严重** | `fetch.js:68` | `await resp.arrayBuffer()` 全量读入内存后再截取 2MB；超大响应 / gzip 炸弹可导致宿主进程 OOM；`clearTimeout` 在 `fetch()` 返回后执行，响应体读取阶段无超时保护 |
| F-04 | **P0 严重** | `scriptHttpWorker.js:12-45` | 自研 `isPrivateIp` 遗漏 IPv4-mapped 十六进制形式（`::ffff:7f00:1`）、IPv4-compatible（`::127.0.0.1`）、6to4/NAT64、保留段；`assertPublicUrl` 用 `dns.lookup` 后 `fetch` 重新解析，存在 TOCTOU / DNS Rebinding；且未覆盖重定向复核 |
| F-05 | **P0 严重** | `jsSandbox.js:325` | 脚本在**宿主进程内** `node:vm` 执行且暴露 `Buffer` 等宿主对象；`vm` 不是安全边界，逃逸后可读取宿主环境变量、源库与凭据；`NET_MARKERS`/`UNCONTROLLED_NET_RE` 黑名单可被绕过 |
| F-06 | **P0 高** | `jsSandbox.js:372` | `makeSyncHttp` 用 `execFileSync(process.execPath, [workerPath, JSON.stringify(opts)])`：参数进入命令行（凭据泄露）、继承完整 `process.env`、无独立低权限身份与文件系统/CPU/内存限制 |
| F-07 | **P1 中** | `jsSandbox.js` | VM 无内存/输出大小硬限制，死循环与分配型脚本可耗尽宿主资源；同步 `execFileSync` 在 Web 服务中阻塞事件循环 |
| F-08 | **P1 中** | `tools/web/server.js` | Web 层本身不直接发网络请求，所有出口经 `extractFromInput`/`checkSource`；`/api/library/validate` 不向调用方暴露 `allowPrivate`，审计确认无独立新增 SSRF 入口。`/api/evidence` 调用本地 Python CLI，属其他角色模块，本次未改动 |

---

## 二、P0 修复实现

### 2.1 统一 URL 安全校验（`tools/mvp/src/urlGuard.js`，新增）

- **协议白名单**：仅 `http:` / `https:`，拒绝 `file:` / `gopher:` / `ftp:` / `data:` / `javascript:`。
- **IP 覆盖**：IPv4 拒绝 `0/8`、`10/8`、`100.64/10`、`127/8`、`169.254/16`、`172.16/12`、`192.0.0/24`、`192.0.2/24`、`192.168/16`、`198.18/15`、`198.51.100/24`、`203.0.113/24`、`224/4`、`240/4`；IPv6 展开为 8 组后拒绝 `::`、`::1`、`::ffff:0:0/96`、`::/96` 兼容地址（含 `::ffff:7f00:1`、`::127.0.0.1`）、`fc00::/7`、`fe80::/10`、`fec0::/10`、`ff00::/8`、`2001:db8::/32`、`2001::/32`、6to4/NAT64 内嵌私网 IPv4、带 zone id 地址。
- **主机名**：拒绝 `localhost`、`*.localhost`、`*.local`、`*.internal`、`*.lan`、`*.home.arpa`、`*.localdomain`、`*.invalid`、`*.test`、单标签主机名及模糊数字 IP（`2130706433`、`0x7f000001`）。
- **云元数据永不放行**：`169.254.169.254`、`169.254.170.2`、`100.100.100.200`、`fd00:ec2::254`（含展开/映射形式）、`metadata.google.internal` 等，即使 `allowPrivate=true` 也拒绝。
- **DNS Rebinding 防护**：`resolvePinnedUrl` 预解析并校验**全部** A/AAAA 记录，返回锁定地址集；`makePinnedLookup` 注入 `http(s).request` 的 `lookup`，连接阶段不再重新解析，杜绝校验与连接间地址变化。
- **allowPrivate 收敛**：`allowPrivate=true` 仅用于本机测试/受信任调用，且**只放行 IPv4 127.0.0.0/8**（含域名解析结果），不放行其它私网、IPv6 回环或元数据；生产默认 false，显式 `allowPrivate:false` 覆盖环境变量。

### 2.2 响应体流式大小限制（`tools/mvp/src/fetch.js`，重写网络层）

- 由 `node:http`/`node:https` + `pinnedLookup` 替代 `fetch(redirect:'follow')`；**每次重定向**（上限 5 次）重新执行 `resolvePinnedUrl`，跨源跳转剥离 `Authorization`/`Cookie`/`Proxy-Authorization`。
- 总超时覆盖 DNS、重定向与响应体读取；外部 `AbortSignal` 正确 reject 并销毁请求（修复 abort 后 Promise 悬挂问题）。
- 流式读取：`Content-Length` 有效声明 > `maxBytes`（默认 2MB）立即拒收；声明缺失/非法/伪造由实际字节流控兜底。累计**压缩输入**与**解压后**字节，任一超限立即 `destroy()` req/resp/解压流并取消剩余响应流，返回 `truncated: true`。支持 gzip / deflate / br，解压失败退回原始字节且不突破上限。
- 异常/取消路径统一释放 timer、signal 监听、请求与解压流。

### 2.3 普通与脚本 HTTP 一致策略（`tools/mvp/src/scriptHttpWorker.js`）

- 删除自研 `isPrivateIp`/`assertPublicUrl`，完全复用 `fetch.js` + `urlGuard.js`。
- payload 改由 **stdin** 传入（上限 64KB），不再进入命令行；worker 使用最小 env（`PATH` 仅）与权限模型运行。

### 2.4 独立低权限沙箱（`sandboxProcess.js` / `sandboxWorker.js` / `jsRuntimeCore.js` / `jsSandbox.js`）

- **执行核心迁移**：原 `jsSandbox.js` 脚本求值逻辑原样迁入 `jsRuntimeCore.js`（`runJsCore`），不重写规则引擎业务逻辑；新增 `sharedVars` 快照序列化以跨进程保持 `java.put/get` 状态。
- **进程隔离**（`sandboxProcess.js`）：
  - 以 `nobody`（uid/gid 65534）降权运行；宿主 node 位于 `/root` 等 world 不可执行路径时，自动复制一份到 `/tmp/ku-sandbox-runtime/` 以 0755 复用。非 root 环境无法降权时**明确标记 `isolation.degraded=true` 并写出诊断事件**，不静默声称安全完成。
  - 最小环境变量：仅 `PATH=/usr/bin:/bin`，不继承宿主凭据与 `KU_ALLOW_PRIVATE`。
  - 独立空 cwd `/tmp/ku-sandbox-cwd`；Node 权限模型 `--experimental-permission --allow-fs-read=<runtime>,<tools/mvp>`（仅放行沙箱运行时与 mvp 依赖目录，不含 `.git`、`tools/db` 源库与其他目录），默认禁止文件系统写入与越权读取。
  - `ulimit -t <CPU秒> -f 1024 -n 128 -s 4096` + `--max-old-space-size=64` + 墙钟超时 + stdout `maxBuffer=256KB` + payload 256KB 上限。
  - `--no-experimental-fetch` + `--frozen-intrinsics` + `--disallow-code-generation-from-strings`；VM 上下文仅暴露 Legado 白名单 API，不暴露 `process`/`require`/`fetch`；`codeGeneration: { strings:false, wasm:false }`。**自查加固**：发现宿主注入的函数/构造器（如 `java.log.constructor`、`String.constructor`，以及实测模式的 `Buffer.constructor`、`java.ajax.constructor`、`source.getString.constructor`、`cache.get.constructor`）可绕过上下文拿到宿主 `process`，已通过进程级禁用字符串生成代码彻底阻断，并补充 3 项回归测试；`Buffer` 仅在脚本实测模式作为受控 API 注入，构造器逃逸同样被阻断。
  - 网络仅经受控 `java.ajax` → `makeSyncHttp` → `scriptHttpWorker` → `urlGuard` 白名单策略；worker 子进程同样在 `--permission` 下运行。
- **非阻塞适配**：新增 `runJsAsync` 与 `check.js` 异步路径（仅加 `async`/`await`，不改规则业务），避免同步进程启动阻塞 Web 事件循环、停止校验与进度轮询；`runJs` 同步签名保留兼容。
- **兼容降级透明化**：仅当调用方显式注入自定义 `syncHttp`（受信宿主/本地测试 mock，无法跨进程传递）时走同进程受控 VM，并写入 `sandbox_compat` 诊断事件；绝不静默标记隔离完成。
- **清晰诊断**：超时 `JS_SANDBOX_TIMEOUT`、资源超限 `JS_SANDBOX_RESOURCE_LIMIT`、输出超限 `JS_SANDBOX_OUTPUT_LIMIT`、隔离失败 `JS_SANDBOX_ISOLATION_ERROR`，软失败不自动禁用书源。

---

## 三、跨模块接口变更（已明确并实施）

| 模块 | 变更 |
|---|---|
| `urlGuard.js` | **新增**：`isPublicIp`、`isMetadataAddress`、`assertSafeUrl`、`resolvePinnedUrl`、`makePinnedLookup`、`redactUrl` |
| `fetch.js` | `httpRequest(url, opts)` 新增可选 `allowPrivate`、`maxBytes`、`maxRedirects`；返回值新增 `redirectCount`，其余字段与 `httpGet`/`decodeBuffer`/`MIN_HOST_INTERVAL_MS` 不变；额外导出 `MAX_BYTES` |
| `scriptHttpWorker.js` | 入参从 `argv[2]` 改为 **stdin JSON**；输出字段不变；删除自有 IP 判定 |
| `jsSandbox.js` | 新增 `runJsAsync` 导出；`runJs` 签名与返回结构不变，新增 `isolation` 元数据与 `sharedVars` 跨进程状态同步 |
| `jsRuntimeCore.js` | **新增**：原 `runJs` 核心逻辑无损迁移为 `runJsCore`；返回值附加 `sharedVars` 快照 |
| `check.js` | 仅将 `runJs` 调用改为 `await runJsAsync`；`extractFirstBookFromJson`、`evalField`、`extractFirstBook` 变为 `async`（仓库内无其他调用者）；业务逻辑零改动 |
| `package.json`（mvp / web） | `test` 脚本设置 `KU_ALLOW_PRIVATE=1`，仅让本地 mock 站点测试通过；生产默认不设置 |
| `tools/web/server.js` | **未改动**（审计确认 Web 层无独立 SSRF 入口，不向 API 暴露 `allowPrivate`） |
| 前端 UI / DB Schema | **未改动** |

---

## 四、修改文件清单

**新增（5）**
- `tools/mvp/src/urlGuard.js`
- `tools/mvp/src/sandboxProcess.js`
- `tools/mvp/src/sandboxWorker.js`
- `tools/mvp/src/jsRuntimeCore.js`
- `tools/mvp/test/security.test.js`

**修改（8）**
- `tools/mvp/src/fetch.js`
- `tools/mvp/src/scriptHttpWorker.js`
- `tools/mvp/src/jsSandbox.js`
- `tools/mvp/src/check.js`
- `tools/mvp/test/scriptProbe.test.js`（`allowPrivate: false` 显式覆盖测试环境变量）
- `tools/mvp/package.json`
- `tools/web/package.json`
- `docs/security/P0-SECURITY-AUDIT.md`（本报告）

---

## 五、自动化测试与全量结果

新增 `tools/mvp/test/security.test.js`，**19 项**安全测试覆盖全部要求（含自查补充的默认策略与宿主构造器逃逸回归）：

| 要求 | 测试 |
|---|---|
| 恶意重定向 | `P0 恶意重定向：每次跳转重新校验并拒绝元数据、IPv6 回环与非 HTTP 协议` |
| 私网和回环 | `P0 私网与回环地址访问默认拒绝` |
| IPv6 绕过 | `P0 IPv6 地址绕过全面拒绝` |
| DNS 解析变化 | `P0 DNS 解析变化（Rebinding）：锁定首次地址，拒绝混合/后续私网解析` |
| 超大响应体 | `P0 超大响应体：流式截止并销毁连接` |
| 错误 Content-Length | `P0 错误 Content-Length：过大声明立即拒收，伪造过小声明由流控兜底，非法值忽略` |
| 解压放大 | `P0 解压后大小限制：gzip 炸弹按解压后字节截止` |
| 脚本超时 | `P0 脚本超时：死循环被隔离进程终止` |
| 脚本资源消耗 | `P0 脚本资源消耗：内存/CPU 超限被隔离进程阻断` |
| 文件系统越权 | `P0 文件系统越权` + `P0 脚本实测模式同样不暴露 process/require/fs` |
| 环境变量泄漏 | `P0 环境变量泄漏` + 探针模式逃逸用例 |
| 网络访问越权 | `P0 网络访问越权：默认禁网；脚本实测仅允许受控白名单 HTTP` |
| 隔离有效性与非阻塞 | `P0 沙箱隔离：以 nobody 降权运行且未降级`、`P0 异步隔离路径不阻塞宿主事件循环` |
| 自查加固回归 | `P0 默认安全策略：未设置开关时拒绝私网，环境开关也只放行 IPv4 回环且仍拒绝元数据`、`P0 宿主注入的函数/构造器不可逃逸到 process（默认模式）`、`P0 脚本实测模式宿主对象（Buffer/java/source/cache）构造器逃逸同样被阻断` |

**全量测试结果**（`npm test`，最终提交前执行）：

| 子包 | 测试数 | 通过 | 失败 |
|---|---|---|---|
| `tools/mvp` | 53（原 34 + 安全 19） | 53 | 0 |
| `tools/db` | 17 | 17 | 0 |
| `tools/web` | 10 | 10 | 0 |
| **合计** | **80** | **80** | **0** |

---

## 六、兼容性影响说明

1. **书源规则兼容性**：保留全部 86 字段契约、Rhino 解构箭头、IIFE/尾表达式返回、`java.put/get`、`org.jsoup.Jsoup`、`source`/`cookie`/`cache`、JSONPath、`<,A>` 分页与 5 探测词换词逻辑；MVP / DB / Web 原 61 项测试全通过，682 条源库未改动。
2. **正常站点抓取**：公网 HTTP/HTTPS 不受影响；单次合法重定向可正常跟随；响应体 ≤2MB 时行为一致，超出时改为立即截断（旧实现是读完 2MB 后截断，但伴随无限读入风险）。
3. **本地开发/测试**：因生产默认拒绝私网，本地 mock 站点需显式 `allowPrivate:true` 或测试环境 `KU_ALLOW_PRIVATE=1`；该开关只对普通 HTTP 与脚本 HTTP 统一生效，且仍拒绝云元数据地址。
4. **性能与并发**：`checkSource` 已改为异步隔离进程调度，Web 批量校验不再阻塞事件循环；单条脚本隔离进程约 150ms 启动开销，全量测试耗时与基准基本一致（约 57s）。
5. **诊断变化**：脚本超时/资源超限返回明确 `errorKind`，仍按软失败 `REVIEW` 处理，不自动禁用书源。

---

## 七、剩余风险（诚实披露，未标记为已解决）

1. **无内核级沙箱**：当前隔离依赖 `nobody` 降权 + Node 权限模型 + `ulimit` + `node:vm`，**未使用 seccomp / chroot / 网络 namespace / cgroup v2**。为兼容脚本实测的同步 `java.ajax`，沙箱进程携带 `--allow-child-process`；若攻击者成功逃逸 `node:vm` 并拿到宿主 `process`，在 `nobody` 权限与只读文件系统下仍可能启动子进程尝试直连公网或消耗资源。建议在生产部署层叠加容器网络策略（默认拒绝出网，仅允许受控代理）与 cgroup 限额。**本项不得视为已完成内核级隔离。**
2. **只读文件系统白名单**：`--allow-fs-read` 需放行 `tools/mvp` 目录以加载 `cheerio` 等依赖；逃逸后理论上可读取该目录内世界可读文件（已不再放行仓库根、`.git` 与 `tools/db` 源库）。
3. **DNS Rebinding 残余窗口**：锁定 IP 杜绝了连接阶段重解析，但 `resolvePinnedUrl` 到 `http(s).request` 之间仍存在理论 DNS 变化窗口（所解析地址已校验，无法变成私网；仅影响合法目标可用性）。
4. **压缩流边界**：gzip/deflate/br 解压错误时退回原始字节以兼容非标准服务器；若攻击者构造特殊压缩流，仍受压缩输入 2MB 与解压输出 2MB 双重上限约束。
5. **Web `/api/evidence` 本地 Python CLI**：不在本次 JS 沙箱范围内，仍由 `server.js` 以宿主权限 spawn，建议纳入后续审计（其他角色模块，本次未改动）。
6. **非 root 部署降权不可用**：若以普通用户启动 Web 服务，无法 `setuid` 到 nobody；此时 `isolation.degraded=true` 并写出诊断事件，隔离强度低于本环境（root 启动）。

---

## 八、集成审核建议

- 审核分支 `security/p0-ssrf-sandbox`，重点复核 `urlGuard.js` 的 IPv6 展开与 `allowPrivate` 收敛、`fetch.js` 的流控与 resource cleanup、`sandboxProcess.js` 的权限模型与 `--allow-child-process` 权衡。
- 建议在合并前于目标生产环境验证 `nobody` 降权、Node 权限模型与容器网络策略叠加效果；如需内核级隔离，应另立 P1 任务引入 seccomp / 网络 namespace。
- 验收通过后由 PR 合并至 `main`，后续后端升级从更新后的 `main` 重新拉分支。
