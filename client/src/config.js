// 全局配置：API / WS 地址、竞速赛制与 HexGL 渲染参数。
export const CONFIG = {
  apiBase: import.meta.env.VITE_API_BASE || '',
  wsBase: import.meta.env.VITE_WS_URL || '',

  // 三个赛制都直接运行 HexGL 的 Cityscape 环形赛道与 timeattack 规则；
  // laps 决定圈数，difficulty=1 使用 HexGL 的高难车辆调校（更快但更敏感）。
  modes: {
    sprint: {
      code: 'SPRINT',
      label: '单圈冲刺',
      en: 'ONE-LAP SPRINT',
      desc: '一圈定胜负。新秀调校，容错更高，适合第一次驾驶 Feisar 反重力赛艇。',
      laps: 1,
      difficulty: 0,
      tune: '新秀调校',
      accent: '#39f3d2',
    },
    circuit: {
      code: 'CIRCUIT',
      label: '三圈正赛',
      en: 'THREE-LAP CIRCUIT',
      desc: 'HexGL 经典三圈计时赛。新秀调校，稳定过弯，累计三圈总用时排名。',
      laps: 3,
      difficulty: 0,
      tune: '新秀调校',
      accent: '#40b8ff',
    },
    grandprix: {
      code: 'GRAND PRIX',
      label: '极速大奖赛',
      en: 'GRAND PRIX · PRO TUNE',
      desc: '三圈高难调校：极速更高、转向更敏捷、护盾损伤更低，只留给敢踩满推进器的人。',
      laps: 3,
      difficulty: 1,
      tune: '专业调校',
      accent: '#ff8a3d',
    },
  },

  // 内嵌 HexGL 运行时（由 client/public/hexgl 构建到静态目录）。
  engine: {
    page: './hexgl/race.html',
    quality: 2, // 0 低 / 1 中 / 2 高（全尺寸纹理，无泛光）/ 3 极高（泛光 + 阴影，旧引擎上较重）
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
