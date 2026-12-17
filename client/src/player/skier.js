// 滑雪角色：自动下滑、转向、收身加速、刹车、跳跃、碰撞硬直。
// 位置语义：x = 横向（米），z = 前向下滑距离（米，向前为正）。
import * as THREE from 'three';
import { CONFIG } from '../config.js';

export class Skier {
  constructor(scene) {
    this.scene = scene;
    this.mesh = scene.buildPlayer();
    this.reset();
  }

  reset() {
    this.x = 0;
    this.y = 0;          // 垂直高度（跳跃用）
    this.z = 0;          // 前向距离
    this.vz = CONFIG.physics.baseSpeed;  // 下滑速度
    this.vy = 0;         // 垂直速度
    this.airborne = false;
    this.crashTimer = 0; // 硬直剩余时间
    this.lean = 0;       // 身体倾斜（视觉）
    this.tuckVisual = 0; // 收身视觉
    this.alive = true;
    this.mesh.position.set(0, 0, 0);
    this.mesh.rotation.set(0, 0, 0);
  }

  // 每帧更新：input 为归一化 InputState
  update(dt, input, modeCfg) {
    const p = CONFIG.physics;
    if (this.crashTimer > 0) {
      this.crashTimer -= dt * 1000;
      // 硬直中减速但保持下滑
      this.vz = Math.max(p.baseSpeed * 0.4, this.vz - 6 * dt);
    } else {
      // 自然下滑：向基础巡航速度回归（收身不按时不无限加速）
      const cruise = Math.min(p.maxBaseSpeed, p.baseSpeed + this.z * 0.004); // 随距离缓慢变快
      this.vz += (cruise - this.vz) * Math.min(1, dt * 0.8);
      if (input.brake > 0) {
        this.vz = Math.max(3, this.vz - p.brakeDecel * input.brake * dt);
      } else if (input.tuck > 0) {
        // 收身：向巡航×tuckBoost 平滑趋近
        const tuckTarget = cruise * (1 + (p.tuckBoost - 1) * input.tuck);
        this.vz += (tuckTarget - this.vz) * Math.min(1, dt * 2.2);
      }
      // endless 模式：速度随距离持续加快
      if (modeCfg.endless) {
        this.vz = Math.min(modeCfg.maxSpeed, this.vz + modeCfg.speedRamp * dt);
      }
    }

    // 转向（空中转向减弱）
    const steerFactor = this.airborne ? 0.35 : 1;
    this.x += input.steer * p.steerSpeed * steerFactor * dt * Math.min(1, this.vz / 12 + 0.4);
    const half = p.laneHalfWidth;
    if (this.x < -half) this.x = -half;
    if (this.x > half) this.x = half;

    // 跳跃
    if (input.jump && !this.airborne) {
      this.vy = p.jumpSpeed;
      this.airborne = true;
    }
    if (this.airborne) {
      this.vy -= p.gravity * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0;
        this.vy = 0;
        this.airborne = false;
      }
    }

    // 前向推进
    this.z += this.vz * dt;

    // 视觉：倾斜与收身
    this.lean += (input.steer * 0.5 - this.lean) * Math.min(1, dt * 8);
    this.tuckVisual += (input.tuck - this.tuckVisual) * Math.min(1, dt * 8);
    this.mesh.rotation.z = -this.lean * 0.35;
    this.mesh.rotation.y = -this.lean * 0.25;
    this.mesh.position.set(this.x, this.y + Math.abs(this.lean) * 0.05, this.z);
    // 收身时压低身体
    this.mesh.scale.y = 1 - this.tuckVisual * 0.18;
  }

  crash() {
    this.crashTimer = CONFIG.physics.crashStunMs;
    this.vz *= CONFIG.physics.crashSlowdown;
    this.alive = true;
  }

  get speed() {
    return this.vz;
  }
}
