# Regenerates the local development TLS material for HexRush.
#
# Outputs:
#   backend/certs/snowrush-local-ca.crt        public root CA (share/install on the phone)
#   backend/src/main/resources/static/snowrush-local-ca.crt (download shortcut)
#   backend/src/main/resources/keystore.p12    server key + certificate chain (password: changeit)
#
# The CA private key stays in backend/certs/local-ca.key and is git-ignored.
# Requires OpenSSL 3 in PATH. Run from any directory:
#   pwsh -File F:\snow\SnowRush\backend\scripts\setup-https.ps1
param(
    [string]$LanIp = '',
    [string]$Password = 'changeit'
)
$ErrorActionPreference = 'Stop'
$opensslCommand = Get-Command openssl -ErrorAction SilentlyContinue
if (-not $opensslCommand) { throw '未找到 openssl，请先安装 OpenSSL 3 并加入 PATH。' }
$openssl = $opensslCommand.Source
$backend = Split-Path -Parent $PSScriptRoot
$certDir = Join-Path $backend 'certs'
$resources = Join-Path $backend 'src\main\resources'
New-Item -ItemType Directory -Force -Path $certDir | Out-Null

if (-not $LanIp) {
    # Prefer the interface that currently carries the default route. When the PC
    # joins a phone hotspot, Wi-Fi/DHCP is the reachable path while a disconnected
    # Ethernet/virtual adapter can still appear earlier in NetworkInterface order.
    # Proxy/VPN TUN adapters (Clash/Mihomo/Wintun etc.) often own the lowest-metric
    # default route and use benchmark IPs such as 198.18.0.1; they are not reachable
    # by the phone and must never be written into the LAN certificate.
    $virtualPattern = '(?i)mihomo|clash|sing-box|v2ray|wintun|wireguard|tailscale|zerotier|openvpn|tun|tap|vpn|loopback|meta'
    $privateIpv4 = '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'
    $defaultRoute = Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
        Where-Object { $_.InterfaceAlias -notmatch $virtualPattern } |
        Sort-Object @{ Expression = { [int]$_.RouteMetric + [int]$_.InterfaceMetric } } |
        Select-Object -First 1
    if ($defaultRoute) {
        $preferred = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $defaultRoute.ifIndex -ErrorAction SilentlyContinue |
            Where-Object { $_.AddressState -eq 'Preferred' -and $_.IPAddress -match $privateIpv4 } |
            Select-Object -First 1
        if ($preferred) { $LanIp = $preferred.IPAddress }
    }
    if (-not $LanIp) {
        $candidates = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
            Where-Object { $_.AddressState -eq 'Preferred' -and $_.InterfaceAlias -notmatch $virtualPattern -and $_.IPAddress -match $privateIpv4 }
        if ($candidates) { $LanIp = ($candidates | Select-Object -First 1).IPAddress }
    }
    if (-not $LanIp) { throw '未自动识别局域网 IPv4，请传 -LanIp 192.168.x.x。' }
}
if ($LanIp -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { throw "无效的 IPv4: $LanIp" }
$hostName = $env:COMPUTERNAME
$caKey = Join-Path $certDir 'local-ca.key'
$caCrt = Join-Path $certDir 'snowrush-local-ca.crt'
$caSerial = Join-Path $certDir 'local-ca.srl'
$serverKey = Join-Path $certDir 'server.key'
$serverCsr = Join-Path $certDir 'server.csr'
$serverCrt = Join-Path $certDir 'server.crt'
$serverExt = Join-Path $certDir 'server.ext'
$p12 = Join-Path $resources 'keystore.p12'

# Miniconda's OpenSSL on Windows has no compiled-in config path; supply a tiny one.
$conf = Join-Path $env:TEMP 'hexrush-openssl.cnf'
@(
    '[req]'
    'distinguished_name = req_dn'
    'x509_extensions = v3_ca'
    'prompt = no'
    '[req_dn]'
    'C = CN'
    'O = HexRush Local'
    'CN = HexRush Local Dev CA'
    '[v3_ca]'
    'basicConstraints = critical,CA:TRUE,pathlen:0'
    'keyUsage = critical,keyCertSign,cRLSign'
    'subjectKeyIdentifier = hash'
) -join "`n" | Set-Content -Path $conf -Encoding ascii
$env:OPENSSL_CONF = $conf

if (-not (Test-Path $caKey)) {
    & $openssl genrsa -out $caKey 2048 2>$null
    if ($LASTEXITCODE -ne 0) { throw '生成 CA 私钥失败' }
    Remove-Item $caCrt -Force -ErrorAction SilentlyContinue
}
if (-not (Test-Path $caCrt)) {
    & $openssl req -x509 -new -key $caKey -sha256 -days 3650 -out $caCrt -config $conf
    if ($LASTEXITCODE -ne 0) { throw '生成 CA 证书失败' }
}

& $openssl genrsa -out $serverKey 2048 2>$null
if ($LASTEXITCODE -ne 0) { throw '生成服务器私钥失败' }
& $openssl req -new -key $serverKey -out $serverCsr -subj "/C=CN/O=HexRush Local/CN=$LanIp" -config $conf
if ($LASTEXITCODE -ne 0) { throw '生成服务器 CSR 失败' }
@(
    'basicConstraints=critical,CA:FALSE'
    'keyUsage=critical,digitalSignature,keyEncipherment'
    'extendedKeyUsage=serverAuth'
    'subjectAltName=@alt_names'
    '[alt_names]'
    'DNS.1=localhost'
    "DNS.2=$hostName"
    'IP.1=127.0.0.1'
    "IP.2=$LanIp"
) -join "`n" | Set-Content -Path $serverExt -Encoding ascii
& $openssl x509 -req -in $serverCsr -CA $caCrt -CAkey $caKey -CAcreateserial -CAserial $caSerial -out $serverCrt -days 825 -sha256 -extfile $serverExt
if ($LASTEXITCODE -ne 0) { throw 'CA 签发服务器证书失败' }
& $openssl pkcs12 -export -out $p12 -inkey $serverKey -in $serverCrt -certfile $caCrt -name snowrush -passout "pass:$Password"
if ($LASTEXITCODE -ne 0) { throw '导出 PKCS12 keystore 失败' }
Copy-Item $caCrt (Join-Path $resources 'static\snowrush-local-ca.crt') -Force

Write-Host "已为 $hostName / $LanIp 生成 HTTPS 证书："
Write-Host "  $p12"
Write-Host "  $caCrt"
Write-Host ''
Write-Host 'PC 信任（当前用户，无需管理员，可能出现安全确认框请点“是”）：'
Write-Host "  certutil -user -addstore -f Root `"$caCrt`""
Write-Host '手机仍需安装/信任 snowrush-local-ca.crt 后再打开 HTTPS；仅点证书警告继续访问不保证开放陀螺仪。'
if ($Password -ne 'changeit') {
    Write-Host '注意：自定义密码时启动前设置 SSL_KEYSTORE_PASSWORD 和 GATEWAY_SSL_PASSWORD。'
}
