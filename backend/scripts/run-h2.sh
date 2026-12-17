#!/usr/bin/env bash
# 无 MySQL 环境一键启动（H2 文件模式，数据持久化在 backend/data/）
# 用法：bash scripts/run-h2.sh [--dev]（--dev 走 HTTP 8080 + 明文 WS）
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--dev" ]; then
  PROFILES="h2,dev"
else
  PROFILES="h2"
fi

echo "以 profile [$PROFILES] 启动（H2 文件模式）..."
mvn spring-boot:run -Dspring-boot.run.profiles="$PROFILES"
