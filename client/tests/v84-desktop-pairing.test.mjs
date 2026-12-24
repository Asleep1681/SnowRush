import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const read = (p) => fs.readFileSync(p, 'utf8');

test('v8.4 独立桌面版：玩家 WebSocket 走本地同源端口，网页版仍默认 9443', async () => {
  const config = await import('../src/config.js');
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  try {
    globalThis.location = { protocol: 'http:', host: '127.0.0.1:17861', hostname: '127.0.0.1' };
    Object.defineProperty(globalThis, 'window', { value: undefined, configurable: true, writable: true });
    assert.deepEqual(config.deriveEndpoints(), {
      apiBase: 'http://127.0.0.1:17861',
      wsBase: 'ws://127.0.0.1:9443',
    });

    globalThis.window = { hexrushDesktop: { standalone: true } };
    assert.deepEqual(config.deriveEndpoints(), {
      apiBase: 'http://127.0.0.1:17861',
      wsBase: 'ws://127.0.0.1:17861',
    });

    globalThis.location = { protocol: 'https:', host: 'localhost:8443', hostname: 'localhost' };
    assert.equal(config.deriveEndpoints().apiBase, 'https://localhost:8443');
    assert.equal(config.deriveEndpoints().wsBase, 'wss://localhost:8443');
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else delete globalThis.window;
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation);
    else delete globalThis.location;
  }
});

test('v8.4 桌面配对界面与引导页文案：首次使用证书说明只影响独立版，网页版保留原文', () => {
  const ui = read(path.join(repoRoot, 'client', 'src', 'ui', 'ui.js'));
  assert.match(ui, /async showPair\(\{ code, controllerUrl, onStatus, onBack \}\) \{\s*const desktopStandalone = typeof window !== 'undefined' && window\.hexrushDesktop && window\.hexrushDesktop\.standalone === true;/);
  assert.match(ui, /首次使用按引导安装一次 HexRush 根证书即可启用陀螺仪/);
  assert.match(ui, /下载并信任 HexRush 本地根证书（仅公开证书）/);
  const setup = read(path.join(repoRoot, 'controller', 'setup.html'));
  assert.match(setup, /你的电脑正在运行 HexRush 本地服务/);
  assert.match(setup, /点击“连接手机手柄”（联机候场区为“绑定手机手柄”）/);
});
