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
    // 服务端在 45 秒无入站消息时才清理通道；电脑端多等一会再主动重建，
    // 避免手机热点短暂卡顿引起两端同时断开、互相错过重连。
    disconnectMs: 35000,
    reconnectBaseMs: 500,
    reconnectMaxMs: 5000,
    scoreSubmitTimeoutMs: 8000,
    mobileInputTimeoutMs: 600,
  },
};

/**
 * v7.6 桌面运行环境（由 Electron preload 注入只读 window.hexrushDesktop.runtime）。
 * 网页版/Node 测试返回 null；桌面离线模式 mode='offline'；在线模式 mode='online' 且带 wsBase。
 */
export function desktopRuntime() {
  if (typeof window === 'undefined' || !window.hexrushDesktop) return null;
  const rt = window.hexrushDesktop.runtime;
  return rt && typeof rt === 'object' ? rt : null;
}

export function desktopMode() {
  const rt = desktopRuntime();
  return rt && typeof rt.mode === 'string' ? rt.mode : null;
}

// 网页版：生产环境由 Spring Boot 托管在 8443，Netty WSS 网关在 9443；开发时可显式覆盖。
// v8.4 独立桌面版（preload 注入 window.hexrushDesktop.standalone）：单机本地服务在同源端口
// 17861 上直接提供 /ws 玩家通道（只监听 127.0.0.1），手机经内置局域网 WSS 接入同一个配对会话。
// v7.6 桌面在线模式：apiBase 保持相对同源（由主进程代理），wsBase 指向主进程本地中继。
export function deriveEndpoints() {
  const rt = desktopRuntime();
  if (rt && rt.mode === 'online' && rt.wsBase) {
    return { apiBase: '', wsBase: rt.wsBase };
  }
  const proto = location.protocol === 'https:' ? 'https' : 'http';
  const host = location.host;
  const wsProto = proto === 'https' ? 'wss' : 'ws';
  const standalone = typeof window !== 'undefined' && window.hexrushDesktop && window.hexrushDesktop.standalone === true;
  return {
    apiBase: CONFIG.apiBase || `${proto}://${host}`,
    wsBase: CONFIG.wsBase || (standalone ? `${wsProto}://${host}` : `${wsProto}://${location.hostname}:9443`),
  };
}

export function getModeConfig(key) {
  return CONFIG.modes[key] || CONFIG.modes.circuit;
}

// v8 五条未来赛道（与 client/public/hexgl/data/arena-tracks.json 同源）。
// 所有赛制共享同一赛道选择：?track=aurora|magma|neon|cryo|solar 或大厅切换。
export const TRACKS = Object.freeze([
  { id: 'aurora', order: 1, name: 'AURORA VEIL', nameZh: '极光回旋', subtitle: '冰蓝极光 · 双螺旋三层极光高架', tagline: '双层极光涡旋立体高架：外旋臂从 90 谷底盘旋爬升到 732 高空的极光平台，外环发卡折返后沿内旋臂俯冲回落（落差 642、最大坡度 16%）；四座能量闸只封住跳台走廊，可冲坡飞跃，也可从两侧宽车道直接绕行。', accent: '#37e6ff', accent2: '#7b6cff', accent3: '#53ffc8', lapKm: 27.5, lapSec: 82, jumps: 4, arrows: 34 },
  { id: 'magma', order: 2, name: 'MAGMA RIFT', nameZh: '熔核裂谷', subtitle: '熔岩赤橙 · 七刃旋涡熔岩阶地', tagline: '七刃熔核星环在旋涡力场中拧成逆时针旋臂，并在 90–610 的熔岩阶地间四起四落（落差 520、最大坡度 16%）；外刺直道与深陷折角连续交替，四座熔岩闸可飞跃亦可绕行。', accent: '#ff6a2a', accent2: '#ffc24d', accent3: '#ff3b3b', lapKm: 21.0, lapSec: 89, jumps: 4, arrows: 36 },
  { id: 'neon', order: 3, name: 'NEON DISTRICT', nameZh: '霓虹街区', subtitle: '紫粉霓虹 · 旋涡街区多层高架', tagline: '八条霓虹大道由直角街口串联并被旋涡力场整体扭转，高架在 90–401 的霓虹街区上空连续起伏六段（落差 311、最大坡度 16%），三处街块绕行凸角构成连续减速弯，四道激光闸可飞跃亦可绕行。', accent: '#ff3bd4', accent2: '#7c4dff', accent3: '#27e0ff', lapKm: 22.7, lapSec: 93, jumps: 4, arrows: 39 },
  { id: 'cryo', order: 4, name: 'CRYO CRESCENT', nameZh: '霜晶新月', subtitle: '翠晶碧绿 · 五瓣旋涡晶花天梯', tagline: '五瓣霜晶旋花在 90–544 的晶脉上扭转内卷（落差 454、五峰五谷、最大坡度 16%）：花心半径最小、节奏最密，外瓣在峰谷之间连续爬升俯冲，四道晶闸可飞跃亦可绕行。', accent: '#2dffb0', accent2: '#22c7ff', accent3: '#b6ffe8', lapKm: 22.5, lapSec: 81, jumps: 4, arrows: 35 },
  { id: 'solar', order: 5, name: 'SOLAR PORT', nameZh: '金曜星港', subtitle: '鎏金琥珀 · 旋涡星港轨道天梯', tagline: '八臂对接星港环道在旋涡力场中缓缓扭转，沿 90–399 的七层轨道层叠升降（落差 309、最大坡度 16%）：齿环外环与径向泊位长臂交错起伏，臂端 180° 发卡折返，四道轨道闸可飞跃亦可绕行。', accent: '#ffc247', accent2: '#ff8a2b', accent3: '#fff0b0', lapKm: 20.8, lapSec: 100, jumps: 4, arrows: 38 },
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
