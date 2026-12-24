// HexRush v7.2 飞船外观目录（单人入口与联机入口共用同一份数据，需与
// backend ArenaService.SHIP_IDS、HexGL hexrush-ships.js 白名单保持一致）。
// 重要：五艘飞船只改变视觉模型与贴图，物理、碰撞、速度、漂移、护盾与跳跃完全一致。

export const SHIP_IDS = ['feisar', 'overtone', 'xstarfighter', 'fighter', 'ship03'];

export const SHIPS = [
  {
    id: 'feisar',
    name: 'Feisar',
    en: 'FEISAR MK-I',
    tag: '原厂冠军艇',
    desc: 'HexGL 原版反重力赛艇：蓝白涂装与 Aero Kit 尾翼完整保留，任何改装都不触碰它的原始建模。',
    accent: '#39f3d2',
    thumb: 'hexgl/ships/thumbs/feisar.png',
    origin: 'HexGL 原船 · 保持不变',
  },
  {
    id: 'overtone',
    name: 'Overtone',
    en: 'OVERTONE · LIVERY',
    tag: '橙白涂装艇',
    desc: '宽翼双体结构，橙白红三色原厂涂装图集与机头绿色能量窗；棚拍级渲染呈现金属漆面的高光与细节。',
    accent: '#ffa53a',
    thumb: 'hexgl/ships/thumbs/overtone.png',
    origin: 'overtone_sources.zip',
  },
  {
    id: 'xstarfighter',
    name: 'X-Star',
    en: 'XSTARFIGHTER',
    tag: '重装拦截机',
    desc: '深灰装甲配橙色条纹，前掠长机鼻与双引擎舱，是五艘飞船中最容易一眼认出的硬派外形。',
    accent: '#ff7a50',
    thumb: 'hexgl/ships/thumbs/xstarfighter.png',
    origin: 'xStarFighter.zip',
  },
  {
    id: 'fighter',
    name: 'Fighter',
    en: 'SPACESHIP-03 INTERCEPTOR',
    tag: '蓝白截击机',
    desc: '蓝白高速截击机：后掠主翼、双侧推进舱与冷白中脊装甲，尾部橙红反应堆在氮气加速时点亮整条尾翼。',
    accent: '#78b0ff',
    thumb: 'hexgl/ships/thumbs/fighter.png',
    origin: 'spaceship_3.zip · spaceship.obj / spaceship.blend',
  },
  {
    id: 'ship03',
    name: 'Ship 03',
    en: 'AURORA PIONEER // NEXT-GEN',
    tag: '环推宽翼战舰',
    desc: '重设计的第五艘未来战舰：宽体双层直翼覆以冰白复合装甲，深蓝机身前置六边形座舱，尾部双环形推进器（青色内环 + 紫罗兰外环）配合中置主喷口，翼缘青色灯带贯穿全舰。',
    accent: '#5ce8ff',
    thumb: 'hexgl/ships/thumbs/ship03.png',
    origin: 'HexRush 原创 · tools/build-ship03.py 程序化硬表面建模',
  },
];

export function normalizeShipId(id) {
  const s = String(id == null ? '' : id).trim().toLowerCase();
  return SHIP_IDS.includes(s) ? s : 'feisar';
}

export function getShip(id) {
  const sid = normalizeShipId(id);
  return SHIPS.find((s) => s.id === sid) || SHIPS[0];
}
