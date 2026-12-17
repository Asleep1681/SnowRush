// 入口：登录 → 大厅 → 配对 → 游戏 → 结算 的完整流程编排。
import { CONFIG, deriveEndpoints } from './config.js';
import { InputManager } from './input/input.js';
import { AudioManager } from './audio/audio.js';
import { GameScene } from './scene/scene.js';
import { TimeMode, EndlessMode, SlalomMode } from './modes/modes.js';
import { UI } from './ui/ui.js';
import { NetClient, dispatchAck } from './net/ws.js';
import * as api from './net/api.js';

const MODE_FACTORIES = {
  time: (scene, ev) => new TimeMode(scene, ev),
  endless: (scene, ev) => new EndlessMode(scene, ev),
  slalom: (scene, ev) => new SlalomMode(scene, ev),
};

class App {
  constructor() {
    this.root = document.getElementById('app');
    this.input = new InputManager();
    this.audio = new AudioManager();
    this.ui = new UI(this.root);
    this.scene = null;
    this.mode = null;        // 当前 GameMode 实例
    this.modeKey = null;
    this.running = false;
    this.paused = false;
    this.net = null;
    this.lastResult = null;
    this._rafId = null;
    this._lastT = 0;

    this.ui.on('logout', () => this._logout());
    this.ui.on('mute', () => {
      const muted = this.audio.toggleMute();
      if (this.ui.hud) this.ui.hud.mute.textContent = muted ? '🔇' : '🔊';
    });
    this.ui.on('pause', () => this._togglePause());
  }

  async start() {
    // 预加载音频（本地文件优先，失败合成兜底）
    await this.audio.preload([
      ['bgm_main', './assets/audio/bgm_main.ogg'],
      ['wind_loop', './assets/audio/wind_loop.ogg'],
      ['snow_surface_loop', './assets/audio/snow_surface_loop.ogg'],
      ['coin_pickup', './assets/audio/coin_pickup.ogg'],
      ['crash', './assets/audio/crash.ogg'],
      ['gate_pass', './assets/audio/gate_pass.ogg'],
    ]);
    if (api.getToken()) {
      // 已有 token，直接进大厅
      this._enterLobby();
    } else {
      this._showLogin();
    }
  }

  _showLogin() {
    this.ui.showLogin(async (mode, username, password) => {
      if (mode === 'login') {
        await api.login(username, password);
      } else {
        await api.register(username, password);
      }
      this.audio.unlock();
      this._enterLobby();
    });
  }

  async _enterLobby() {
    const user = api.getUser();
    const modes = CONFIG.modes;
    const leaderboards = {};
    const personalBest = {};
    for (const key of Object.keys(modes)) {
      try {
        leaderboards[key] = await api.getLeaderboard(key);
        personalBest[key] = await api.getPersonalBest(key);
      } catch (e) {
        leaderboards[key] = { entries: [] };
        personalBest[key] = { best: null };
      }
    }
    this.ui.showLobby({
      modes,
      leaderboards,
      personalBest,
      onPick: (key) => this._startGame(key),
      onPair: () => this._startPair(),
    });
  }

  async _startPair() {
    let pairInfo;
    try {
      pairInfo = await api.pair();
    } catch (e) {
      this.ui.toast(`配对请求失败：${e.message}`);
      return;
    }
    this.net = new NetClient(
      (msg) => this._onNetMessage(msg),
      (status) => this._onNetStatus(status)
    );
    this.ui.showPair({
      code: pairInfo.code,
      controllerUrl: pairInfo.controllerUrl,
      onStatus: (fn) => { this._pairStatusFn = fn; },
      onConnected: () => {},
      onBack: () => this._enterLobby(),
    });
    try {
      await this.net.connect({ role: 'player', code: pairInfo.code });
      this._pairStatusFn?.('已连接，等待手柄…');
    } catch (e) {
      this._pairStatusFn?.('连接失败：' + e.message, 'err');
    }
  }

