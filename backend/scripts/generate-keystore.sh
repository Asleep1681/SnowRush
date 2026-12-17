#!/usr/bin/env bash
# 生成自签名证书 keystore.p12（mkcert 不可用时的兜底方案）
# 用法：bash scripts/generate-keystore.sh [输出路径]
set -euo pipefail

OUT="${1:-src/main/resources/keystore.p12}"
PASS="${2:-changeit}"

if command -v keytool >/dev/null 2>&1; then
  keytool -genkeypair \
    -alias snowrush \
    -keyalg RSA -keysize 2048 -validity 365 \
    -dname "CN=snowrush, OU=dev, O=SnowRush, L=Beijing, ST=Beijing, C=CN" \
    -keystore "$OUT" -storetype PKCS12 -storepass "$PASS" -keypass "$PASS"
  echo "已生成 $OUT（密码 $PASS）"
else
  echo "错误：未找到 keytool，请先安装 JDK" >&2
  exit 1
fi

cat <<'EOF'

浏览器信任步骤（PC 与手机都要做）：
1. 用浏览器打开 https://<PC-IP>:8443/ ，点击地址栏警告 →「高级」→「继续前往」。
2. 或把证书导入系统信任库：
   - Windows: certmgr → 受信任的根证书颁发机构 → 导入导出的 .cer
   - macOS:   sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain cert.pem
   - Android: 设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书
   - iPhone:  描述文件需在「设置 → 通用 → VPN 与设备管理」中安装并信任
提示：更省事的做法是使用 mkcert 生成本地 CA 并安装到设备。
EOF
