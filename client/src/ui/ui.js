// HexRush UI：登录、赛制大厅、排行榜、手机配对、装载、HUD、暂停与竞速结算。
// 原生 DOM 实现；不引用任何在线字体、样式或脚本，离线局域网可用。
import QRCode from 'qrcode';
import { SHIPS, getShip, normalizeShipId } from '../ship-catalog.js';
// v7.4 单机实时地图：复用联机端同一套环道投影与 Canvas 绘制（arena/js/map.js）。
import { TrackMap } from '../../public/arena/js/map.js';
import { desktopRuntime, desktopMode } from '../config.js';

let trackDataPromise = null;
function loadTrackData() {
  if (!trackDataPromise) {
    trackDataPromise = fetch('./hexgl/data/arena-track.json')
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return trackDataPromise;
}

export function formatTime(ms) {
  const n = Number(ms);
  if (ms == null || !Number.isFinite(n) || n < 0) return '--:--.---';
  const total = Math.floor(n);
  const m = Math.floor(total / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const r = total % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** v7.2 成就星级字形：n 星（0–3）→ "★★☆"。 */
export function starGlyphs(n) {
  const v = Math.max(0, Math.min(3, Math.round(Number(n) || 0)));
  return '★'.repeat(v) + '☆'.repeat(3 - v);
}

const BRAND = `
  <span class="brand">
    <span class="brand-mark"></span>
    <span class="brand-word"><b>HEXRUSH</b><span>极速光轨 · 反重力竞速</span></span>
  </span>`;

export class UI {
  constructor(root) {
    this.root = root;
    this.hud = null;
    this._pairStatus = null;
    this._resultEls = null;
    this.root.innerHTML = '<div id="ui-root"></div><div id="ui-modal" class="hr-hidden"></div>';
    this.screenRoot = this.root.querySelector('#ui-root');
    this.modalRoot = this.root.querySelector('#ui-modal');
    this.toastHost = document.createElement('div');
    this.toastHost.className = 'hr-toast-host';
    document.body.appendChild(this.toastHost);
  }

  showScreen(html, { hud = false } = {}) {
    this.screenRoot.innerHTML = html;
    this.screenRoot.className = hud ? 'is-hud' : '';
    if (!hud) this.hud = null;
  }

  hideScreen() {
    this.screenRoot.innerHTML = '';
    this.screenRoot.className = '';
    this.hud = null;
  }

  showModal(html) {
    this.modalRoot.innerHTML = html;
    this.modalRoot.classList.remove('hr-hidden');
  }

  hideModal() {
    this.modalRoot.classList.add('hr-hidden');
    this.modalRoot.innerHTML = '';
  }

  toast(text, kind = 'info', ms = 2400) {
    if (!this.toastHost) return;
    const el = document.createElement('div');
    el.className = `hr-toast${kind === 'error' ? ' is-error' : kind === 'ok' ? ' is-ok' : ''}`;
    el.textContent = text;
    this.toastHost.appendChild(el);
    setTimeout(() => { el.classList.add('is-leaving'); }, Math.max(200, ms - 260));
    setTimeout(() => { el.remove(); }, ms);
  }

  // ------------------------------ 登录 / 注册 ------------------------------
  showLogin(onSubmit) {
    const rt = desktopRuntime();
    const online = desktopMode() === 'online';
    const authNote = rt
      ? (online
        ? `在线模式 · 已连接 ${escapeHtml(rt.serverUrl || '联机服务器')}，登录后成绩写入联机服务器排行榜；手机手柄由后端配对。`
        : (rt.onlineError
          ? `离线模式 · 联机配置未生效：${escapeHtml(rt.onlineError)}`
          : '离线模式 · 账号与成绩仅保存在本机，可在菜单「联机 → 服务器设置…」启用在线榜。'))
      : '演示环境 · 账号与成绩存储在本机后端。首次使用请先注册；';
    this.showScreen(`
      <div class="hr-screen">
        <div class="login-screen">
          <section class="login-hero">
            <div class="login-hero-top">
              ${BRAND}
              <span class="hero-status"><i></i>LOCAL CIRCUIT · ONLINE READY</span>
            </div>
            <div class="hero-copy">
              <p class="hero-kicker">ANTI-GRAVITY RACING LEAGUE // SEASON 26</p>
              <h1>
                <span class="hero-outline">HEXRUSH</span>
                <span class="hero-solid">极速<em>光轨</em></span>
              </h1>
              <p class="hero-desc">驾驶反重力赛艇掠过深空全息赛道的霓虹光轨。PC 大屏负责竞速，手机浏览器变成方向盘与推进器，用真实轮询延迟一较高下。</p>
              <div class="hero-stats">
                <div class="hero-stat"><b>HexGL</b><span>开源 WebGL 竞速内核</span></div>
                <div class="hero-stat"><b>3 FORMATS</b><span>单圈 / 三圈 / 高难大奖赛</span></div>
          <div class="hero-stat"><b>PHONE LINK</b><span>陀螺仪转向 · 按键漂移</span></div>
              </div>
            </div>
            <div class="hero-foot">
              <span>POWERED BY HEXGL · ORIGINAL ENGINE BY BKCORE</span>
              <a href="#" id="login-about">引擎与许可</a>
            </div>
          </section>
          <section class="login-panel">
            <div class="auth-card">
              <div class="auth-head"><h2>车手登录</h2><span>${rt ? (online ? 'ONLINE LEAGUE' : 'OFFLINE MODE') : 'PILOT ACCESS'}</span></div>
              <p class="auth-sub">${rt ? `当前：${online ? '在线' : '离线'}模式 · ${online ? '成绩写入联机服务器排行榜' : '成绩保存在本机档案'}。` : '登录后成绩会写入赛道排行榜；没有账号可直接注册。'}</p>
              <div class="auth-tabs" role="tablist">
                <button class="auth-tab is-active" id="tab-login" type="button">登录</button>
                <button class="auth-tab" id="tab-register" type="button">注册新车手</button>
              </div>
              <form id="login-form" novalidate>
                <label class="auth-field"><span>车手用户名</span><input id="username" autocomplete="username" maxlength="32" placeholder="3–32 位字母、数字或下划线" /></label>
                <label class="auth-field"><span>进入许可密码</span><input id="password" type="password" autocomplete="current-password" maxlength="64" placeholder="至少 6 位密码" /></label>
                <button class="hr-btn primary auth-submit" id="submit-btn" type="submit">进入维修区</button>
                <p class="auth-msg" id="login-msg" role="alert"></p>
              </form>
              <p class="auth-note">${authNote}${rt ? ' ' : '配置见 '}<a href="#" id="login-about2">引擎与许可</a>。</p>
            </div>
          </section>
        </div>
      </div>`);
    let mode = 'login';
    const tabLogin = this.screenRoot.querySelector('#tab-login');
    const tabReg = this.screenRoot.querySelector('#tab-register');
    const submit = this.screenRoot.querySelector('#submit-btn');
    const msg = this.screenRoot.querySelector('#login-msg');
    const switchMode = (next) => {
      mode = next;
      tabLogin.classList.toggle('is-active', next === 'login');
      tabReg.classList.toggle('is-active', next === 'register');
      submit.textContent = next === 'login' ? '进入维修区' : '注册并进入维修区';
      msg.textContent = '';
    };
    tabLogin.onclick = () => switchMode('login');
    tabReg.onclick = () => switchMode('register');
    this.screenRoot.querySelector('#login-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (submit.disabled) return;
      const username = this.screenRoot.querySelector('#username').value.trim();
      const password = this.screenRoot.querySelector('#password').value;
      if (!username || !password) {
        msg.textContent = '请输入用户名和密码。';
        return;
      }
      submit.disabled = true;
      submit.textContent = '正在校验许可…';
      msg.textContent = '';
      try {
        await onSubmit(mode, username, password);
      } catch (e) {
        msg.textContent = e.message || '登录失败，请稍后再试。';
        submit.disabled = false;
        submit.textContent = mode === 'login' ? '进入维修区' : '注册并进入维修区';
      }
    });
    const openAbout = (ev) => { ev.preventDefault(); this.showAbout(); };
    this.screenRoot.querySelector('#login-about').onclick = openAbout;
    this.screenRoot.querySelector('#login-about2').onclick = openAbout;
  }

  // ------------------------------ 赛制大厅 ------------------------------
  /**
   * 高科技风格五选一选船面板（只替换自身 DOM，不重绘整页排行榜）。
   * v7.2 皮肤商店：Feisar 免费；其余皮肤显示 ★ 价格与解锁状态，未解锁皮肤只能查看、需点击「兑换」用成就星星获取。
   */
  _shipDockHtml(rawId, shop = this._lobbyShop, ach = this._lobbyAch) {
    const active = getShip(rawId);
    // v7.5/v7.6 离线桌面版：全舰默认解锁，文案改用「独立离线版全舰开放」；在线模式与网页版按后端商店规则显示。
    const desktopStandalone = desktopMode() === 'offline';
    const skinMap = {};
    (shop?.skins || []).forEach((s) => { skinMap[s.id] = s; });
    const balance = shop?.balanceStars;
    const cards = SHIPS.map((s, i) => {
      const st = skinMap[s.id];
      const owned = !st || st.owned;
      const price = st ? st.price : 0;
      const isActive = s.id === active.id;
      const pick = !owned
        ? `<span class="ship-pick is-price">★ ${price} 兑换</span>`
        : (isActive ? '<span class="ship-pick">◆ 已选座驾</span>' : '<span class="ship-pick">选择此船</span>');
      return `
      <button class="ship-card${isActive ? ' is-active' : ''}${owned ? '' : ' is-locked'}" type="button" role="radio"
        aria-checked="${isActive}" data-ship="${s.id}" style="--ship-accent:${s.accent}">
        <span class="ship-card-top"><span class="ship-no">${String(i + 1).padStart(2, '0')}</span><span class="ship-tag">${escapeHtml(s.tag)}</span></span>
        <span class="ship-thumb"><img src="./${s.thumb}" alt="${escapeHtml(s.name)} 高科技风格渲染图" width="768" height="768" draggable="false"></span>
        <span class="ship-name"><b>${escapeHtml(s.name)}</b><small>${escapeHtml(s.en)}</small></span>
        ${pick}
      </button>`;
    }).join('');

    const st = skinMap[active.id];
    const owned = !st || st.owned;
    let detail;
    if (owned) {
      const ownNote = st ? (st.free ? '免费原厂艇 · 默认拥有'
        : (st.owned && st.pricePaid === 0 && desktopStandalone ? '独立离线版 · 默认解锁' : `已用 ★ ${st.price} 兑换 · 已拥有`)) : '';
      detail = `
      <div class="ship-detail" style="--ship-accent:${active.accent}">
        <span class="ship-detail-mark">当前座驾</span>
        <div><b>${escapeHtml(active.name)} · ${escapeHtml(active.tag)}</b><p>${escapeHtml(active.desc)}</p>${ownNote ? `<p class="ship-own-note">${escapeHtml(ownNote)}</p>` : ''}</div>
        <small>${escapeHtml(active.origin)}</small>
      </div>`;
    } else {
      const price = st.price;
      const have = balance ?? 0;
      const enough = balance != null && have >= price;
      const budgetNote = ach ? ` · 星星总产出 ${ach.totalStars} ★ = ${ach.trackCount} 地图 × 3 赛制 × 3 星` : '';
      detail = `
      <div class="ship-detail is-locked" style="--ship-accent:${active.accent}">
        <span class="ship-detail-mark">未解锁</span>
        <div><b>${escapeHtml(active.name)} · ${escapeHtml(active.tag)}</b><p>${escapeHtml(active.desc)}</p>
          <p class="ship-unlock-line">兑换需要 <b>★ ${price}</b> · 当前可用 <b>★ ${have}</b>${escapeHtml(budgetNote)}</p></div>
        <button class="hr-btn primary sm ship-unlock-btn" type="button" data-unlock-ship="${active.id}"${enough ? '' : ' disabled'}>${enough ? `兑换（${price} ★）` : `星星不足（还差 ${price - have} ★）`}</button>
      </div>`;
    }

    return `
      <div class="ship-dock-head">
        <div><p class="section-kicker">SELECT YOUR HULL // 5 SHIPS</p><h2>选择你的飞船</h2></div>
        <span class="ship-dock-note">${desktopStandalone ? 'Feisar 免费 · 独立离线版全舰开放 · 五艘飞船操控与物理完全一致' : 'Feisar 免费 · 其余皮肤用成就星星兑换 · 五艘飞船操控与物理完全一致'}</span>
      </div>
      <div class="ship-grid" role="radiogroup" aria-label="五选一飞船">${cards}</div>
      ${detail}`;
  }

  /** 兑换成功后就地刷新选船坞（不重绘整页），并把选中座驾切到新解锁皮肤。 */
  updateShopDock(shop, selectId) {
    if (shop) this._lobbyShop = shop;
    const dock = this.screenRoot.querySelector('#shipDock');
    if (!dock) return;
    if (selectId) this._lobbyShipId = normalizeShipId(selectId);
    dock.innerHTML = this._shipDockHtml(this._lobbyShipId);
  }

  /** 刷新大厅顶栏的星星钱包（可用余额 / 总产出）。 */
  updateStarWallet(progress) {
    const el = this.screenRoot.querySelector('#starWallet');
    if (!el || !progress) return;
    const bal = Number(progress.balanceStars) || 0;
    el.innerHTML = `<i>★</i><b>${bal}</b><small>/ ${progress.totalStars ?? '--'} 可产出</small>`;
    el.title = `成就星星：已获得 ${progress.earnedStars ?? 0} ★ · 已兑换花费 ${progress.spentStars ?? 0} ★ · 可用 ${bal} ★（总产出 ${progress.totalStars ?? '--'} ★）`;
  }

  showLobby({ user, modes, leaderboards, personalBest, tracks = [], trackId = 'aurora', onTrack, onPick, onPair, selectedShipId = 'feisar', onSelectShip, achievements = null, shop = null, onUnlockShip = null }) {
    const pilotName = escapeHtml(user?.nickname || user?.username || 'PILOT');
    const avatar = escapeHtml(String(user?.nickname || user?.username || 'P').slice(0, 1).toUpperCase());
    const activeTrack = tracks.find((t) => t.id === trackId) || tracks[0] || { id: 'aurora', order: 1, name: 'AURORA VEIL', nameZh: '极光回旋', subtitle: '冰蓝极光 · 六折流线长环', tagline: '', accent: '#37e6ff', lapKm: 27.2, lapSec: 92, jumps: 4, arrows: 38 };
    const trackButtons = tracks.length ? `
      <div class="track-picker" role="radiogroup" aria-label="选择赛道">
        ${tracks.map((t) => `
          <button class="track-option${t.id === activeTrack.id ? ' is-active' : ''}" type="button" role="radio" aria-checked="${t.id === activeTrack.id}" data-track="${escapeHtml(t.id)}" style="--accent:${escapeHtml(t.accent)}${t.accent2 ? `;--accent-2:${escapeHtml(t.accent2)}` : ''}">
            <span class="track-option-no">0${Number(t.order) || 1}</span>
            <b>${escapeHtml(t.name)}</b>
            <span class="track-option-zh">${escapeHtml(t.nameZh || '')}</span>
            <small>${Number(t.lapKm || 0).toFixed(1)} km · 约 ${Math.floor(Number(t.lapSec || 0) / 60)}:${String(Math.round(Number(t.lapSec || 0)) % 60).padStart(2, '0')} · ${Number(t.jumps) || 4} 飞跃</small>
          </button>`).join('')}
      </div>` : '';
    this._lobbyShipId = normalizeShipId(selectedShipId);
    this._lobbyShop = shop;
    this._lobbyAch = achievements;
    const achByMode = {};
    (achievements?.modes || []).forEach((m) => { achByMode[m.mode] = m; });
    const cards = Object.entries(modes).map(([key, m], i) => {
      const best = personalBest[key]?.best;
      const ach = achByMode[key];
      const stars = ach ? ach.stars : 0;
      const rule = ach
        ? `3★ ≤ ${formatTime(ach.threeStarMs)} · 2★ ≤ ${formatTime(ach.twoStarMs)} · 1★ ≤ ${formatTime(ach.oneStarMs)}`
        : '';
      return `
        <button class="mode-card" data-mode="${key}" type="button" style="--accent:${m.accent}">
          <div class="mode-head"><span class="mode-index">0${i + 1} / ${escapeHtml(m.code)}</span><span class="mode-laps">${m.laps} LAP${m.laps > 1 ? 'S' : ''}</span></div>
          <h2>${escapeHtml(m.label)}</h2>
          <span class="mode-en">${escapeHtml(m.en)} · ${escapeHtml(m.tune)}</span>
          <p class="mode-desc">${escapeHtml(m.desc)}</p>
          <div class="mode-ach"><span class="mode-stars" aria-label="当前成就 ${stars} / 3 星">${starGlyphs(stars)}</span><small>${rule || '完赛后按用时结算 0–3 星'}</small></div>
          <div class="mode-foot">
            <span class="mode-best"><span>个人最佳总用时</span><b>${best != null ? formatTime(best) : '--:--.---'}</b></span>
            <span class="mode-go">发车 <i>→</i></span>
          </div>
        </button>`;
    }).join('');

    const wallet = shop
      ? `<span class="star-wallet" id="starWallet" title="成就星星：已获得 ${shop.earnedStars ?? 0} ★ · 已兑换花费 ${shop.spentStars ?? 0} ★ · 可用 ${shop.balanceStars ?? 0} ★（总产出 ${shop.totalStars ?? '--'} ★）"><i>★</i><b>${shop.balanceStars ?? 0}</b><small>/ ${shop.totalStars ?? '--'} 可产出</small></span>`
      : '<span class="star-wallet" id="starWallet" title="成就星星（后端未就绪）"><i>★</i><b>--</b></span>';

    const boards = Object.entries(modes).map(([key, m]) => {
      const rows = (leaderboards[key]?.entries || []).slice(0, 5).map((e, i) => `
        <tr>
          <td class="rank">${String(i + 1).padStart(2, '0')}</td>
          <td>${escapeHtml(e.nickname || e.username || `车手#${e.userId ?? '?'}`)}</td>
          <td class="time">${formatTime(e.totalMs)}</td>
        </tr>`).join('');
      return `
        <section class="board-card" style="--accent:${m.accent}">
          <div class="board-title"><b>${escapeHtml(m.label)} · 最快车手</b><span>TOP 5</span></div>
          <table class="board-table">
            <thead><tr><th>POS</th><th>PILOT</th><th>TOTAL TIME</th></tr></thead>
            <tbody>${rows || '<tr><td class="empty" colspan="3">暂无完赛记录，等待首位车手</td></tr>'}</tbody>
          </table>
        </section>`;
    }).join('');

    const rt = desktopRuntime();
    const online = desktopMode() === 'online';
    const modeChip = rt
      ? `<span class="desktop-mode-chip${online ? ' is-online' : ''}" title="${online ? escapeHtml(rt.serverUrl || '') : (rt.onlineError ? escapeHtml(rt.onlineError) : '离线单机模式')}">${online ? '在线' : '离线'}${online && rt.serverUrl ? ` · ${escapeHtml(String(rt.serverUrl).replace(/^https?:\/\//, ''))}` : ''}</span>`
      : '';
    const arenaBtn = online ? '<button class="hr-btn sm" id="btn-arena" type="button">联机大厅</button>' : '';
    this.showScreen(`
      <div class="hr-screen lobby-screen">
        <header class="lobby-nav">
          ${BRAND}
          <div class="lobby-actions">
            ${modeChip}
            ${wallet}
            <span class="pilot-chip"><i>${avatar}</i>${pilotName}</span>
            ${arenaBtn}
            <button class="hr-btn primary sm" id="btn-pair" type="button">连接手机手柄</button>
            <button class="hr-btn sm" id="btn-rules" type="button">操作说明</button>
            <button class="hr-btn ghost sm" id="btn-about" type="button">引擎与许可</button>
            <button class="hr-btn ghost sm" id="btn-logout" type="button">退出</button>
          </div>
        </header>
        <section class="lobby-hero">
          <div>
            <p class="section-kicker">CHOOSE YOUR RACE FORMAT // ${escapeHtml(activeTrack.name)}</p>
            <h1>选择赛制，踩下推进器。</h1>
            <p>所有赛制都在 v8 五条未来赛道中选择的一条举行：每条赛道全长 21–27 km、单圈约 1 分 30 秒，设有 4 处可飞跃的能量闸与 30+ 方向箭头。当前赛道：<b>${escapeHtml(activeTrack.name)} · ${escapeHtml(activeTrack.nameZh || '')}</b>。${escapeHtml(activeTrack.tagline || '')} 按完赛总用时从快到慢排名；每场按用时评定 0–3 星成就，积攒星星可在选船坞兑换新皮肤（Feisar 免费）。手机连接后以陀螺仪倾斜转向，并用大按钮漂移。</p>
          </div>
          <div class="track-tag" style="--accent:${escapeHtml(activeTrack.accent)}"><b>TRACK 0${Number(activeTrack.order) || 1} · ${escapeHtml(activeTrack.name)}</b><span>${escapeHtml(activeTrack.nameZh || '')} · ${escapeHtml(activeTrack.subtitle || '')}</span></div>
        </section>
        ${trackButtons}
        <section class="mode-grid" aria-label="竞速赛制">${cards}</section>
        <section id="shipDock" class="ship-dock" aria-label="选择飞船">${this._shipDockHtml(this._lobbyShipId)}</section>
        <div class="boards-head"><h3>赛道荣誉榜</h3><span>每个账号仅展示个人最佳 · 数据来自后端 /api/leaderboard</span></div>
        <section class="boards-grid" aria-label="各赛制排行榜">${boards}</section>
        <footer class="lobby-foot">
          <span>HEXRUSH · 课程演示项目 · 引擎：HexGL by Thibaut “BKcore” Despoulain</span>
          <span id="lobby-build">3 FORMATS · 4 SHORTCUTS · PC + GYRO PHONE</span>
        </footer>
      </div>`);
    this.screenRoot.querySelectorAll('[data-mode]').forEach((el) => {
      el.addEventListener('click', () => onPick(el.dataset.mode));
    });
    this.screenRoot.querySelectorAll('[data-track]').forEach((el) => {
      el.addEventListener('click', () => {
        if (typeof onTrack === 'function' && el.dataset.track !== activeTrack.id) onTrack(el.dataset.track);
      });
    });
    const dock = this.screenRoot.querySelector('#shipDock');
    dock.addEventListener('click', (ev) => {
      // 先处理「兑换」按钮（未解锁皮肤详情里的 ★ 兑换）
      const unlockBtn = ev.target.closest ? ev.target.closest('[data-unlock-ship]') : null;
      if (unlockBtn && dock.contains(unlockBtn)) {
        if (unlockBtn.disabled) return;
        const unlockId = normalizeShipId(unlockBtn.dataset.unlockShip);
        unlockBtn.disabled = true;
        unlockBtn.textContent = '兑换中…';
        if (typeof onUnlockShip === 'function') onUnlockShip(unlockId);
        return;
      }
      const card = ev.target.closest ? ev.target.closest('[data-ship]') : null;
      if (!card || !dock.contains(card)) return;
      const nextId = normalizeShipId(card.dataset.ship);
      const skin = (this._lobbyShop?.skins || []).find((s) => s.id === nextId);
      const locked = !!skin && !skin.owned;
      this._lobbyShipId = nextId;
      dock.innerHTML = this._shipDockHtml(nextId);
      const refocus = dock.querySelector(`[data-ship="${nextId}"]`);
      if (refocus) refocus.focus({ preventScroll: true });
      if (locked) {
        // 未解锁皮肤仅可查看：不切换座驾，详情面板给出兑换入口
        this.toast(`${getShip(nextId).name} 尚未解锁 · 可用 ★ ${skin.price} 兑换`, 'info', 2200);
        return;
      }
      if (typeof onSelectShip === 'function') onSelectShip(nextId);
    });
    this.screenRoot.querySelector('#btn-pair').onclick = () => onPair();
    const arenaBtnEl = this.screenRoot.querySelector('#btn-arena');
    if (arenaBtnEl) arenaBtnEl.onclick = () => { location.href = `./arena/index.html${location.search}`; };
    this.screenRoot.querySelector('#btn-rules').onclick = () => this.showRules();
    this.screenRoot.querySelector('#btn-about').onclick = () => this.showAbout();
    this.screenRoot.querySelector('#btn-logout').onclick = () => this.emitLogout();
  }

  emitLogout() {
    if (typeof this.onLogout === 'function') this.onLogout();
  }

  showRules() {
    this.showModal(`
      <div class="glass-card modal-card">
        <p class="modal-kicker">DRIVER BRIEFING</p>
        <h2>驾驶舱操作说明</h2>
        <div class="rules-grid">
          <div class="rule-row"><b>PC 键盘</b><span><kbd>W</kbd>/<kbd>↑</kbd> 推进 · <kbd>S</kbd>/<kbd>↓</kbd> 刹车 · <kbd>A</kbd><kbd>D</kbd>/<kbd>←</kbd><kbd>→</kbd> 转向 · 按住 <kbd>Space</kbd> + 方向键漂移，松开释放短促氮气<br><kbd>Q</kbd>/<kbd>E</kbd> 左右空气制动 · <kbd>Esc</kbd>/<kbd>P</kbd> 暂停 · <kbd>R</kbd> 重开</span></div>
          <div class="rule-row"><b>手机陀螺仪</b><span>横屏握持，左右倾角控制方向（不需要摇杆），前倾推进、后仰刹车；顶部可随时校准中立位。若浏览器不提供体感权限，请改用电脑键盘。</span></div>
          <div class="rule-row"><b>手机按键</b><span>按住右侧「推进」、左侧「刹车」或紫色「漂移」按钮。漂移时配合倾斜方向，松开后获得 mini-boost；撞墙时手机会收到撞击振动脉冲（取决于浏览器是否支持振动 API）。</span></div>
          <div class="rule-row"><b>极光回旋规则</b><span>倒计时结束计时开始。驶过蓝色氮气带会获得短时加速；三圈赛以冲过终点线的总用时排名。赛道新增霜冠天脊、极光山脊、霓虹低槽三处大落差与四条窄口近道，入口呈锐角，建议刹车或漂移切入。</span></div>
          <div class="rule-row"><b>三种赛制</b><span>单圈冲刺：1 圈新秀调校。三圈正赛：3 圈新秀调校。极速大奖赛：3 圈专业调校，更高极速与更灵敏转向。</span></div>
        </div>
        <div class="modal-actions"><button class="hr-btn primary" id="rules-close" type="button">明白，准备发车</button></div>
      </div>`);
    this.modalRoot.querySelector('#rules-close').onclick = () => this.hideModal();
  }

  showAbout() {
    this.showModal(`
      <div class="glass-card modal-card">
        <p class="modal-kicker">OPEN SOURCE CREDITS</p>
        <h2>HexGL · 开源竞速内核</h2>
        <p>本项目的竞速玩法来自 <b>HexGL</b>，由 Thibaut “BKcore” Despoulain 创作：Three.js / WebGL 实现的未来反重力赛车。本项目通过公开条目 <b>opensourcegames/entries/hexgl.md</b> 选取并集成该游戏，并在 Cityscape 与 Feisar 之上叠加自研的 Aurora Vertigo 地形/近道、漂移物理、Aero Kit 与霓虹场景；账号、排行榜、WebSocket 网关与手机手柄由 HexRush 项目补充。</p>
        <div class="about-links">
          <a href="https://github.com/BKcore/HexGL" target="_blank" rel="noopener noreferrer">HexGL 上游仓库</a>
          <a href="https://github.com/Trilarion/opensourcegames/blob/master/entries/hexgl.md" target="_blank" rel="noopener noreferrer">opensourcegames 条目</a>
          <a href="http://hexgl.bkcore.com/" target="_blank" rel="noopener noreferrer">原作者演示站</a>
        </div>
        <p class="license-note">许可提示：HexGL 仓库根许可为 MIT；部分源文件头与图形资源标注 CC BY-NC 3.0（署名-非商业性使用），音频许可见上游 audio/LICENSE。本项目仅用于非商业课程演示，不在游戏内接入任何统计、广告或社交脚本；完整声明随产物保存在 hexgl 目录与 docs/third-party-notices.md。</p>
        <div class="modal-actions"><button class="hr-btn primary" id="about-close" type="button">返回维修区</button></div>
      </div>`);
    this.modalRoot.querySelector('#about-close').onclick = () => this.hideModal();
  }

  // ------------------------------ 手机配对 ------------------------------
  async showPair({ code, controllerUrl, onStatus, onBack }) {
    // v8.4 内置手机手柄仅离线桌面版；v7.6 在线桌面版走后端配对（扫码即用，无需本地证书引导）。
    const desktopStandalone = desktopMode() === 'offline';
    this.showScreen(`
      <div class="hr-screen center-screen">
        <div class="glass-card pair-card">
          <p class="modal-kicker">REMOTE LINK // 4-DIGIT CODE</p>
          <h2>把手机变成竞速方向盘</h2>
          <p class="pair-sub">${desktopStandalone
            ? '手机与电脑连接同一 Wi‑Fi 或热点，用系统相机 / Chrome / Edge / Safari 扫码。首次使用按引导安装一次 HexRush 根证书即可启用陀螺仪，无需安装 App。'
            : '手机与电脑连接同一局域网或热点，用 <b style="color:var(--mint)">微信扫一扫</b> 扫描二维码即可打开竞速手柄，无需安装 App。'}</p>
          <div class="pair-code" id="pair-code">${escapeHtml(code)}</div>
          <div class="pair-qr" id="pair-qr"><span style="color:var(--dim);font-size:11px">正在生成二维码…</span></div>
          <div class="pair-link"><code id="pair-url">${escapeHtml(controllerUrl)}</code><button class="hr-btn ghost sm" id="pair-copy" type="button">复制链接</button></div>
          <p class="pair-warning" id="pair-warning" hidden></p>
          <div class="pair-status" id="pair-status">正在连接网关，等待手机手柄…</div>
          <div class="pair-actions">
            <button class="hr-btn ghost" id="pair-back" type="button">返回大厅</button>
            <button class="hr-btn primary" id="pair-enter" type="button" disabled>配对后进入大厅</button>
          </div>
          <p class="pair-tip">${desktopStandalone
            ? '请用手机系统浏览器打开，不要使用微信内置浏览器。首次连接：扫码 → 下载并信任 HexRush 本地根证书（仅公开证书）→ 打开体感手柄 → 点击「启用体感并开始」。电脑防火墙首次弹窗请选择允许「专用网络」；手机与电脑必须连接同一个 Wi‑Fi / 热点。手机只负责陀螺仪转向与推进/刹车/漂移，不显示游戏画面。'
            : '推荐使用支持体感与振动的手机浏览器扫码（Android Chrome / Edge 等），如微信提示非官方网页，选择继续访问即可。手机只使用陀螺仪体感转向，不提供虚拟摇杆；若内置浏览器不提供体感权限，请改用系统浏览器或电脑键盘。电脑防火墙需允许手柄 HTTP 端口与 WS 网关端口。'}</p>
        </div>
      </div>`);
    const statusEl = this.screenRoot.querySelector('#pair-status');
    const enterBtn = this.screenRoot.querySelector('#pair-enter');
    this.screenRoot.querySelector('#pair-back').onclick = () => onBack();
    enterBtn.onclick = () => onBack();
    const copyBtn = this.screenRoot.querySelector('#pair-copy');
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(controllerUrl);
        copyBtn.textContent = '已复制 ✓';
      } catch (e) {
        const area = document.createElement('textarea');
        area.value = controllerUrl;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        try { document.execCommand('copy'); copyBtn.textContent = '已复制 ✓'; } catch (err) { copyBtn.textContent = '请手动复制'; }
        area.remove();
      }
      setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = '复制链接'; }, 2200);
    };
    try {
      const parsed = new URL(controllerUrl, location.href);
      if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)) {
        const warn = this.screenRoot.querySelector('#pair-warning');
        warn.hidden = false;
        warn.textContent = '未检测到手机可访问的局域网 IP：当前链接只在本机有效。请把电脑连接到 Wi-Fi/热点，或设置环境变量 GATEWAY_PUBLIC_HOST 后重新申请配对码。';
      }
    } catch (e) { /* URL 异常交给二维码/复制兜底 */ }
    this._pairStatus = (text, cls = '') => {
      if (!statusEl || !statusEl.isConnected) return;
      statusEl.textContent = text;
      statusEl.className = `pair-status${cls ? ' is-' + cls : ''}`;
      enterBtn.disabled = cls !== 'ok';
      enterBtn.textContent = cls === 'ok' ? '手柄已连接 · 返回大厅' : '配对后进入大厅';
    };
    if (typeof onStatus === 'function') onStatus(this._pairStatus);
    try {
      const qrDataUrl = await QRCode.toDataURL(controllerUrl, { margin: 1, width: 240, color: { dark: '#041020', light: '#ffffff' } });
      const box = this.screenRoot.querySelector('#pair-qr');
      if (box) {
        box.innerHTML = '';
        const img = document.createElement('img');
        img.src = qrDataUrl;
        img.alt = '手机手柄页二维码';
        box.appendChild(img);
      }
    } catch (e) {
      const box = this.screenRoot.querySelector('#pair-qr');
      if (box) {
        box.innerHTML = '';
        const pre = document.createElement('pre');
        pre.textContent = controllerUrl;
        box.appendChild(pre);
      }
    }
  }

  // ------------------------------ 资源装载 ------------------------------
  showLoading({ modeKey, mode, percent = 0, ship = null }) {
    const shipLine = ship
      ? `<p class="load-ship" style="--ship-accent:${ship.accent}"><span>当前座驾</span><b>${escapeHtml(ship.name)}</b><small>${escapeHtml(ship.tag)} · 操控与物理参数与其余四艘完全一致</small></p>`
      : '';
    this.showScreen(`
      <div class="hr-screen center-screen">
        <div class="glass-card load-card">
          <div class="load-kicker">LOADING CIRCUIT // ${escapeHtml(mode.code)}</div>
          <h2>${escapeHtml(mode.label)} · 正在装载 Aurora Vertigo</h2>
          <p>正在预热引擎、重塑霜冠天脊与极光山脊，并焊接四条窄口近道。首次进入需加载纹理与几何体，请稍候。</p>
          ${shipLine}
          <div class="load-bar"><div class="load-fill" id="load-fill" style="width:${Math.max(3, Math.min(100, percent))}%"></div></div>
          <div class="load-meta"><span id="load-label">初始化 WebGL 渲染器</span><span id="load-percent">${Math.max(0, Math.min(100, Math.round(percent)))}%</span></div>
        </div>
      </div>`);
  }

  updateLoading(percent) {
    const fill = this.screenRoot.querySelector('#load-fill');
    const label = this.screenRoot.querySelector('#load-percent');
    const text = this.screenRoot.querySelector('#load-label');
    if (fill) fill.style.width = `${Math.max(3, Math.min(100, percent))}%`;
    if (label) label.textContent = `${Math.round(percent)}%`;
    if (text && percent >= 95) text.textContent = '赛道就绪 · 等待发车指令';
    if (text && percent >= 35 && percent < 95) text.textContent = '正在解码赛道纹理与赛艇模型';
  }

  // ------------------------------ 竞速 HUD ------------------------------
  showHUD(mode, ship = null) {
    const shipPill = ship
      ? `<span class="hud-ship-pill" style="--ship-accent:${ship.accent}">座驾 · ${escapeHtml(ship.name)}</span>`
      : '';
    this.showScreen(`
      <div class="hud-layer">
        <span class="hud-corner tl"></span><span class="hud-corner tr"></span><span class="hud-corner bl"></span><span class="hud-corner br"></span>
        <div class="hud-brandline">
          <span class="hud-logo">HEX<em>RUSH</em></span>
          <span class="hud-mode-pill" style="--accent:${mode.accent}"><i></i>${escapeHtml(mode.label)} · ${mode.laps} 圈</span>
          ${shipPill}
        </div>
        <div class="hud-clock">
          <span>RACE TIME</span>
          <b id="hud-time" class="hr-mono">00:00.000</b>
        </div>
        <div class="hud-lapbox">
          <div class="hud-lap-count"><span>LAP</span><b class="hr-mono"><em id="hud-lap">1</em><small>/<i id="hud-lap-total">${mode.laps}</i></small></b></div>
          <span class="hud-best" id="hud-best-lap">BEST --:--.---</span>
        </div>
        <div class="hud-cluster">
          <span class="hud-chip is-off" id="hud-link">键盘模式 · 手机未连接</span>
          <button class="hud-pause-btn" id="hud-pause" type="button">Ⅱ 暂停 <span style="opacity:.55">ESC</span></button>
        </div>
        <div class="hud-drift" id="hud-drift">
          <div class="hud-drift-head"><span>DRIFT CHARGE</span><b id="hud-drift-state">SPACE · 按住漂移</b></div>
          <div class="hud-drift-track"><i id="hud-drift-fill"></i></div>
          <small>漂移过弯充能 · 松开释放 mini-boost</small>
        </div>
        <aside class="hud-map" id="hud-map" aria-label="实时赛道地图">
          <div class="hud-map-head">
            <span class="hud-map-title"><i></i>LIVE TRACK MAP</span>
            <b id="hud-map-count">1 艘</b>
          </div>
          <div class="hud-map-canvas"><canvas id="hud-map-canvas" width="236" height="176"></canvas></div>
          <ul class="hud-map-legend" id="hud-map-legend"></ul>
        </aside>
        <p class="hud-help"><b>W/↑</b> 推进　<b>S/↓</b> 刹车　<b>A/D</b> 转向　<b>Space</b> 漂移　<b>Q/E</b> 空气制动<br>手机：陀螺仪倾斜转向 · 按住「漂移」/ 推进 / 刹车</p>
      </div>`, { hud: true });
    this.hud = {
      link: this.screenRoot.querySelector('#hud-link'),
      pause: this.screenRoot.querySelector('#hud-pause'),
      time: this.screenRoot.querySelector('#hud-time'),
      lap: this.screenRoot.querySelector('#hud-lap'),
      lapTotal: this.screenRoot.querySelector('#hud-lap-total'),
      best: this.screenRoot.querySelector('#hud-best-lap'),
      drift: this.screenRoot.querySelector('#hud-drift'),
      driftState: this.screenRoot.querySelector('#hud-drift-state'),
      driftFill: this.screenRoot.querySelector('#hud-drift-fill'),
      map: null,
      legend: this.screenRoot.querySelector('#hud-map-legend'),
      mapCount: this.screenRoot.querySelector('#hud-map-count'),
      shipAccent: (ship && ship.accent) || '#5ce8ff',
      _legendSig: '',
    };
    const mapCanvas = this.screenRoot.querySelector('#hud-map-canvas');
    if (mapCanvas) {
      loadTrackData().then((track) => {
        if (!track || !this.hud || this.hud.map) return;
        const canvas = this.screenRoot.querySelector('#hud-map-canvas');
        if (!canvas) return;
        try {
          this.hud.map = new TrackMap(canvas, track, { padding: 14, labels: false });
          this.hud.map.resize();
        } catch (e) { this.hud.map = null; }
      });
    }
    this.hud.pause.onclick = () => { if (typeof this.onPause === 'function') this.onPause(); };
  }

  /** v7.4 实时地图：本地赛艇 + 训练幽灵船的位置/朝向/排名，随遥测 20Hz 刷新。 */
  _updateHudMap(telemetry, dnf) {
    const hud = this.hud;
    if (!hud) return;
    const hex = (v, fallback) => {
      if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return v;
      const n = Number(v);
      return Number.isFinite(n) ? `#${('000000' + (n & 0xffffff).toString(16)).slice(-6)}` : fallback;
    };
    const players = [];
    if (Number.isFinite(Number(telemetry.x)) && Number.isFinite(Number(telemetry.z))) {
      players.push({
        x: Number(telemetry.x), z: Number(telemetry.z), yaw: Number(telemetry.yaw) || 0,
        local: true, color: hud.shipAccent || '#5ce8ff',
        status: dnf ? 'dnf' : 'racing',
      });
    }
    const rivals = Array.isArray(telemetry.rivals) ? telemetry.rivals : [];
    for (const r of rivals) {
      if (!r || !Number.isFinite(Number(r.x)) || !Number.isFinite(Number(r.z))) continue;
      players.push({
        x: Number(r.x), z: Number(r.z), yaw: Number(r.yaw) || 0, local: false,
        color: hex(r.css || r.color, '#8f7cff'), status: r.status || 'racing',
      });
    }
    if (hud.map) {
      try { hud.map.draw(players, performance.now() / 1000); } catch (e) { /* canvas 不可用时仅隐藏地图 */ }
    }
    if (hud.mapCount) {
      hud.mapCount.textContent = `${players.length} 艘 · L${Math.max(1, Number(telemetry.lap) || 1)}/${Number(telemetry.maxLaps) || 1}`;
    }
    if (hud.legend) {
      const standings = Array.isArray(telemetry.standings) ? telemetry.standings : [];
      const sig = standings.map((s) => `${s.rank}:${s.id}:${s.lap}:${s.gapMeters}:${s.status}`).join('|');
      if (sig !== hud._legendSig) {
        hud._legendSig = sig;
        if (!standings.length) {
          hud.legend.innerHTML = '<li class="is-empty">地图等待遥测…</li>';
        } else {
          hud.legend.innerHTML = standings.map((s) => {
            const color = hex(s.color, s.local ? '#eafcff' : '#8f7cff');
            const shipName = (getShip(s.shipId).name || '').toUpperCase();
            const gap = s.local
              ? '本机'
              : (s.status === 'finished' ? '完赛' : `${s.gapMeters > 0 ? '+' : ''}${Math.round(Number(s.gapMeters) || 0)}m`);
            return `<li class="hud-map-row${s.local ? ' is-local' : ''}${s.status === 'finished' ? ' is-finished' : ''}" style="--racer:${color}">`
              + `<span class="hud-map-rank">${s.rank}</span>`
              + `<i class="hud-map-dot"></i>`
              + `<span class="hud-map-name"><b>${escapeHtml(s.local ? '你' : s.name)}</b><small>${escapeHtml(shipName)}</small></span>`
              + `<span class="hud-map-meta">L${s.lap} · ${escapeHtml(gap)}</span>`
              + `</li>`;
          }).join('');
        }
      }
    }
  }

  updateHUD({ mobileActive, wsConnected, dnf = false, telemetry = null }) {
    if (!this.hud) return;
    if (telemetry && telemetry.phase !== 'idle') {
      this.hud.time.textContent = formatTime(Number(telemetry.timeMs) || 0);
      this.hud.lap.textContent = String(telemetry.lap || 1);
      this.hud.lapTotal.textContent = String(telemetry.maxLaps || this.hud.lapTotal.textContent);
      this.hud.best.textContent = `BEST ${telemetry.bestLapMs ? formatTime(telemetry.bestLapMs) : '--:--.---'}`;
      const charging = !!telemetry.drifting;
      const charge = Math.max(0, Math.min(1, Number(telemetry.driftCharge) || 0));
      this.hud.drift.classList.toggle('is-active', charging);
      this.hud.drift.classList.toggle('is-ready', charge >= 0.98);
      this.hud.driftState.textContent = charging ? (charge >= 0.98 ? 'MAX · 松开释放!' : `漂移中 ${Math.round(charge * 100)}%`) : 'SPACE · 按住漂移';
      this.hud.driftFill.style.width = `${Math.round(charge * 100)}%`;
      this._updateHudMap(telemetry, dnf);
    }
    const el = this.hud.link;
    if (dnf) {
      el.textContent = '护盾归零 · 赛艇损毁';
      el.className = 'hud-chip is-dnf';
    } else if (mobileActive) {
      el.textContent = '手机手柄在线 · 实时操控';
      el.className = 'hud-chip is-on';
    } else if (wsConnected) {
      el.textContent = '手柄待输入 · 键盘可用';
      el.className = 'hud-chip';
    } else {
      el.textContent = '键盘模式 · 手机未连接';
      el.className = 'hud-chip is-off';
    }
  }

  // ------------------------------ 暂停 ------------------------------
  showPause({ onResume, onRestart, onQuit }) {
    this.showModal(`
      <div class="glass-card modal-card" style="text-align:center">
        <p class="modal-kicker">PIT STOP // PAUSED</p>
        <h2>比赛已暂停</h2>
        <p>计时器与赛艇都已冻结。继续后从当前圈数和位置接着跑，不会丢失本局进度。</p>
        <div class="modal-actions">
          <button class="hr-btn primary" id="pause-resume" type="button">继续比赛</button>
          <button class="hr-btn" id="pause-restart" type="button">重新发车</button>
          <button class="hr-btn ghost" id="pause-quit" type="button">退出到大厅</button>
        </div>
      </div>`);
    this.modalRoot.querySelector('#pause-resume').onclick = () => { this.hideModal(); onResume(); };
    this.modalRoot.querySelector('#pause-restart').onclick = () => { this.hideModal(); onRestart(); };
    this.modalRoot.querySelector('#pause-quit').onclick = () => { this.hideModal(); onQuit(); };
  }

  // ------------------------------ 结算 ------------------------------
  showResult({ mode, result, rankInfo, onRetry, onRetryUpload, onLobby }) {
    const finished = result.finished !== false;
    const laps = Array.isArray(result.lapTimesMs) ? result.lapTimesMs : [];
    const best = result.bestLapMs || (laps.length ? Math.min(...laps) : 0);
    let bestMarked = false;
    const lapHtml = laps.map((t, i) => {
      const isBest = finished && !bestMarked && t === best && laps.length > 1;
      if (isBest) bestMarked = true;
      return `<span class="result-lap${isBest ? ' is-best' : ''}">L${i + 1} <b>${formatTime(t)}</b>${isBest ? ' ★' : ''}</span>`;
    }).join('');
    const cells = finished
      ? [
          ['最快单圈', formatTime(best)],
          ['极速纪录', `${Math.round(result.topSpeedKph || 0)}<small>KM/H</small>`],
          ['氮气带触发', `${result.boostCount ?? 0}<small>次</small>`],
          ['碰撞', `${result.collisions ?? 0}<small>次</small>`],
        ]
      : [
          ['极速纪录', `${Math.round(result.topSpeedKph || 0)}<small>KM/H</small>`],
          ['氮气带触发', `${result.boostCount ?? 0}<small>次</small>`],
          ['碰撞', `${result.collisions ?? 0}<small>次</small>`],
          ['完成圈数', `${laps.length}<small>/ ${mode.laps} 圈</small>`],
        ];
    this.showScreen(`
      <div class="hr-screen center-screen">
        <div class="glass-card result-card">
          <div class="result-state${finished ? '' : ' is-dnf'}">${finished ? 'RACE COMPLETE · 已完赛' : 'SHIELD DEPLETED · 未完赛'}</div>
          <p class="result-mode">${escapeHtml(mode.label)} · ${escapeHtml(mode.en)} · ${mode.laps} 圈</p>
          <div class="result-time${finished ? '' : ' is-dnf'}">${finished ? formatTime(result.totalMs) : 'DNF · 赛艇损毁'}</div>
          ${finished ? '<div class="result-stars" id="result-stars" hidden></div>' : ''}
          ${laps.length ? `<div class="result-laps">${lapHtml}</div>` : ''}
          <div class="result-grid">${cells.map(([k, v]) => `<div class="result-cell"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
          <div class="result-rank" id="result-rank"></div>
          <div class="result-upload" id="result-upload"></div>
          <div class="modal-actions">
            <button class="hr-btn primary" id="result-retry" type="button">${finished ? '再来一局' : '重新发车'}</button>
            ${finished ? '<button class="hr-btn" id="result-upload-btn" type="button">重传成绩</button>' : ''}
            <button class="hr-btn ghost" id="result-lobby" type="button">返回大厅</button>
          </div>
        </div>
      </div>`);
    this._resultEls = {
      rank: this.screenRoot.querySelector('#result-rank'),
      upload: this.screenRoot.querySelector('#result-upload'),
      uploadBtn: this.screenRoot.querySelector('#result-upload-btn'),
      stars: this.screenRoot.querySelector('#result-stars'),
      finished,
    };
    this.setResultRank(finished ? rankInfo : { ok: false, dnf: true });
    this.screenRoot.querySelector('#result-retry').onclick = () => onRetry();
    this.screenRoot.querySelector('#result-lobby').onclick = () => onLobby();
    if (this._resultEls.uploadBtn) this._resultEls.uploadBtn.onclick = () => onRetryUpload();
  }

  setResultRank(rankInfo) {
    const els = this._resultEls;
    if (!els) return;
    const { rank, upload, uploadBtn, stars: starsEl, finished } = els;
    if (!finished) {
      rank.textContent = '护盾归零，本局不计入排行榜。';
      upload.textContent = '未完赛 · 调整过弯节奏后再挑战一次';
      upload.className = 'result-upload';
      return;
    }
    if (rankInfo?.pending) {
      rank.textContent = '正在核对圈速并写入赛道排行榜…';
      upload.textContent = '成绩上传中，请稍候';
      upload.className = 'result-upload';
      if (starsEl) { starsEl.hidden = false; starsEl.innerHTML = '<span class="result-stars-note">正在结算成就星级…</span>'; }
      if (uploadBtn) { uploadBtn.disabled = true; uploadBtn.textContent = '上传中…'; }
      return;
    }
    if (rankInfo?.ok) {
      rank.innerHTML = `当前排名 <b>#${rankInfo.rank ?? '—'}</b> · 个人最佳总用时 <b>${formatTime(rankInfo.best)}</b>${rankInfo.bestLapMs ? ` · 最快单圈 ${formatTime(rankInfo.bestLapMs)}` : ''}`;
      upload.textContent = `成绩已写入赛道排行榜 ✓${rankInfo.pointsAwarded != null ? ` · 车队积分 +${rankInfo.pointsAwarded}` : ''}`;
      upload.className = 'result-upload is-ok';
      if (uploadBtn) { uploadBtn.disabled = true; uploadBtn.textContent = '成绩已上传'; }
      if (starsEl) {
        starsEl.hidden = false;
        if (rankInfo.stars != null) {
          const n = Math.max(0, Math.min(3, Math.round(Number(rankInfo.stars) || 0)));
          const earned = rankInfo.starsTotal != null ? ` · 累计 ${rankInfo.starsTotal} ★` : '';
          const balance = rankInfo.balanceStars != null ? `（可用 ${rankInfo.balanceStars} ★）` : '';
          starsEl.innerHTML = `<span class="result-stars-glyph" data-stars="${n}" aria-label="本场成就 ${n} / 3 星">${starGlyphs(n)}</span><span class="result-stars-text">本场成就 <b>${n} / 3</b> 星${escapeHtml(earned)}${escapeHtml(balance)}</span>`;
        } else {
          starsEl.hidden = true;
        }
      }
    } else {
      rank.textContent = '';
      upload.textContent = `成绩上传失败：${rankInfo?.error || '未知原因'}，可点击「重传成绩」重试。`;
      upload.className = 'result-upload is-err';
      if (starsEl) { starsEl.hidden = false; starsEl.innerHTML = '<span class="result-stars-note">成绩登记成功后结算成就星级（需后端服务在线）</span>'; }
      if (uploadBtn) { uploadBtn.disabled = false; uploadBtn.textContent = '重传成绩'; }
    }
  }
}