  _onNetStatus(status) {
    if (status === 'paired') {
      this._pairStatusFn?.('手柄已连接 ✓', 'ok');
    } else if (status === 'closed') {
      this._pairStatusFn?.('连接已断开（可返回大厅）', 'err');
    }
  }

  _onNetMessage(msg) {
    dispatchAck(this.net, msg);
    if (msg.type === 'input') {
      // 手机输入 → InputState（游戏逻辑不区分来源）
      this.input.applyMobileInput(msg);
    } else if (msg.type === 'event') {
      this.input.applyMobileEvent(msg);
    } else if (msg.type === 'error') {
      this.ui.toast(`服务端错误：${msg.message}`);
    }
  }

  // ---- 游戏 ----

  _startGame(modeKey) {
    this.modeKey = modeKey;
    try {
      if (!this.scene) {
        this.scene = new GameScene(this.root.querySelector('canvas') || this._createCanvas());
        this._loadSceneAssets();
      } else {
        this._resetScene();
      }
      this.mode = MODE_FACTORIES[modeKey](this.scene, (name, payload) => this._onGameEvent(name, payload));
      this.mode.start();
      this.running = true;
      this.paused = false;
      this.ui.hideScreen();
      this.ui.showHUD();

      // 音频
      this.audio.unlock();
      this.audio.playBgm();
      this.audio.startAmbient('wind_loop', { gain: 0.35 });
      this.audio.startAmbient('snow_surface_loop', { gain: 0.25, filterFrom: 1400, filterTo: 500 });

      // 键盘输入挂载（进入游戏才挂，避免菜单误触）
      this.input.attach();
      this._lastT = performance.now();
      this._loop();
    } catch (e) {
      console.error('[app] 启动游戏失败', e);
      this.ui.toast(`启动游戏失败：${e?.message || e}（请截图反馈）`);
      this._enterLobby();
    }
  }

  _createCanvas() {
    const c = document.createElement('canvas');
    this.root.appendChild(c);
    return c;
  }

  async _loadSceneAssets() {
    await this.scene.loadTextures();
  }

  _resetScene() {
    // 清空上一局的装饰物与角色
    for (const d of [...this.scene.activeDecor]) {
      this.scene.scene.remove(d.mesh);
      const pool = d.kind === 'tree' ? this.scene.treePool : d.kind === 'rock' ? this.scene.rockPool : d.kind === 'coin' ? this.scene.coinPool : this.scene.gatePool;
      if (pool) pool.push(d.mesh);
    }
    this.scene.activeDecor = [];
    if (this.scene.player) this.scene.scene.remove(this.scene.player);
  }

  _onGameEvent(name, payload) {
    switch (name) {
      case 'coin':
        this.audio.playSfx('coin_pickup');
        break;
      case 'crash':
        this.audio.playSfx('crash');
        if (this.mode.cfg.lives !== Infinity) {
          this.ui.toast(`撞上障碍！剩余生命 ${this.mode.lives}`);
        } else {
          this.ui.toast('撞上障碍！+3 秒罚时');
        }
        break;
      case 'gate':
        this.audio.playSfx('gate_pass');
        this.ui.toast(`过门 ${payload.gatesPassed}/${payload.total}`, 1200);
        break;
      case 'gate_missed':
        this.ui.toast(`漏门！+2 秒罚时`, 1400);
        break;
      case 'finish':
      case 'gameover':
        this._finishGame();
        break;
      default:
        break;
    }
  }

