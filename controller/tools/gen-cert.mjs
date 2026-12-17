#!/usr/bin/env node
/**
 * 生成开发用 HTTPS 证书：controller/certs/dev-cert.pem + dev-key.pem
 *
 * 优先使用 mkcert（推荐：手机安装并信任 mkcert 根 CA 后，Android Chrome / iPhone Safari 都能正常
 * 打开 HTTPS 页面并调用传感器 API）；未安装 mkcert 时回退到 openssl 自签证书（适合桌面本地调试，
 * 手机端需要手动信任或仅用于临时验证，详见 docs/controller-https.md）。
 *
 * 用法（在 controller 目录）：
 *   node tools/gen-cert.mjs                 # 自动收集本机局域网 IPv4 加入证书 SAN
 *   node tools/gen-cert.mjs --ip 192.168.1.50 --host snowline.local
 *   node tools/gen-cert.mjs --out certs     # 输出目录（默认 controller/certs）
 *
 * Windows 说明：PowerShell / CMD 的 PATH 里通常没有 Git 自带的 openssl，本脚本会自动探测
 * `git --exec-path` 推出的 <Git 安装目录>\usr\bin\openssl.exe 以及常见 mkcert 安装位置，
 * 所以在 PowerShell 里直接运行也能工作，不要求预先改 PATH。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = { ips: [], hosts: [], out: 'certs' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) { out.out = argv[++i]; continue; }
    if (a === '--ip' && argv[i + 1]) { out.ips.push(argv[++i]); continue; }
    if (a === '--host' && argv[i + 1]) { out.hosts.push(argv[++i]); continue; }
    if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function lanIPv4() {
  const list = [];
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach((name) => {
    (ifaces[name] || []).forEach((info) => {
      if (info.family === 'IPv4' && !info.internal) list.push(info.address);
    });
  });
  return list;
}

function probe(cmd, args) {
  try {
    // 绝对路径直接执行（避免带空格路径被 shell 拆分）；裸命令名在 Windows 上经 shell 解析（兼容 .exe/.cmd 垫片）
    const useShell = process.platform === 'win32' && !path.isAbsolute(cmd);
    const r = spawnSync(cmd, args, { stdio: 'ignore', shell: useShell });
    return !r.error && r.status === 0;
  } catch (e) {
    return false;
  }
}

/** 从 `git --exec-path`（如 D:/Git/mingw64/libexec/git-core）向上推出 Git 安装根目录 */
function gitRoots() {
  const roots = [];
  try {
    const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', shell: process.platform === 'win32' });
    if (!r.error && r.status === 0 && r.stdout) {
      let p = path.resolve(String(r.stdout).trim());
      for (let i = 0; i < 4; i++) {
        p = path.dirname(p);
        roots.push(p);
      }
    }
  } catch (e) { /* 没有 git 时忽略 */ }
  return roots;
}

/** Windows 上常见的安装位置（PowerShell 的 PATH 通常只含 Git 的 cmd 目录，不含自带的 openssl） */
function winCandidates(name) {
  const env = process.env;
  const list = [];
  const push = (p) => { if (p && list.indexOf(p) === -1) list.push(p); };
  if (name === 'mkcert') {
    push(env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'mkcert.exe'));
    push('C:\\ProgramData\\chocolatey\\bin\\mkcert.exe');
    push(env.USERPROFILE && path.join(env.USERPROFILE, 'scoop', 'shims', 'mkcert.exe'));
    push('C:\\Program Files\\mkcert\\mkcert.exe');
    push('C:\\mkcert\\mkcert.exe');
  } else {
    for (const root of gitRoots()) {
      push(path.join(root, 'usr', 'bin', 'openssl.exe'));
      push(path.join(root, 'mingw64', 'bin', 'openssl.exe'));
    }
    push('C:\\Program Files\\Git\\usr\\bin\\openssl.exe');
    push('C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe');
    push(env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Git', 'usr', 'bin', 'openssl.exe'));
    push('C:\\msys64\\usr\\bin\\openssl.exe');
    push('C:\\msys64\\mingw64\\bin\\openssl.exe');
    push('C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe');
    push('C:\\Program Files\\OpenSSL\\bin\\openssl.exe');
    push('C:\\xampp\\apache\\bin\\openssl.exe');
  }
  return list;
}

