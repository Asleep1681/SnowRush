// 全局配置：API / WS 地址、竞速赛制与 HexGL 渲染参数。
export const CONFIG = {
  // Optional chaining keeps pure input/domain modules importable by Node tests
  // (import.meta.env only exists inside Vite's browser build).
  apiBase: import.meta.env?.VITE_API_BASE || '',
  wsBase: import.meta.env?.VITE_WS_URL || '',

  // 三个赛制都直接运行 HexGL 的 Cityscape 环形赛道与 timeattack 规则；
  // laps 决定圈数，difficulty=1 使用 HexGL 的高难车辆调校（更快但更敏感）。
  modes: {
    sprint: {
      code: 'SPRINT',
      label: '单圈冲刺',
      en: 'ONE-LAP SPRINT',
      desc: '极光回旋一圈定胜负。新秀调校，先熟悉霜冠天脊的高低落差，再试着用 Space / 手机漂移切入窄口近道。',
      laps: 1,
      difficulty: 0,
      tune: '新秀调校',
      accent: '#39f3d2',
    },
    circuit: {
      code: 'CIRCUIT',
      label: '三圈正赛',
      en: 'THREE-LAP CIRCUIT',
      desc: '三圈计时赛。新秀调校，四条近道分别以青、橙、紫、绿桥面标记；入口窄且角度刁钻，漂移攒满后松开可换取 mini-boost。',
      laps: 3,
      difficulty: 0,
      tune: '新秀调校',
      accent: '#40b8ff',
    },
    grandprix: {
      code: 'GRAND PRIX',
      label: '极速大奖赛',
      en: 'GRAND PRIX · PRO TUNE',
      desc: '三圈专业调校：极速更高、漂移转向更敏捷、护盾损伤更低。适合已经把每条高难近道和坡顶线路记熟的车手。',
      laps: 3,
      difficulty: 1,
      tune: '专业调校',
      accent: '#ff8a3d',
    },
  },

  // 内嵌 HexGL 运行时（由 client/public/hexgl 构建到静态目录）。
  engine: {
    page: './hexgl/race.html',
    quality: 2, // 0 低 / 1 中 / 2 高（v5：1.5–2× 超采样 + MSAA + 各向异性，全尺寸纹理，无泛光）/ 3 极高（2× + 泛光/阴影，旧引擎上较重）
  },

  net: {
    heartbeatMs: 5000,
    disconnectMs: 20000,
    scoreSubmitTimeoutMs: 8000,
    mobileInputTimeoutMs: 600,
  },
};

// 生产环境由 Spring Boot 托管在 8443，Netty WSS 网关在 9443；开发时可显式覆盖。
export function deriveEndpoints() {
  const proto = location.protocol === 'https:' ? 'https' : 'http';
  const host = location.host;
  const wsProto = proto === 'https' ? 'wss' : 'ws';
  return {
    apiBase: CONFIG.apiBase || `${proto}://${host}`,
    wsBase: CONFIG.wsBase || `${wsProto}://${location.hostname}:9443`,
  };
}

export function getModeConfig(key) {
  return CONFIG.modes[key] || CONFIG.modes.circuit;
}

// v8 五条未来赛道（与 client/public/hexgl/data/arena-tracks.json 同源）。
// 所有赛制共享同一赛道选择：?track=aurora|magma|neon|cryo|solar 或大厅切换。
export const TRACKS = Object.freeze([
  { id: 'aurora', order: 1, name: 'AURORA VEIL', nameZh: '极光回旋', subtitle: '冰蓝极光 · 六折流线长环', tagline: '六段极光长弧以连续 S 弯折返，五次宽幅回旋接外侧返程直道，四段凌空飞跃能量闸。', accent: '#37e6ff', accent2: '#7b6cff', accent3: '#53ffc8', lapKm: 27.2, lapSec: 92, jumps: 4, arrows: 38 },
  { id: 'magma', order: 2, name: 'MAGMA RIFT', nameZh: '熔核裂谷', subtitle: '熔岩赤橙 · 九刃熔炉星环', tagline: '九刃熔核星环：外刺直道与深陷折角连续交替，刃尖直道上横着四道熔岩闸。', accent: '#ff6a2a', accent2: '#ffc24d', accent3: '#ff3b3b', lapKm: 22.1, lapSec: 100, jumps: 4, arrows: 35 },
  { id: 'neon', order: 3, name: 'NEON DISTRICT', nameZh: '霓虹街区', subtitle: '紫粉霓虹 · 街区蛇形大道', tagline: '八条霓虹大道由直角街口串联，三处街块绕行凸角构成连续减速弯，四道激光闸横跨主干道。', accent: '#ff3bd4', accent2: '#7c4dff', accent3: '#27e0ff', lapKm: 26.8, lapSec: 104, jumps: 4, arrows: 39 },
  { id: 'cryo', order: 4, name: 'CRYO CRESCENT', nameZh: '霜晶新月', subtitle: '翠晶碧绿 · 七瓣霜晶花环', tagline: '七瓣霜晶花环：七次由外向内的深折回旋，花心处半径最小、节奏最密，四道晶闸守在主瓣。', accent: '#2dffb0', accent2: '#22c7ff', accent3: '#b6ffe8', lapKm: 24.5, lapSec: 95, jumps: 4, arrows: 34 },
  { id: 'solar', order: 5, name: 'SOLAR PORT', nameZh: '金曜星港', subtitle: '鎏金琥珀 · 八臂齿环星港', tagline: '八臂对接星港环道：齿环外环连接八条径向泊位长臂，臂端为 180° 发卡折返，四道轨道闸守在泊位入口。', accent: '#ffc247', accent2: '#ff8a2b', accent3: '#fff0b0', lapKm: 21.1, lapSec: 100, jumps: 4, arrows: 35 },
]);
export const DEFAULT_TRACK_ID = 'aurora';

export function resolveTrackId(raw) {
  const id = String(raw || '').trim().toLowerCase();
  return TRACKS.some((t) => t.id === id) ? id : DEFAULT_TRACK_ID;
}

export function getTrackMeta(id) {
  const key = resolveTrackId(id);
  return TRACKS.find((t) => t.id === key) || TRACKS[0];
}
