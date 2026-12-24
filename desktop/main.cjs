'use strict';

// HexRush 极速光轨 · 独立离线桌面版（Electron 主进程）
//
// 设计要点：
// 1. 画面与网页版完全同栈：内置本地 HTTP 服务（127.0.0.1 随机端口）托管 client/dist 静态资源，
//    页面里的 ES Module、fetch('./hexgl/data/arena-track.json')、iframe 与 postMessage 全部按线上方式工作；
// 2. 单机离线：同一服务上挂 /api 离线路由（offline-store.cjs），账号、排行榜、成绩、成就星星、商店
//    全部落盘到 userData/offline-profile.json，无需 Java 后端或网络；
// 3. 手机体感手柄（v8.4）：内置 pairing.cjs，在本机生成并信任 HexRush 根证书，通过局域网 HTTPS/WSS
//    把手机陀螺仪/按键输入送到单机比赛（配对 API + /ws 玩家通道仍只监听 127.0.0.1）；
// 4. 窗口固定 16:9（默认 1280×720 内容区），与参考截图 v74-ship03-race.png 的构图比例一致；
// 5. 画质通过 URL ?quality=0..3 透传给 client/src/main.js（与网页版同一参数），菜单可切并持久化；
//    quality=1 与参考截图同档（半分辨率纹理、无超采样），quality=2 为默认高画质（全尺寸纹理 + 超采样 + MSAA）。

const { app, BrowserWindow, Menu, dialog, shell, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createStore } = require('./offline-store.cjs');
const { startGameServer } = require('./server.cjs');
const { startPairing, DEFAULT_PAIR_HTTPS_PORT, DEFAULT_PAIR_SETUP_PORT } = require('./pairing.cjs');

const APP_NAME = 'HexRush';
const APP_VERSION = '0.1.0';
const DEFAULT_QUALITY = 2;
// 固定本地端口：localStorage / IndexedDB 按 origin（含端口）隔离，端口每次随机会导致登录态与选船丢失。
// 单实例锁保证只有一个 HexRush 占用该端口；若被其他程序占用则顺延到下一个端口并记住实际值。
const DEFAULT_PORT = 17861;
const PORT_SCAN = 20;
const QUALITY_ITEMS = [
  { value: 0, label: '低（最流畅）' },
  { value: 1, label: '中（与参考截图同款）' },
  { value: 2, label: '高（默认推荐）' },
  { value: 3, label: '极高（泛光/阴影，较重）' },
];

let mainWindow = null;
let gameServer = null;
let pairing = null;
let pairingError = null;
let store = null;
let profileDir = '';
let settings = { quality: DEFAULT_QUALITY, serverPort: DEFAULT_PORT };

function parseArgValue(prefix) {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

// 允许 E2E / 多档案用 --profile-dir=<绝对路径> 隔离 userData；必须在 app ready 之前设置。
const customProfileDir = parseArgValue('--profile-dir=');
if (customProfileDir) {
  profileDir = path.resolve(customProfileDir);
  fs.mkdirSync(profileDir, { recursive: true });
  app.setPath('userData', profileDir);
}

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function profileFile() {
  return path.join(app.getPath('userData'), 'offline-profile.json');
}

function loadSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    if (parsed && Number.isInteger(parsed.quality) && parsed.quality >= 0 && parsed.quality <= 3) {
      settings.quality = parsed.quality;
    }
    if (parsed && Number.isInteger(parsed.serverPort) && parsed.serverPort > 0 && parsed.serverPort <= 65535) {
      settings.serverPort = parsed.serverPort;
    }
  } catch (e) { /* 首次启动或旧版设置：使用默认画质 */ }
}

function saveSettings() {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) {
    console.error('[hexrush-desktop] 保存设置失败:', e);
  }
}

/** 命令行 --quality=N 仅本次运行生效（用于复现参考截图档位或自动化验证），不覆盖用户设置。 */
function activeQuality() {
  const cli = Number(parseArgValue('--quality='));
  if (parseArgValue('--quality=') !== '' && Number.isInteger(cli) && cli >= 0 && cli <= 3) return cli;
  return settings.quality;
}

function gameDir() {
  return path.join(__dirname, 'app', 'game');
}

function pageUrl(quality) {
  return `${gameServer.url}/index.html?quality=${quality}`;
}

function loadGame(quality) {
  if (!mainWindow) return;
  mainWindow.loadURL(pageUrl(quality));
}

