import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(here, '..');
const repoRoot = path.resolve(desktopDir, '..');
const read = (p) => fs.readFileSync(p, 'utf8');

test('Electron 主进程：16:9 窗口、隔离预加载、本地服务与画质菜单接线齐全', () => {
  const main = read(path.join(desktopDir, 'main.cjs'));
  assert.match(main, /width:\s*1280/);
  assert.match(main, /height:\s*720/);
  assert.match(main, /useContentSize:\s*true/);
  assert.match(main, /setContentSize\(1280, 720\)/);
  assert.match(main, /resizable:\s*false/);
  assert.match(main, /fullscreenable:\s*true/);
  assert.doesNotMatch(main, /setAspectRatio\(/);
  assert.match(main, /autoHideMenuBar:\s*true/);
  assert.match(main, /const DEFAULT_QUALITY = 2;/);
  assert.match(main, /const \{ startPairing, DEFAULT_PAIR_HTTPS_PORT, DEFAULT_PAIR_SETUP_PORT \} = require\('\.\/pairing\.cjs'\)/);
  assert.match(main, /startPairing\(\{[\s\S]*?dataDir:\s*path\.join\(app\.getPath\('userData'\), 'pairing'\)/);
  assert.match(main, /attachPlayerGateway\(server\)[\s\S]*?issuePair\(user\)/);
  assert.match(main, /app\.on\('before-quit'[\s\S]*?p\.close\(\)\.catch/);
  assert.doesNotMatch(main, /手机体感配对与联机大厅仅在网页/);
  assert.match(main, /preload:\s*path\.join\(__dirname, 'preload\.cjs'\)/);
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /startGameServer\(\{\s*gameDir:\s*gameDir\(\),\s*store:\s*offlineStore,\s*host:\s*'127\.0\.0\.1',\s*port/);
  assert.match(main, /const DEFAULT_PORT = 17861;/);
  assert.match(main, /e\.code === 'EADDRINUSE'/);
  assert.match(main, /index\.html\?quality=\$\{quality\}/);
  assert.match(main, /'中（与参考截图同款）'/);
  // 画质档位 0..3 与 client/src/config.js 的注释一致；菜单切换会保存设置并重新载入
  assert.match(main, /settings\.quality = item\.value;[\s\S]*?saveSettings\(\);[\s\S]*?loadGame\(item\.value\);/);
  // 安全边界：拒绝所有权限请求、拦截外部导航
  assert.match(main, /setPermissionRequestHandler\(\([^)]*\)\s*=>\s*callback\(false\)\)/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /will-navigate/);
  // 档案与设置落在 userData，不写安装目录
  assert.match(main, /'offline-profile\.json'/);
  assert.match(main, /'settings\.json'/);
});

test('preload 仅暴露只读桌面标记，不泄漏 Node 能力', () => {
  const preload = read(path.join(desktopDir, 'preload.cjs'));
  assert.match(preload, /contextBridge\.exposeInMainWorld\('hexrushDesktop', Object\.freeze\(info\)\)/);
  assert.match(preload, /standalone:\s*true/);
  assert.doesNotMatch(preload, /ipcRenderer|require\('node:fs'\)|require\('fs'\)|window\.require\s*=/);
});

test('离线服务路由契约与后端一致', () => {
  const server = read(path.join(desktopDir, 'server.cjs'));
  for (const route of [
    "'/api/health'", "'/api/auth/register'", "'/api/auth/login'", "'/api/me'", "'/api/leaderboard'",
    "'/api/best'", "'/api/me/records'", "'/api/scores'", "'/api/achievements'", "'/api/shop'",
    "'/api/shop/unlock'", "'/api/pair'",
  ]) {
    assert.ok(server.includes(route), `缺少路由 ${route}`);
  }
  assert.match(server, /host = '127\.0\.0\.1'/);
  assert.match(server, /不支持手机体感配对/);
});

test('客户端适配：独立版首次默认 Ship 03、选船坞显示全舰开放；网页版行为不变', () => {
  const mainJs = read(path.join(repoRoot, 'client', 'src', 'main.js'));
  assert.match(mainJs, /window\.hexrushDesktop && window\.hexrushDesktop\.standalone === true/);
  assert.match(mainJs, /const fallback = standalone \? 'ship03' : 'feisar';/);
  const uiJs = read(path.join(repoRoot, 'client', 'src', 'ui', 'ui.js'));
  assert.match(uiJs, /desktopStandalone \? 'Feisar 免费 · 独立离线版全舰开放 · 五艘飞船操控与物理完全一致' : 'Feisar 免费 · 其余皮肤用成就星星兑换 · 五艘飞船操控与物理完全一致'/);
  assert.match(uiJs, /st\.owned && st\.pricePaid === 0 \? '独立离线版 · 默认解锁'/);
});

test('desktop 包清单：入口、脚本与打包依赖', () => {
  const pkg = JSON.parse(read(path.join(desktopDir, 'package.json')));
  assert.equal(pkg.main, 'main.cjs');
  assert.ok(pkg.scripts && pkg.scripts.test && pkg.scripts.start && pkg.scripts.package);
  assert.ok(pkg.devDependencies.electron && pkg.devDependencies['@electron/packager']);
  assert.ok(pkg.dependencies.ws && pkg.dependencies['node-forge'], '桌面内嵌 WSS 网关与本地证书生成依赖');
  const ignore = read(path.join(desktopDir, '.gitignore'));
  for (const entry of ['node_modules/', 'out/', 'app/game/']) assert.ok(ignore.includes(entry));
});

test('v8.4 独立版手机手柄接线：同源玩家 WS、controller 随包同步、局域网服务仅暴露手柄资源', () => {
  const config = read(path.join(repoRoot, 'client', 'src', 'config.js'));
  assert.match(config, /const standalone = typeof window !== 'undefined' && window\.hexrushDesktop && window\.hexrushDesktop\.standalone === true;/);
  assert.match(config, /standalone \? `\$\{wsProto\}:\/\/\$\{host\}` : `\$\{wsProto\}:\/\/\$\{location\.hostname\}:9443`/);
  const sync = read(path.join(desktopDir, 'scripts', 'sync-game.mjs'));
  assert.match(sync, /controllerSrc = path\.resolve\(desktopDir, '\.\.', 'controller'\)/);
  assert.match(sync, /for \(const item of \['index\.html', 'setup\.html', 'config\.js', 'manifest\.webmanifest', 'assets', 'css', 'js'\]\)/);
  const pairing = read(path.join(desktopDir, 'pairing.cjs'));
  assert.match(pairing, /DEFAULT_PAIR_HTTPS_PORT = 17862/);
  assert.match(pairing, /DEFAULT_PAIR_SETUP_PORT = 17863/);
  assert.match(pairing, /if \(role !== 'controller'\) throw new PairError\('该端口仅接受手机手柄通道'/);
  assert.match(pairing, /if \(role !== 'player'\) throw new PairError\('本机网关仅接受玩家通道'/);
  assert.match(pairing, /application\/x-x509-ca-cert/);
  const server = read(path.join(desktopDir, 'server.cjs'));
  assert.match(server, /pairing\.attachPlayerGateway\(server\)/);
});
