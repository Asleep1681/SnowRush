#!/usr/bin/env node
// 将 PC 构建产物与手机手柄源文件同步到 Spring Boot 静态资源目录。
// 用法：node tools/sync-static.mjs（先在 client/ 执行 npm run build）
import { cp, rm, stat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'client', 'dist');
const controller = path.join(root, 'controller');
const targets = [
  path.join(root, 'backend', 'src', 'main', 'resources', 'static'),
  path.join(root, 'backend', 'target', 'classes', 'static'),
];

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

if (!(await exists(path.join(dist, 'index.html')))) {
  console.error('未找到 client/dist/index.html，请先在 client 目录运行 npm run build。');
  process.exit(1);
}

for (const staticDir of targets) {
  if (!(await exists(path.join(root, 'backend', 'src', 'main', 'resources', 'static')))) continue;
  // target/classes 只在已经构建/运行过后端时存在，用于运行中快速刷新静态资源。
  if (staticDir.includes(`${path.sep}target${path.sep}`) && !(await exists(staticDir))) continue;
  await rm(path.join(staticDir, 'game'), { recursive: true, force: true });
  await cp(dist, path.join(staticDir, 'game'), { recursive: true });

  const ctrlTarget = path.join(staticDir, 'controller');
  await rm(ctrlTarget, { recursive: true, force: true });
  await mkdir(ctrlTarget, { recursive: true });
  for (const item of ['index.html', 'setup.html', 'config.js', 'manifest.webmanifest', 'assets', 'css', 'js']) {
    await cp(path.join(controller, item), path.join(ctrlTarget, item), { recursive: true });
  }
  console.log('同步完成：', staticDir);
}
