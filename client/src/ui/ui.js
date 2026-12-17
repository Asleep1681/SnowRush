// UI 层：登录/注册、大厅、配对页、游戏 HUD、结算页。
// 全部为原生 DOM 实现（无 UI 框架依赖），风格为低多边形雪景配色。
import QRCode from 'qrcode';
import { STORY_TITLE, STORY_PARAGRAPHS } from '../story/story.js';

export class UI {
  constructor(root) {
    this.root = root;
    this._screens = {};
    this._on = {};   // 事件回调注册表
    this._buildShell();
  }

  on(name, fn) {
    (this._on[name] = this._on[name] || []).push(fn);
  }

  emit(name, payload) {
    (this._on[name] || []).forEach((fn) => fn(payload));
  }

  _buildShell() {
    this.root.innerHTML = `
      <div id="ui-root" style="position:fixed;inset:0;pointer-events:none;font-size:15px;color:#123"></div>
      <div id="ui-modal" class="wb-hidden" style="position:fixed;inset:0;background:rgba(10,25,45,.45);display:flex;align-items:center;justify-content:center;pointer-events:auto;z-index:50"></div>
    `;
    this.screenRoot = this.root.querySelector('#ui-root');
    this.modalRoot = this.root.querySelector('#ui-modal');
  }

  showScreen(html) {
    this.screenRoot.innerHTML = html;
    this.screenRoot.style.pointerEvents = 'auto';
  }

  hideScreen() {
    this.screenRoot.innerHTML = '';
    this.screenRoot.style.pointerEvents = 'none';
  }

  showModal(html) {
    this.modalRoot.innerHTML = html;
    this.modalRoot.classList.remove('wb-hidden');
  }

  hideModal() {
    this.modalRoot.classList.add('wb-hidden');
    this.modalRoot.innerHTML = '';
  }

