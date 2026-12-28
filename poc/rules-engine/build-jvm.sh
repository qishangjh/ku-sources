#!/usr/bin/env bash
# 构建独立的 JVM POC fat jar（不参与根项目 npm 依赖与生产构建）。
set -euo pipefail
cd "$(dirname "$0")/jvm"

if ! command -v java >/dev/null 2>&1; then
  echo "缺少 java：需要 JDK 17+（当前 POC 在 OpenJDK 20 实测）" >&2
  exit 1
fi
if ! command -v mvn >/dev/null 2>&1; then
  echo "缺少 mvn：需要 Maven 3.8+ 来构建 POC jar" >&2
  exit 1
fi

mvn -q -DskipTests package

JAR="target/rules-engine-poc.jar"
if [ ! -f "$JAR" ]; then
  echo "构建失败：未生成 $JAR" >&2
  exit 1
fi
echo "构建成功：$(pwd)/$JAR"
java -version 2>&1 | head -n 1
