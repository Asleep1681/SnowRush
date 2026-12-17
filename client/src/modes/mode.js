// 模式基类：time / endless / slalom 共用同一套场景与角色，仅配置与结束条件不同。
import { CONFIG } from '../config.js';
import { Skier } from '../player/skier.js';

export class GameMode {
  constructor(scene, onEvent) {
    this.scene = scene;
    this.onEvent = onEvent;   // (name, payload) => void  'coin'|'crash'|'gate'|'finish'|'gameover'
    this.cfg = null;
    this.skier = null;
    this.timeMs = 0;
    this.score = 0;
    this.distanceM = 0;
    this.coins = 0;
    this.lives = 0;
    this.penaltyMs = 0;       // time/slalom 罚时
    this.missedGates = 0;
    this.finished = false;
    this.gatesPassed = 0;
    this._buildTrack();
  }

  _buildTrack() {
    // 子类实现：生成装饰物与旗门
  }

  start() {
    this.skier = new Skier(this.scene);
    this.timeMs = 0;
    this.score = 0;
    this.distanceM = 0;
    this.coins = 0;
    this.penaltyMs = 0;
    this.missedGates = 0;
    this.finished = false;
    this.gatesPassed = 0;
  }

  // 玩家每帧调用
  tick(dt, input) {
    if (this.finished) return;
    this.timeMs += dt * 1000;
    this.skier.update(dt, input, this.cfg);

    this.distanceM = this.skier.z;
    this.score = Math.floor(this.distanceM) + this.coins * 10;

    // 碰撞与拾取检测
    this._collide();
    this._checkGates();

    if (this.cfg.lives !== Infinity && this.lives <= 0) {
      this.finished = true;
      this.onEvent('gameover', { reason: 'no_lives' });
    }
    if (this.cfg.trackLength !== Infinity && this.skier.z >= this.cfg.trackLength) {
      this.finished = true;
      this.onEvent('finish');
    }
    // endless 无终点，靠生命结束
  }

  _collide() {
    const half = CONFIG.physics.laneHalfWidth;
    for (const d of this.scene.activeDecor) {
      if (d.passed) continue;
      const dz = d.z - this.skier.z;
      if (dz > 2 || dz < -2) continue;          // 只检测近身范围
      if (d.kind === 'coin') {
        if (Math.abs(d.x - this.skier.x) < 1.2 && this.skier.y < 1.6) {
          d.passed = true;
          d.mesh.visible = false;
          this.coins += 1;
          this.onEvent('coin', { coins: this.coins });
        }
      } else if (d.kind === 'rock' && d.solid) {
        // 跳跃中（y > 0.9）越过岩石
        if (Math.abs(d.x - this.skier.x) < 1.1 && this.skier.y < 0.9) {
          d.passed = true;
          this._onCrash(d);
        }
      }
    }
  }

  _onCrash(d) {
    this.skier.crash();
    this.onEvent('crash', { x: d.x, z: d.z });
    if (this.cfg.lives !== Infinity) {
      this.lives -= 1;
      if (this.lives <= 0) return;
    } else {
      // time/slalom：撞障碍加罚时
      this.penaltyMs += 3000;
    }
  }

  // 旗门判定：左右交替；穿过门区间且 x 在门内 → 通过；漏门（滑过门 z 且未通过）→ 罚时
  _checkGates() {
    for (const d of this.scene.activeDecor) {
      if (d.kind !== 'gate' || d.passed) continue;
      const dz = d.z - this.skier.z;
      if (dz > 2) continue;
      // 玩家已通过门平面：判定是否在门内
      if (Math.abs(this.skier.x - d.x) < 1.6) {
        d.passed = true;
        d.mesh.visible = false;
        this.gatesPassed += 1;
        this.onEvent('gate', { gatesPassed: this.gatesPassed, total: this.cfg.gateCount });
      } else {
        d.passed = true;
        this.missedGates += 1;
        this.penaltyMs += this.cfg.missedGatePenaltyMs;
        this.onEvent('gate_missed', { missed: this.missedGates });
      }
    }
  }

  // 结束统计（供结算页/成绩提交）
  getResult() {
    return {
      mode: this.modeName,
      score: this.score,
      timeMs: this.timeMs + this.penaltyMs,
      distanceM: Math.round(this.distanceM),
      coins: this.coins,
      penaltyMs: this.penaltyMs,
      missedGates: this.missedGates,
      gatesPassed: this.gatesPassed,
    };
  }
}
