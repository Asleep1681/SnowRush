// 全局配置：API/WS 地址、模式参数、物理手感。改一处全项目生效。
export const CONFIG = {
  // API / WS 地址：优先环境变量，其次按当前页面地址推导，最后回退本地 mock。
  apiBase: import.meta.env.VITE_API_BASE || '',
  wsBase: import.meta.env.VITE_WS_URL || '',

  // ---- 模式参数（三个模式共用同一套场景与角色，仅配置不同）----
  modes: {
    time: {
      label: '计时速降',
      desc: '固定雪道从起点到终点，撞障碍/漏门按规则加罚时，按用时升序排名。',
      trackLength: 1200,      // 雪道长度（米）
      gateCount: 0,           // time 模式不设旗门
      obstacles: 26,          // 障碍数量
      coins: 40,
      lives: 1,               // 撞障碍不扣命，但加罚时
      finishLineZ: 1200,
    },
    endless: {
      label: '无尽滑行',
      desc: '雪道程序化无限生成，速度逐渐加快，3 条命，撞障碍扣命；分数 = 距离 + 金币。',
      trackLength: Infinity,
      gateCount: 0,
      obstacles: 14,          // 前方可视范围内的障碍密度
      coins: 60,
      lives: 3,
      speedRamp: 0.9,          // 每秒速度增量（m/s²）
      maxSpeed: 42,
    },
    slalom: {
      label: '旗门挑战',
      desc: '固定赛道，约 30 个左右交替的旗门，漏门 +2 秒；按最终用时（含罚时）升序排名。',
      trackLength: 1500,
      gateCount: 30,
      obstacles: 8,
      coins: 30,
      lives: 1,
      gateSpacing: 45,        // 旗门间距（米）
      missedGatePenaltyMs: 2000,
    },
  },

  // ---- 滑雪物理手感 ----
  physics: {
    baseSpeed: 14,            // 初始下滑速度 m/s
    maxBaseSpeed: 30,         // 不收身时的上限
    tuckBoost: 1.5,           // 收身加速倍率
    brakeDecel: 18,            // 刹车减速度 m/s²
    steerSpeed: 2.6,          // 转向角速度 rad/s（满舵）
    steerResponse: 6,         // 转向平滑系数
    jumpSpeed: 9,             // 起跳初速 m/s
    gravity: 22,              // 跳跃重力（游戏化手感，非真实 9.8）
    laneHalfWidth: 9,         // 雪道半宽（米）
    crashSlowdown: 0.35,      // 撞击后速度保留比例
    crashStunMs: 900,         // 撞击硬直
  },

  // ---- 镜头 ----
  camera: {
    distance: 11,
    height: 5.5,
    lookAhead: 14,
    fov: 62,
    followLerp: 5,            // 镜头跟随平滑
  },

  // ---- 网络 ----
  net: {
    heartbeatMs: 5000,
    disconnectMs: 20000,
    scoreSubmitTimeoutMs: 8000,
  },

  // ---- 音频 ----
  audio: {
    masterVolume: 0.8,
    bgmVolume: 0.5,
    sfxVolume: 0.9,
  },
};

// 从 window.location 推导 API/WS 地址（生产由 A 的 Spring Boot 托管）。
export function deriveEndpoints() {
  const proto = location.protocol === 'https:' ? 'https' : 'http';
  const host = location.host;
  return {
    apiBase: CONFIG.apiBase || `${proto}://${host}`,
    wsBase: CONFIG.wsBase || `${proto === 'https' ? 'wss' : 'ws'}://${host}`,
  };
}