  _loop = () => {
    if (!this.running) return;
    const now = performance.now();
    let dt = (now - this._lastT) / 1000;
    this._lastT = now;
    if (dt > 0.05) dt = 0.05; // 防止切页后大跳帧

    if (!this.paused && this.mode) {
      this.mode.tick(dt, this.input.state);
      this.scene.update(dt, this.mode.skier.z);
      this.scene.updateCamera(this.mode.skier.position || { x: this.mode.skier.x, y: this.mode.skier.y, z: this.mode.skier.z }, dt);
      this._updateAmbient();
      this._updateHud();
      // 手机输入转发（手柄已连接时）
      if (this.net?.connected) {
        this.net.sendInput(this.input.state);
      }
      // 手机事件（restart/pause）
      if (this.input.events.restart) this._restart();
      if (this.input.events.pause) this._togglePause();
      this.input.endFrame();
    }
    this.scene.render();
    this._rafId = requestAnimationFrame(this._loop);
  };

  _updateAmbient() {
    if (!this.mode) return;
    const ratio = Math.min(1, this.mode.skier.speed / 40);
    this.audio.setAmbientIntensity('wind_loop', ratio);
    this.audio.setAmbientIntensity('snow_surface_loop', ratio);
  }

  _updateHud() {
    const m = this.mode;
    this.ui.updateHUD({
      speed: m.skier.speed,
      timeMs: m.timeMs + m.penaltyMs,
      score: m.score,
      coins: m.coins,
      lives: m.cfg.lives === Infinity ? null : m.lives,
      totalGates: m.cfg.gateCount || null,
      gatesPassed: m.gatesPassed,
      penaltyMs: m.penaltyMs,
      wsConnected: this.net?.connected || this.input.wsConnected,
    });
  }

  _togglePause() {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.ui.showPause({
      onResume: () => { this.paused = false; this._lastT = performance.now(); },
      onRestart: () => { this.ui.hideModal(); this._restart(); },
      onQuit: () => { this.ui.hideModal(); this._quitToLobby(); },
    });
  }

  _restart() {
    if (!this.mode) return;
    this._resetScene();
    this.mode = MODE_FACTORIES[this.modeKey](this.scene, (n, p) => this._onGameEvent(n, p));
    this.mode.cfg = CONFIG.modes[this.modeKey];
    this.mode.start();
    this.paused = false;
    this._lastT = performance.now();
    this.ui.toast('重新开始');
  }

  _quitToLobby() {
    this.running = false;
    cancelAnimationFrame(this._rafId);
    this.input.detach();
    this.audio.stopBgm();
    this.audio.stopAmbient('wind_loop');
    this.audio.stopAmbient('snow_surface_loop');
    this._resetScene();
    this.mode = null;
    this._enterLobby();
  }

  async _finishGame() {
    this.running = false;
    cancelAnimationFrame(this._rafId);
    this.input.detach();
    this.audio.stopBgm();
    this.audio.stopAmbient('wind_loop');
    this.audio.stopAmbient('snow_surface_loop');

    const result = this.mode.getResult();
    this.lastResult = result;

    // 成绩提交（失败可重试，不卡死）
    let rankInfo = { ok: false, error: '未连接' };
    if (this.net?.connected) {
      rankInfo = await this._submitScore(result);
    }

    this.ui.showResult({
      result,
      rankInfo,
      onRetry: () => this._startGame(this.modeKey),
      onRetryUpload: () => this._submitScore(result, true),
      onLobby: () => this._quitToLobby(),
    });
  }

  async _submitScore(result, isRetry = false) {
    if (!this.net?.connected) {
      this.ui.toast('未连接服务端，成绩仅保存在本地');
      return { ok: false, error: '未连接' };
    }
    try {
      const res = await this.net.submitScore(result);
      if (res.ok) {
        this.ui.toast('成绩上传成功 ✓');
        // 更新个人最佳（本地展示）
        return { ok: true, recordId: res.recordId, best: res.best, rank: res.rank };
      }
      this.ui.toast(`上传失败：${res.error}，可点「重传成绩」`, 2600);
      return res;
    } catch (e) {
      this.ui.toast(`上传异常：${e.message}`, 2600);
      return { ok: false, error: e.message };
    }
  }

  _logout() {
    api.setToken(null);
    api.setUser(null);
    this.net?.close();
    this.net = null;
    this._showLogin();
  }
}

const app = new App();
app.start();