  // ---- 登录/注册页 ----
  showLogin(onSubmit) {
    this.showScreen(`
      <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(180deg,#bfe3ff,#eaf5ff);">
        <div style="background:#fff;border-radius:16px;padding:28px 32px;width:340px;box-shadow:0 12px 40px rgba(20,50,90,.18);">
          <h1 style="margin:0 0 4px;font-size:22px;">雪境冲线</h1>
          <p style="margin:0 0 18px;color:#5a6b80;font-size:13px;">网络互联版 3D 体感滑雪 · PC 客户端</p>
          <div style="display:flex;gap:8px;margin-bottom:14px;">
            <button id="tab-login" style="flex:1;padding:8px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">登录</button>
            <button id="tab-register" style="flex:1;padding:8px;border:none;border-radius:8px;background:#e6edf5;color:#345;">注册</button>
          </div>
          <input id="username" placeholder="用户名" style="width:100%;padding:9px 10px;border:1px solid #c9d6e4;border-radius:8px;margin-bottom:8px;box-sizing:border-box;" />
          <input id="password" type="password" placeholder="密码" style="width:100%;padding:9px 10px;border:1px solid #c9d6e4;border-radius:8px;margin-bottom:14px;box-sizing:border-box;" />
          <form id="login-form" style="display:contents;">
          <button id="submit-btn" type="submit" style="width:100%;padding:10px;border:none;border-radius:8px;background:#2f6fed;color:#fff;font-size:15px;">进入大厅</button>
          <p id="login-msg" style="min-height:18px;color:#d6336c;font-size:13px;margin:8px 0 0;"></p>
          </form>
          <p style="color:#8aa;font-size:12px;margin:14px 0 0;">后端未就绪时自动降级本地账号（联调用）</p>
        </div>
      </div>
    `);
    let mode = 'login';
    const tabLogin = this.screenRoot.querySelector('#tab-login');
    const tabReg = this.screenRoot.querySelector('#tab-register');
    const submit = this.screenRoot.querySelector('#submit-btn');
    const msg = this.screenRoot.querySelector('#login-msg');
    const doSwitch = (m) => {
      mode = m;
      tabLogin.style.background = m === 'login' ? '#2f6fed' : '#e6edf5';
      tabLogin.style.color = m === 'login' ? '#fff' : '#345';
      tabReg.style.background = m === 'register' ? '#2f6fed' : '#e6edf5';
      tabReg.style.color = m === 'register' ? '#fff' : '#345';
      submit.textContent = m === 'login' ? '进入大厅' : '注册并进入';
      msg.textContent = '';
    };
    tabLogin.onclick = () => doSwitch('login');
    tabReg.onclick = () => doSwitch('register');
    this.screenRoot.querySelector('#login-form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (submit.disabled) return;
      submit.click();
    });
    submit.onclick = async () => {
      const username = this.screenRoot.querySelector('#username').value.trim() || 'guest';
      const password = this.screenRoot.querySelector('#password').value || '123456';
      submit.disabled = true;
      submit.textContent = '请稍候…';
      try {
        await onSubmit(mode, username, password);
      } catch (e) {
        msg.textContent = `${e.message || '登录失败'}（可先点注册）`;
        submit.disabled = false;
        submit.textContent = mode === 'login' ? '进入大厅' : '注册并进入';
      }
    };
  }

  // ---- 大厅：游戏名 + 3 个模式卡片 + 每模式排行榜 + 个人最佳 ----
  async showLobby({ modes, leaderboards, personalBest, onPick, onPair }) {
    const cards = Object.entries(modes)
      .map(([key, m]) => {
        const best = personalBest[key]?.best ?? null;
        return `
        <button data-mode="${key}" style="flex:1;min-width:180px;background:#fff;border:none;border-radius:14px;padding:18px;cursor:pointer;box-shadow:0 6px 18px rgba(20,50,90,.10);transition:transform .12s;text-align:left;">
          <div style="font-size:17px;font-weight:700;color:#123;">${m.label}</div>
          <div style="font-size:12px;color:#5a6b80;margin:6px 0 10px;line-height:1.5;">${m.desc}</div>
          <div style="font-size:12px;color:#2f6fed;">个人最佳：${best != null ? (key === 'endless' ? best + ' 分' : formatTime(best)) : '—'}</div>
        </button>`;
      })
      .join('');

    const lbBlocks = Object.entries(leaderboards)
      .map(([key, lb]) => {
        const rows = (lb?.entries || []).slice(0, 5)
          .map((e, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(e.username)}</td><td>${key === 'endless' ? e.score : formatTime(e.timeMs)}</td></tr>`)
          .join('') || '<tr><td colspan="3" style="color:#9aa;">暂无记录</td></tr>';
        return `
        <div style="background:#fff;border-radius:12px;padding:10px 14px;box-shadow:0 4px 12px rgba(20,50,90,.08);">
          <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${modes[key]?.label || key} · 排行榜</div>
          <table style="width:100%;font-size:12px;border-collapse:collapse;">
            <tr style="color:#8aa;"><td>#</td><td>玩家</td><td style="text-align:right;">成绩</td></tr>
            ${rows}
          </table>
        </div>`;
      })
      .join('');

    this.showScreen(`
      <div style="position:absolute;inset:0;display:flex;flex-direction:column;background:linear-gradient(180deg,#cfe8ff,#eef7ff);overflow:auto;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 22px;">
          <div>
            <div style="font-size:20px;font-weight:800;">雪境冲线</div>
            <div style="font-size:12px;color:#5a6b80;">选择模式开始 · 手机配对后可用手柄操控</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button id="btn-pair" style="padding:8px 14px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">手机配对</button>
            <button id="btn-rules" style="padding:8px 14px;border:none;border-radius:8px;background:#e6edf5;color:#345;">规则/操作</button>
            <button id="btn-story" style="padding:8px 14px;border:none;border-radius:8px;background:#e6edf5;color:#345;">故事</button>
            <button id="btn-logout" style="padding:8px 14px;border:none;border-radius:8px;background:#e6edf5;color:#345;">退出</button>
          </div>
        </div>
        <div style="display:flex;gap:14px;padding:0 22px 10px;">${cards}</div>
        <div style="display:flex;gap:10px;padding:0 22px 22px;flex-wrap:wrap;">${lbBlocks}</div>
      </div>
    `);

    this.screenRoot.querySelectorAll('[data-mode]').forEach((el) => {
      el.onclick = () => onPick(el.dataset.mode);
      el.onmouseenter = () => (el.style.transform = 'translateY(-3px)');
      el.onmouseleave = () => (el.style.transform = '');
    });
    this.screenRoot.querySelector('#btn-pair').onclick = () => onPair();
    this.screenRoot.querySelector('#btn-rules').onclick = () => this.showRules();
    this.screenRoot.querySelector('#btn-story').onclick = () => this.showStory();
    this.screenRoot.querySelector('#btn-logout').onclick = () => this.emit('logout');
  }

  // ---- 背景故事（docs/story-script.md 的游戏内展示）----
  showStory() {
    const paras = STORY_PARAGRAPHS
      .map((p) => (p === '' ? '<div style="height:10px"></div>' : `<p style="margin:0 0 8px;">${escapeHtml(p)}</p>`))
      .join('');
    this.showModal(`
      <div style="background:#fff;border-radius:14px;padding:22px 26px;width:min(460px,92vw);max-height:80vh;overflow:auto;">
        <div style="font-size:17px;font-weight:800;margin-bottom:12px;">${escapeHtml(STORY_TITLE)}</div>
        <div style="font-size:13px;line-height:1.9;color:#345;">${paras}</div>
        <button id="story-close" style="margin-top:16px;padding:8px 18px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">继续冲线</button>
      </div>
    `);
    this.modalRoot.querySelector('#story-close').onclick = () => this.hideModal();
  }

  showRules() {
    this.showModal(`
      <div style="background:#fff;border-radius:14px;padding:22px 26px;width:min(460px,92vw);max-height:80vh;overflow:auto;">
        <div style="font-size:17px;font-weight:800;margin-bottom:10px;">规则与操作</div>
        <div style="font-size:13px;line-height:1.8;color:#345;">
          <b>键盘：</b>A/D 或 ←/→ 转向 · W/↑ 收身加速 · S/↓ 刹车 · 空格跳跃 · R 重开 · Esc 暂停<br/>
          <b>手机：</b>手柄页倾斜转向，按钮加速/刹车/跳跃，掉线时键盘仍可玩。<br/>
          <b>计时速降：</b>固定雪道到终点，撞障碍 +3 秒罚时，按用时排名。<br/>
          <b>无尽滑行：</b>无限雪道，速度渐快，3 条命，撞障碍扣命；分数 = 距离 + 金币×10。<br/>
          <b>旗门挑战：</b>30 个左右交替旗门，漏门 +2 秒；按最终用时（含罚时）排名。<br/>
          <b>金币：</b>滑过即拾取，无尽模式计入分数。<br/>
          <b>配对：</b>大厅点「手机配对」显示 4 位码与二维码，手机打开手柄页扫码连接。
        </div>
        <button id="rules-close" style="margin-top:16px;padding:8px 18px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">知道了</button>
      </div>
    `);
    this.modalRoot.querySelector('#rules-close').onclick = () => this.hideModal();
  }

  // ---- 配对页：4 位码 + 二维码 + 连接状态 ----
  async showPair({ code, controllerUrl, onStatus, onConnected, onBack }) {
    this.showScreen(`
      <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(180deg,#bfe3ff,#eaf5ff);">
        <div style="background:#fff;border-radius:16px;padding:26px 30px;width:340px;text-align:center;box-shadow:0 12px 40px rgba(20,50,90,.18);">
          <div style="font-size:16px;font-weight:700;">手机配对</div>
          <div id="pair-code" style="font-size:44px;font-weight:800;letter-spacing:12px;color:#2f6fed;margin:10px 0;">${code}</div>
          <div id="pair-qr" style="display:flex;justify-content:center;margin-bottom:10px;"></div>
          <div style="font-size:12px;color:#5a6b80;margin-bottom:14px;">用手机扫描二维码打开手柄页</div>
          <div id="pair-status" style="font-size:13px;min-height:20px;margin-bottom:12px;">等待手柄连接…</div>
          <button id="pair-back" style="padding:8px 18px;border:none;border-radius:8px;background:#e6edf5;color:#345;">返回大厅</button>
        </div>
      </div>
    `);
    // 二维码内容为 controllerUrl
    try {
      const qrDataUrl = await QRCode.toDataURL(controllerUrl, { margin: 1, width: 200 });
      const img = document.createElement('img');
      img.src = qrDataUrl;
      img.style.width = '200px';
      img.style.height = '200px';
      img.alt = '手柄页二维码';
      this.screenRoot.querySelector('#pair-qr').appendChild(img);
    } catch (e) {
      console.warn('[ui] 二维码生成失败，显示纯文本 URL', e);
      const pre = document.createElement('pre');
      pre.textContent = controllerUrl;
      pre.style.fontSize = '11px';
      pre.style.wordBreak = 'break-all';
      this.screenRoot.querySelector('#pair-qr').appendChild(pre);
    }
    this.screenRoot.querySelector('#pair-back').onclick = () => onBack();
    this._pairStatusEl = this.screenRoot.querySelector('#pair-status');
    this._pairStatus = (text, cls = '') => {
      this._pairStatusEl.textContent = text;
      this._pairStatusEl.style.color = cls === 'ok' ? '#2b8a3e' : cls === 'err' ? '#d6336c' : '#5a6b80';
    };
    onStatus(this._pairStatus);
    onConnected(() => this._pairStatus?.('手柄已连接 ✓', 'ok'));
  }

  // ---- 游戏 HUD ----
  showHUD() {
    this.showScreen(`
      <div style="position:absolute;inset:0;pointer-events:none;">
        <div style="position:absolute;top:12px;left:14px;background:rgba(255,255,255,.85);border-radius:10px;padding:8px 14px;font-size:14px;line-height:1.7;">
          <div>速度 <span id="hud-speed" style="font-weight:700;color:#2f6fed;">0</span> km/h</div>
          <div>用时 <span id="hud-time" style="font-weight:700;">0.0</span> s</div>
        </div>
        <div style="position:absolute;top:12px;right:14px;background:rgba(255,255,255,.85);border-radius:10px;padding:8px 14px;font-size:14px;line-height:1.7;text-align:right;">
          <div>分数 <span id="hud-score" style="font-weight:700;color:#e8590c;">0</span></div>
          <div>金币 <span id="hud-coins" style="font-weight:700;color:#b8860b;">0</span></div>
          <div id="hud-lives-wrap" style="display:none;">生命 <span id="hud-lives" style="font-weight:700;color:#d6336c;">3</span></div>
        </div>
        <div style="position:absolute;bottom:12px;left:14px;font-size:12px;color:#345;background:rgba(255,255,255,.7);border-radius:8px;padding:4px 10px;">
          A/D 转向 · W 加速 · S 刹车 · 空格跳 · R 重开 · Esc 暂停
        </div>
        <div style="position:absolute;bottom:12px;right:14px;display:flex;gap:8px;pointer-events:auto;">
          <button id="hud-mute" style="padding:6px 12px;border:none;border-radius:8px;background:rgba(255,255,255,.85);color:#345;">🔊</button>
          <button id="hud-pause" style="padding:6px 12px;border:none;border-radius:8px;background:rgba(255,255,255,.85);color:#345;">暂停</button>
        </div>
        <div id="hud-gate-info" style="position:absolute;top:12px;left:50%;transform:translateX(-50%);background:rgba(255,255,255,.85);border-radius:10px;padding:6px 14px;font-size:13px;display:none;">
          旗门 <span id="hud-gates">0/30</span> · 罚时 <span id="hud-penalty">0.0</span>s
        </div>
        <div id="hud-ws-badge" style="position:absolute;bottom:52px;left:14px;font-size:12px;padding:3px 10px;border-radius:8px;background:rgba(255,255,255,.7);color:#5a6b80;">
          手柄未连接
        </div>
      </div>
    `);
    this.hud = {
      speed: this.screenRoot.querySelector('#hud-speed'),
      time: this.screenRoot.querySelector('#hud-time'),
      score: this.screenRoot.querySelector('#hud-score'),
      coins: this.screenRoot.querySelector('#hud-coins'),
      livesWrap: this.screenRoot.querySelector('#hud-lives-wrap'),
      lives: this.screenRoot.querySelector('#hud-lives'),
      gateInfo: this.screenRoot.querySelector('#hud-gate-info'),
      gates: this.screenRoot.querySelector('#hud-gates'),
      penalty: this.screenRoot.querySelector('#hud-penalty'),
      wsBadge: this.screenRoot.querySelector('#hud-ws-badge'),
      mute: this.screenRoot.querySelector('#hud-mute'),
      pause: this.screenRoot.querySelector('#hud-pause'),
    };
    this.hud.mute.onclick = () => this.emit('mute');
    this.hud.pause.onclick = () => this.emit('pause');
  }

  updateHUD({ speed, timeMs, score, coins, lives, totalGates, gatesPassed, penaltyMs, wsConnected }) {
    if (!this.hud) return;
    this.hud.speed.textContent = Math.round(speed * 3.6);
    this.hud.time.textContent = (timeMs / 1000).toFixed(1);
    this.hud.score.textContent = score;
    this.hud.coins.textContent = coins;
    if (lives != null) {
      this.hud.livesWrap.style.display = '';
      this.hud.lives.textContent = lives;
    } else {
      this.hud.livesWrap.style.display = 'none';
    }
    if (totalGates != null) {
      this.hud.gateInfo.style.display = '';
      this.hud.gates.textContent = `${gatesPassed}/${totalGates}`;
      this.hud.penalty.textContent = (penaltyMs / 1000).toFixed(1);
    } else {
      this.hud.gateInfo.style.display = 'none';
    }
    this.hud.wsBadge.textContent = wsConnected ? '手柄已连接 ✓' : '手柄未连接（键盘可玩）';
    this.hud.wsBadge.style.color = wsConnected ? '#2b8a3e' : '#5a6b80';
  }

  // ---- 暂停遮罩 ----
  showPause({ onResume, onRestart, onQuit }) {
    this.showModal(`
      <div style="background:#fff;border-radius:14px;padding:24px 28px;text-align:center;box-shadow:0 12px 40px rgba(20,50,90,.2);">
        <div style="font-size:18px;font-weight:800;margin-bottom:16px;">已暂停</div>
        <div style="display:flex;gap:10px;justify-content:center;">
          <button id="pause-resume" style="padding:8px 18px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">继续</button>
          <button id="pause-restart" style="padding:8px 18px;border:none;border-radius:8px;background:#e6edf5;color:#345;">重开</button>
          <button id="pause-quit" style="padding:8px 18px;border:none;border-radius:8px;background:#e6edf5;color:#345;">退出</button>
        </div>
      </div>
    `);
    this.modalRoot.querySelector('#pause-resume').onclick = () => { this.hideModal(); onResume(); };
    this.modalRoot.querySelector('#pause-restart').onclick = () => { this.hideModal(); onRestart(); };
    this.modalRoot.querySelector('#pause-quit').onclick = () => { this.hideModal(); onQuit(); };
  }

  // ---- 结算页 ----
  showResult({ result, rankInfo, onRetry, onRetryUpload, onLobby }) {
    const isEndless = result.mode === 'endless';
    const mainValue = isEndless ? `${result.score} 分` : formatTime(result.timeMs);
    const extraRows = [
      ['距离', `${result.distanceM} m`],
      ['金币', `${result.coins}`],
      ...(result.mode === 'slalom'
        ? [['通过旗门', `${result.gatesPassed}/${result.mode ? 30 : 30}`], ['漏门罚时', `${(result.penaltyMs / 1000).toFixed(1)} s`]]
        : result.mode === 'time'
          ? [['罚时', `${(result.penaltyMs / 1000).toFixed(1)} s`]]
          : []),
    ];
    this.showScreen(`
      <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(180deg,#bfe3ff,#eaf5ff);">
        <div style="background:#fff;border-radius:16px;padding:24px 30px;width:min(420px,92vw);text-align:center;box-shadow:0 12px 40px rgba(20,50,90,.18);">
          <div style="font-size:16px;font-weight:700;color:#5a6b80;">${isEndless ? '滑行结束' : '抵达终点'}</div>
          <div style="font-size:40px;font-weight:800;color:#2f6fed;margin:6px 0;">${mainValue}</div>
          <table style="margin:10px auto;font-size:13px;color:#345;border-collapse:collapse;">
            ${extraRows.map(([k, v]) => `<tr><td style="color:#8aa;padding:2px 10px;">${k}</td><td style="padding:2px 10px;font-weight:600;">${v}</td></tr>`).join('')}
          </table>
          <div id="result-rank" style="font-size:13px;margin:10px 0;color:#5a6b80;"></div>
          <div id="result-upload" style="font-size:12px;min-height:18px;margin-bottom:12px;"></div>
          <div style="display:flex;gap:10px;justify-content:center;">
            <button id="result-retry" style="padding:9px 18px;border:none;border-radius:8px;background:#2f6fed;color:#fff;">再来一局</button>
            <button id="result-upload-btn" style="padding:9px 18px;border:none;border-radius:8px;background:#e6edf5;color:#345;">重传成绩</button>
            <button id="result-lobby" style="padding:9px 18px;border:none;border-radius:8px;background:#e6edf5;color:#345;">返回大厅</button>
          </div>
        </div>
      </div>
    `);
    const rankEl = this.screenRoot.querySelector('#result-rank');
    const uploadEl = this.screenRoot.querySelector('#result-upload');
    if (rankInfo?.ok) {
      rankEl.innerHTML = `排名 <b style="color:#e8590c;">#${rankInfo.rank ?? '—'}</b> · 历史最佳 ${rankInfo.best != null ? (isEndless ? rankInfo.best + ' 分' : formatTime(rankInfo.best)) : '—'}`;
      uploadEl.textContent = '成绩已上传 ✓';
      uploadEl.style.color = '#2b8a3e';
    } else {
      rankEl.textContent = '';
      uploadEl.textContent = `成绩上传失败：${rankInfo?.error || '未知'}`;
      uploadEl.style.color = '#d6336c';
    }
    this.screenRoot.querySelector('#result-retry').onclick = () => onRetry();
    this.screenRoot.querySelector('#result-lobby').onclick = () => onLobby();
    this.screenRoot.querySelector('#result-upload-btn').onclick = () => onRetryUpload();
  }

  // ---- 轻提示（toast）----
  toast(text, ms = 2200) {
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);background:rgba(20,30,45,.85);color:#fff;padding:8px 16px;border-radius:8px;font-size:13px;z-index:99;transition:opacity .3s;';
    document.body.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; }, ms - 300);
    setTimeout(() => t.remove(), ms);
  }
}

function formatTime(ms) {
  const s = ms / 1000;
  return `${Math.floor(s)}.${String(Math.round((s % 1) * 10))}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
