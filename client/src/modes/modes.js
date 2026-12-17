// 三个模式实现：time 计时速降 / endless 无尽滑行 / slalom 旗门挑战。
import { CONFIG } from '../config.js';
import { GameMode } from './mode.js';

// 计时速降：固定雪道，撞障碍加罚时，按 timeMs 升序
export class TimeMode extends GameMode {
  constructor(scene, onEvent) {
    super(scene, onEvent);
    this.modeName = 'time';
    this._buildTrack();
    this.cfg = CONFIG.modes.time;   // 必须在 _buildTrack 之后（基类构造里已调用它）
    this.lives = 1;
  }

  _buildTrack() {
    const cfg = CONFIG.modes.time;
    this.scene.spawnDecor(0, cfg.trackLength, {
      trees: 40,
      rocks: cfg.obstacles,
      coins: cfg.coins,
    });
  }
}

// 无尽滑行：程序化无限生成，速度加快，3 条命
export class EndlessMode extends GameMode {
  constructor(scene, onEvent) {
    super(scene, onEvent);
    this.modeName = 'endless';
    this._spawnCursor = 0;   // 已生成到的 z
    this._rnd = mulberry32(777);
    this.cfg = CONFIG.modes.endless;   // _buildTrack 之后赋值
    this.lives = this.cfg.lives;
  }

  _buildTrack() {
    this._ensureAhead(120);
  }

  // 保证前方足够长的装饰（玩家滑到哪，生成到哪）
  _ensureAhead(dist) {
    const cfg = this.cfg;
    const half = CONFIG.physics.laneHalfWidth;
    while (this._spawnCursor < dist + 200) {
      const z0 = this._spawnCursor;
      // 树在道外
      for (let i = 0; i < 4; i++) {
        const x = (this._rnd() * 2 - 1) * (half + 3 + this._rnd() * 10);
        const z = z0 + this._rnd() * 60;
        const m = this.scene._spawnFromPool('tree');
        m.position.set(x, 2.2, z);
        m.rotation.y = this._rnd() * Math.PI * 2;
        m.scale.setScalar(0.8 + this._rnd() * 0.9);
        this.scene.activeDecor.push({ kind: 'tree', mesh: m, x, z, passed: false, solid: false });
      }
      // 岩石在道内
      for (let i = 0; i < cfg.obstacles; i++) {
        const x = (this._rnd() * 2 - 1) * (half - 0.5);
        const z = z0 + this._rnd() * 60;
        const m = this.scene._spawnFromPool('rock');
        m.position.set(x, 0.7, z);
        m.rotation.set(this._rnd() * 0.4, this._rnd() * Math.PI * 2, this._rnd() * 0.4);
        m.scale.setScalar(0.7 + this._rnd() * 0.8);
        this.scene.activeDecor.push({ kind: 'rock', mesh: m, x, z, passed: false, solid: true });
      }
      // 金币成串
      for (let i = 0; i < 3; i++) {
        const x = (this._rnd() * 2 - 1) * (half - 1.5);
        const z = z0 + 10 + i * 12;
        const m = this.scene._spawnFromPool('coin');
        m.position.set(x, 1.1, z);
        this.scene.activeDecor.push({ kind: 'coin', mesh: m, x, z, passed: false, solid: false });
      }
      this._spawnCursor = z0 + 60;
    }
  }

  tick(dt, input) {
    super.tick(dt, input);
    if (this.finished) return;
    this._ensureAhead(this.skier.z + 150);
    this.scene.recycleDecor(this.skier.z, 60);
  }
}

// 旗门挑战：固定赛道，30 个左右交替旗门，漏门 +2 秒
export class SlalomMode extends GameMode {
  constructor(scene, onEvent) {
    super(scene, onEvent);
    this.modeName = 'slalom';
    this.lives = 1;
    this.cfg = CONFIG.modes.slalom;   // _buildTrack 之后赋值
  }

  _buildTrack() {
    const cfg = this.cfg;
    const half = CONFIG.physics.laneHalfWidth;
    const gateSpec = [];
    // 左右交替的门中心
    for (let i = 0; i < cfg.gateCount; i++) {
      const z = 60 + i * cfg.gateSpacing;
      const x = (i % 2 === 0 ? -1 : 1) * (half * 0.45);
      gateSpec.push({ x, z, dir: i % 2 === 0 ? 'L' : 'R' });
    }
    this.scene.spawnDecor(0, cfg.trackLength, {
      trees: 30,
      rocks: cfg.obstacles,
      coins: cfg.coins,
      gateSpec,
    });
  }
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