function buildMenu() {
  const current = activeQuality();
  const qualityRadios = QUALITY_ITEMS.map((item) => ({
    label: item.label,
    type: 'radio',
    checked: item.value === current,
    click: () => {
      settings.quality = item.value;
      saveSettings();
      buildMenu();
      loadGame(item.value);
    },
  }));
  const template = [
    {
      label: '游戏',
      submenu: [
        { label: '重新载入', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.webContents.reload() },
        { type: 'separator' },
        { label: '退出', accelerator: 'Alt+F4', role: 'quit' },
      ],
    },
    {
      label: '画质',
      submenu: [...qualityRadios, { type: 'separator' }, { label: '画质说明（3D 渲染档位 / 参考截图同款）', enabled: false }],
    },
    {
      label: '视图',
      submenu: [
        { label: '切换全屏', accelerator: 'F11', role: 'togglefullscreen' },
        { label: '切换开发者工具', accelerator: 'F12', role: 'toggleDevTools' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 HexRush 独立离线版',
          click: () => {
            const q = activeQuality();
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: '关于 HexRush',
              message: `HexRush 极速光轨 · 独立离线版 v${APP_VERSION}`,
              detail: [
                `Electron ${process.versions.electron} / Chromium ${process.versions.chrome} / Node ${process.versions.node}`,
                `当前画质档位：${q}（${(QUALITY_ITEMS.find((i) => i.value === q) || {}).label || ''}）`,
                `离线档案：${profileFile()}`,
                '',
                '单机竞速与手机体感手柄完全离线运行（手机与电脑需在同一 Wi‑Fi/热点）。',
                `手机手柄服务：${pairing ? `局域网 HTTPS ${pairing.httpsPort} / 首次引导 ${pairing.setupPort}` : `未启动${pairingError ? `（${pairingError.message || pairingError}）` : ''}`}`,
                '联机房间大厅仅在网页／服务端版本提供。',
              ].join('\n'),
              buttons: ['好'],
            });
          },
        },
        { label: '打开存档目录', click: () => shell.openPath(app.getPath('userData')) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    useContentSize: true,
    // 固定 16:9 窗口（1280×720 网页视口，与参考截图构图一致）；需要更大画面用 F11 全屏。
    // 不启用 setAspectRatio：在高 DPI 缩放下 Electron 会把外框尺寸误当内容尺寸，把视口撑成 1334×720。
    resizable: false,
    maximizable: false,
    fullscreenable: true,
    center: true,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: '#050b16',
    title: 'HexRush 极速光轨',
    show: false,
    // 菜单默认隐藏（按 Alt 呼出）：让网页视口恰好是 1280×720、16:9，与参考截图同构图的视野。
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  // 固定窗口时在窗口真正显示后再断言一次内容区尺寸，抵消高 DPI 首次布局的取整偏差。
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.setContentSize(1280, 720);
    setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.setContentSize(1280, 720);
      const [contentW, contentH] = mainWindow.getContentSize();
      console.log(`[hexrush-desktop] content ${contentW}x${contentH}`);
    }, 80);
  });
  mainWindow.on('closed', () => { mainWindow = null; });

  // 仅允许停留在本地离线服务；外部链接交给系统浏览器。
  const allowOrigin = () => (gameServer ? gameServer.url : '');
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(allowOrigin())) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  loadGame(activeQuality());
}

async function startOfflineServer(offlineStore, pairingFacade = null) {
  const candidates = [];
  if (Number.isInteger(settings.serverPort) && settings.serverPort > 0) candidates.push(settings.serverPort);
  for (let p = DEFAULT_PORT; p <= DEFAULT_PORT + PORT_SCAN; p++) {
    if (!candidates.includes(p)) candidates.push(p);
  }
  let lastError = null;
  for (const port of candidates) {
    try {
      const srv = await startGameServer({ gameDir: gameDir(), store: offlineStore, host: '127.0.0.1', port, appVersion: APP_VERSION, pairing: pairingFacade });
      if (srv.port !== settings.serverPort) {
        settings.serverPort = srv.port;
        saveSettings();
      }
      return srv;
    } catch (e) {
      lastError = e;
      if (e && e.code === 'EADDRINUSE') continue;
      throw e;
    }
  }
  throw lastError || new Error('本地端口均被占用');
}

async function boot() {
  loadSettings();
  try {
    store = createStore({ file: profileFile(), trackCount: 1 });
  } catch (e) {
    dialog.showErrorBox('HexRush 启动失败', `${e.message || e}\n\n请确认存档目录可写后重试。`);
    app.quit();
    return;
  }
  // 手机手柄服务独立于游戏主服务：即使局域网端口/Cert 生成失败，单机仍可启动并给出明确错误。
  try {
    pairing = await startPairing({
      gameDir: gameDir(),
      store,
      dataDir: path.join(app.getPath('userData'), 'pairing'),
      httpsPort: DEFAULT_PAIR_HTTPS_PORT,
      setupPort: DEFAULT_PAIR_SETUP_PORT,
      appVersion: APP_VERSION,
    });
    console.log(`[hexrush-desktop] phone pairing: https=${pairing.httpsPort}, setup=${pairing.setupPort}, ca=${path.join(app.getPath('userData'), 'pairing', 'certs', 'local-ca.crt')}`);
  } catch (e) {
    pairingError = e;
    pairing = null;
    console.error('[hexrush-desktop] 手机手柄服务启动失败:', e);
  }
  try {
    // pairing 门面：启动失败时 /api/pair 返回具体原因；成功时签发真实码并挂本机 /ws。
    const pairingFacade = {
      attachPlayerGateway(server) {
        if (pairing) return pairing.attachPlayerGateway(server);
        return null;
      },
      issuePair(user) {
        if (!pairing) {
          const err = new Error(`手机手柄服务未启动${pairingError ? `：${pairingError.message || pairingError}` : ''}`);
          err.status = 503;
          throw err;
        }
        return pairing.issuePair(user);
      },
    };
    gameServer = await startOfflineServer(store, pairingFacade);
  } catch (e) {
    dialog.showErrorBox('HexRush 启动失败', `${e.message || e}\n\n请确认安装目录完整（resources/app/app/game/index.html 应存在）。`);
    if (pairing) { const p = pairing; pairing = null; p.close().catch(() => {}); }
    app.quit();
    return;
  }
  console.log(`[hexrush-desktop] offline server: ${gameServer.url} (profile: ${profileFile()}, quality: ${activeQuality()})`);

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => callback(false));

  buildMenu();
  createWindow();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(boot);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && gameServer) createWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (pairing) {
      const p = pairing;
      pairing = null;
      p.close().catch(() => {});
    }
    if (gameServer) {
      const srv = gameServer;
      gameServer = null;
      srv.close().catch(() => {});
    }
  });
}
