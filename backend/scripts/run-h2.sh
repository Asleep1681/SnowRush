#!/usr/bin/env bash
# 无 MySQL 环境一键启动（H2 文件模式，数据持久化在 backend/data/）
# 默认 HTTPS：https://<host>:8443 + wss://<host>:9443（陀螺仪需要安全上下文）。
# 用法：bash scripts/run-h2.sh（正式演示）或 bash scripts/run-h2.sh --dev（详细日志，同样 HTTPS）
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--dev" ]; then
  PROFILES="h2,dev"
else
  PROFILES="h2"
fi

echo "以 profile [$PROFILES] 启动（H2 + HTTPS/WSS 安全模式）..."
mvn spring-boot:run -Dspring-boot.run.profiles="$PROFILES"
