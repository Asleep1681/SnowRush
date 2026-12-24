// 把 client/dist 同步到 desktop/app/game，供 Electron 与打包产物内置。
// 用法：node scripts/sync-game.mjs（在 desktop/ 或任意目录执行均可）
// 说明：不使用整目录 rmSync（在部分受管终端里会触发批量删除保护），改为原地覆盖 + 仅清理过期文件。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const src = path.resolve(desktopDir, '..', 'client', 'dist');
const dest = path.join(desktopDir, 'app', 'game');

if (!fs.existsSync(path.join(src, 'index.html'))) {
  console.error(`[sync-game] 找不到 ${src}\\index.html，请先在 client/ 执行 npm run build`);
  process.exit(1);
}

fs.mkdirSync(dest, { recursive: true });
fs.cpSync(src, dest, { recursive: true, force: true });

let removed = 0;
function prune(srcDir, destDir) {
  for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
    const destPath = path.join(destDir, entry.name);
    const srcPath = path.join(srcDir, entry.name);
    if (!fs.existsSync(srcPath)) {
      fs.rmSync(destPath, { recursive: true, force: true });
      removed += 1;
    } else if (entry.isDirectory() && fs.statSync(srcPath).isDirectory()) {
      prune(srcPath, destPath);
    }
  }
}
prune(src, dest);

// v8.4：手机体感手柄页面（零构建）随桌面版一起打包，由内置配对服务托管给同一局域网手机。
// 只复制运行所需的静态文件；controller/tests、tools、certs 等开发资料不进入安装包。
const controllerSrc = path.resolve(desktopDir, '..', 'controller');
const controllerDest = path.join(dest, 'controller');
if (!fs.existsSync(path.join(controllerSrc, 'index.html'))) {
  console.error(`[sync-game] 找不到 ${controllerSrc}\\index.html（手机手柄页面缺失）`);
  process.exit(1);
}
fs.mkdirSync(controllerDest, { recursive: true });
for (const item of ['index.html', 'setup.html', 'config.js', 'manifest.webmanifest', 'assets', 'css', 'js']) {
  const from = path.join(controllerSrc, item);
  if (!fs.existsSync(from)) continue;
  fs.cpSync(from, path.join(controllerDest, item), { recursive: true, force: true });
}

function walk(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = walk(p);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files += 1;
      bytes += fs.statSync(p).size;
    }
  }
  return { files, bytes };
}

const { files, bytes } = walk(dest);
console.log(`[sync-game] ${src} -> ${dest} (${files} files, ${(bytes / 1048576).toFixed(1)} MB, pruned ${removed})`);
