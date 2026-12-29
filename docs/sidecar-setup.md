# 可选第二引擎对照（sidecar）接入说明

> Phase 4 · 只读诊断增强，不接管 `ENABLE` 门禁，不写入 `sources/*.json`、`reports/**`、`library.sqlite`（ADR-06）。

## 1. 定位

40 条真实源双引擎对照实测（《双引擎对照质量报告》）：

- 本项目单引擎真实命中 **13/40（32.5%）**，FanhuaAwA `reader-core` **21/40（52.5%）**，并集 **24/40（60.0%）**。
- 增益主要来自 `java.*`（23 条中 9→13）与 `header`（16 条中 3→6）。
- 但 FanhuaAwA 有 **15/40（37.5%）空结果假阳性**（`passed` 但 `sample_count=0`），因此**绝不能接管 ENABLE 门禁**。

## 2. 默认状态

未安装二进制时，系统优雅降级：`/api/debug/compare` 返回 `secondary.available=false`，主流程与 `npm test` 完全不受影响，调试台提示「对照引擎未安装」。

## 3. 接入契约

设置 `KU_FANHUA_BIN` 指向一个可执行 CLI（或将二进制放在 `tools/sidecar/bin/legado-reader`）。CLI 接收**单个参数**：临时目录中的单条 Legado JSON 书源文件路径；向 stdout 输出**一行 JSON**：

```json
{"status":"passed","sample_count":5,"output_preview":"命中首条书「…」","elapsed_ms":1234}
```

判定规则（与 `tools/sidecar/fanhua-adapter.js` 一致）：

- 仅当 `status === "passed"` **且** `sample_count > 0` 才计为真实命中；
- 超时（默认 10s）或非法输出一律降级为 `real_hit=false`；
- 适配层只把源 JSON 写入系统临时目录，调用结束即删除；不发网络请求、不写仓库文件；
- `/api/debug/compare` 恒返回 `saved_to_library: false`、`enable_written: false`；`secondary_evidence_only=true` 仅作为修复排序与诊断提示。

## 4. 外部引擎来源（已验证构建路径）

参考 `FanhuaAwA/legado`（MIT）的 `crates/reader-core`，使用 `import_legacy_json_text` + `run_source_tests(file, None, Some("search"), Some(10))` 封装 CLI。本仓库不内置 Rust 工具链与编译产物，由部署方按需构建。

2026-12-29 已在上游源码副本完成 56 行 CLI 封装与 release 构建验证，复现稳定：

| 项 | 实测 |
|---|---|
| 构建 | `cargo build --offline --release -p reader-core --bin ku_sidecar`，耗时 **1m34s**，产物 **8.5MB**（`strip=true` + `opt-level="s"`） |
| 40 条复验 | 主引擎 14/40、第二引擎真实命中 21/40、并集 **26/40（+30.0pp）**；空结果假阳性 **15/40（37.5%）** 与第一轮一致 |
| 耗时 | 40 条 × 双引擎、并发 3 共 86s；第二引擎单条中位 649ms、平均 1.1s、最大 10s（超时上限） |
| 边界 | 二进制不入库、不接管 ENABLE、不写 `sources/`、`reports/**`、`library.sqlite`（ADR-06） |

### 4.1 CLI 参考实现（`crates/reader-core/src/bin/ku_sidecar.rs`）

将以下内容放进上游 `reader-core` crate 的 `src/bin/` 后执行上述构建命令，再用 `KU_FANHUA_BIN=<abs-path>/target/release/ku_sidecar` 启用对照：

```rust
//! 只读 sidecar CLI：供 ku-sources 的第二引擎对照适配层调用。
//! 参数：临时目录中的单条 Legado JSON 路径 [timeout_secs]
//! stdout：一行 JSON（status / sample_count / output_preview / elapsed_ms / error）
use reader_core::{ReaderCore, ReaderCoreOptions};
use serde_json::{json, Value};
use std::time::Instant;

#[tokio::main(flavor = "multi_thread")]
async fn main() {
    let started = Instant::now();
    let out = run().await.unwrap_or_else(|e| {
        json!({
            "status": "failed",
            "sample_count": 0,
            "output_preview": "",
            "elapsed_ms": started.elapsed().as_millis() as u64,
            "error": e.to_string(),
        })
    });
    println!(
        "{}",
        serde_json::to_string(&out)
            .unwrap_or_else(|_| "{\"status\":\"failed\",\"sample_count\":0}".to_string())
    );
}

async fn run() -> Result<Value, Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("missing source json path")?;
    let timeout = std::env::args()
        .nth(2)
        .and_then(|s| s.parse::<i32>().ok())
        .filter(|t| *t > 0)
        .unwrap_or(10);
    let text = std::fs::read_to_string(&path)?;
    let data_dir = std::env::temp_dir().join(format!("ku-sidecar-core-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&data_dir);
    let core = ReaderCore::new(ReaderCoreOptions::new(&data_dir)).await?;
    let imp = core.import_legacy_json_text(&text, false).await?;
    let file = imp.files.into_iter().next().ok_or("import produced no file")?;
    let steps = core
        .run_source_tests(&file, None, Some("search"), Some(timeout))
        .await?;
    let step = steps
        .as_array()
        .and_then(|a| a.iter().find(|s| s["name"] == "search"))
        .cloned()
        .unwrap_or_else(|| json!({"status": "failed", "sample_count": 0}));
    let _ = std::fs::remove_dir_all(&data_dir);
    Ok(json!({
        "status": step["status"],
        "sample_count": step["sample_count"].as_u64().unwrap_or(0),
        "output_preview": step["output_preview"].as_str().unwrap_or(""),
        "elapsed_ms": step["elapsed_ms"].as_u64().unwrap_or(0),
        "error": step["error"],
    }))
}
```

> 该 CLI 仅在系统临时目录创建按 PID 隔离的 `app_data_dir` 并于结束时删除；输入由适配层先做凭据断言再写入临时目录，全程只读、无仓库写操作。
