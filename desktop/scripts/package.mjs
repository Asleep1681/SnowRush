// 打包 Windows 免安装目录（HexRush-win32-x64/HexRush.exe）并写出 exe 的 SHA-256。
// 用法：node scripts/package.mjs（会先由 prepackage 同步 client/dist -> app/game）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(desktopDir, 'package.json'), 'utf8'));

if (!fs.existsSync(path.join(desktopDir, 'app', 'game', 'index.html'))) {
  console.error('[package] 缺少 app/game/index.html，请先执行 npm run sync-game');
  process.exit(1);
}

const outDir = path.join(desktopDir, 'out');
const appPaths = await packager({
  dir: desktopDir,
  name: 'HexRush',
  executableName: 'HexRush',
  appVersion: pkg.version,
  platform: 'win32',
  arch: 'x64',
  out: outDir,
  overwrite: true,
  asar: true,
  prune: true,
  ignore: [/^\/tests($|\/)/, /^\/scripts($|\/)/, /^\/out($|\/)/, /^\/\.gitignore$/, /^\/package-lock\.json$/],
  win32metadata: {
    CompanyName: 'HexRush',
    FileDescription: 'HexRush 极速光轨 · 独立离线版',
    ProductName: 'HexRush',
    InternalName: 'HexRush',
    OriginalFilename: 'HexRush.exe',
  },
});

const outAppDir = appPaths[0];
const exePath = path.join(outAppDir, 'HexRush.exe');
if (!fs.existsSync(exePath)) {
  console.error(`[package] 未找到预期产物：${exePath}`);
  process.exit(1);
}
const hash = crypto.createHash('sha256').update(fs.readFileSync(exePath)).digest('hex');
const shaFile = path.join(outDir, `HexRush-${pkg.version}-win32-x64.sha256`);
fs.writeFileSync(shaFile, `${hash}  ${path.relative(outDir, exePath).replace(/\\/g, '/')}\n`, 'utf8');
console.log(`[package] 产物目录：${outAppDir}`);
console.log(`[package] 可执行文件：${exePath}`);
console.log(`[package] SHA-256：${hash}`);
console.log(`[package] 校验文件：${shaFile}`);