/** 先在 PATH 里找，再在 Windows 常见安装位置里找；返回可执行文件路径（或裸命令名），找不到返回 null */
function findTool(name) {
  const probeArgs = name === 'mkcert' ? ['-version'] : ['version'];
  if (probe(name, probeArgs)) return name;
  if (process.platform === 'win32') {
    for (const c of winCandidates(name)) {
      try {
        if (fs.existsSync(c) && probe(c, probeArgs)) return c;
      } catch (e) { /* 忽略无权限的目录 */ }
    }
  }
  return null;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log('用法: node tools/gen-cert.mjs [--out certs] [--ip <IP>]... [--host <name>]...');
  process.exit(0);
}

const ips = Array.from(new Set(['127.0.0.1'].concat(lanIPv4(), args.ips)));
const hosts = Array.from(new Set(['localhost', os.hostname()].concat(args.hosts)));
const outDir = path.resolve(ROOT, args.out);
fs.mkdirSync(outDir, { recursive: true });
const certFile = path.join(outDir, 'dev-cert.pem');
const keyFile = path.join(outDir, 'dev-key.pem');
const san = hosts.map((h) => 'DNS:' + h).concat(ips.map((ip) => 'IP:' + ip)).join(',');

const mkcert = findTool('mkcert');
const openssl = mkcert ? null : findTool('openssl');
let method = '';
if (mkcert) {
  const r = spawnSync(mkcert, ['-cert-file', certFile, '-key-file', keyFile].concat(hosts, ips), {
    stdio: 'inherit',
    shell: process.platform === 'win32' && mkcert === 'mkcert'
  });
  if (r.status === 0) method = 'mkcert';
}

if (!method) {
  if (!openssl) {
    console.error('未找到 mkcert 或 openssl，请先安装其一（推荐 mkcert：https://github.com/FiloSottile/mkcert）。');
    if (process.platform === 'win32') {
      console.error('Windows 上可以这样解决：');
      console.error('  1) 用 Git Bash 运行本脚本（Git 自带 openssl，位于 <Git 安装目录>\\usr\\bin\\openssl.exe）；');
      console.error('  2) 或安装 mkcert 后重开终端：winget install FiloSottile.mkcert（或 choco install mkcert / scoop install mkcert）；');
      console.error('  3) 或把 Git 的 usr\\bin 目录加入 PATH（例如 C:\\Program Files\\Git\\usr\\bin 或 D:\\Git\\usr\\bin）。');
    }
    process.exit(1);
  }
  const r = spawnSync(openssl, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '365', '-nodes',
    '-keyout', keyFile, '-out', certFile,
    '-subj', '/CN=snowline-dev',
    '-addext', 'basicConstraints=critical,CA:FALSE',
    '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment',
    '-addext', 'extendedKeyUsage=serverAuth',
    '-addext', 'subjectAltName=' + san
  ], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.error || r.status !== 0) {
    console.error('openssl 生成证书失败（' + (r.error ? r.error.message : '退出码 ' + r.status) + '）。请确认 openssl 版本 >= 1.1.1（支持 -addext）。');
    process.exit(1);
  }
  method = 'openssl 自签' + (openssl !== 'openssl' ? '（' + openssl + '）' : '');
}

console.log('');
console.log('证书生成完成（' + method + '）');
console.log('  证书: ' + certFile);
console.log('  私钥: ' + keyFile + '   ← 仅本地开发使用，禁止提交到版本库或发布包');
console.log('  SAN : ' + san);
console.log('');
console.log('下一步：');
if (method === 'mkcert') {
  console.log('  1) 若尚未安装本地 CA，请在电脑上执行一次: mkcert -install');
  console.log('  2) 手机安装并信任根 CA（ca.crt 位于 `mkcert -CAROOT` 目录），步骤见 docs/controller-https.md');
} else {
  console.log('  1) 自签证书不会被手机自动信任：Android/iOS 上需要手动安装并信任（见 docs/controller-https.md）；');
  console.log('     或者仅在电脑本机用浏览器访问时点击“高级 → 继续访问”。');
}
console.log('  3) 启动 mock 网关（HTTPS/WSS）：');
console.log('       node tools/mock-ws-server.mjs --port 8443 --codes 1234 \\');
console.log('         --cert ' + path.relative(ROOT, certFile).replace(/\\/g, '/') + ' --key ' + path.relative(ROOT, keyFile).replace(/\\/g, '/'));
console.log('  4) 手机访问：https://<PC 局域网 IP>:8443/controller/?code=1234&ws=same');
