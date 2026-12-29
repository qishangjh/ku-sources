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

## 4. 外部引擎来源

参考 `FanhuaAwA/legado`（MIT）的 `crates/reader-core`，使用 `import_legacy_json_text` + `run_source_tests(file, None, Some("search"), Some(10))` 封装 CLI。本仓库不内置 Rust 工具链与编译产物，由部署方按需构建。
