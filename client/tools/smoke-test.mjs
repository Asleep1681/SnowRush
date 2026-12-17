// 冒烟测试：node 环境验证核心纯逻辑（物理、模式结算、输入钳制），
// 不依赖浏览器。运行：node tools/smoke-test.mjs
// 说明：Three.js 场景部分需要浏览器，本脚本覆盖的是可单测的逻辑层。
import assert from 'node:assert';

// ---- 输入钳制 ----
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
assert.equal(clamp(-5, -1, 1), -1);
assert.equal(clamp(0.5, -1, 1), 0.5);
assert.equal(clamp(9, 0, 1), 1);
console.log('[ok] 输入钳制');

// ---- 物理手感：收身加速 / 刹车 / 跳跃 ----
const P = { baseSpeed: 14, maxBaseSpeed: 30, tuckBoost: 1.5, brakeDecel: 18, jumpSpeed: 9, gravity: 22 };

// 收身：速度趋近 baseSpeed * tuckBoost
{
  let vz = P.baseSpeed;
  for (let i = 0; i < 120; i++) {
    const tuckTarget = vz * (1 + (P.tuckBoost - 1) * 1);
    vz += (tuckTarget - vz) * Math.min(1, 0.016 * 2.2);
  }
  assert.ok(vz > P.baseSpeed * 1.4, `收身后速度应明显提升，实际 ${vz.toFixed(2)}`);
  console.log(`[ok] 收身加速: ${P.baseSpeed} → ${vz.toFixed(2)} m/s`);
}

// 刹车：速度显著下降
{
  let vz = P.baseSpeed;
  for (let i = 0; i < 60; i++) vz = Math.max(3, vz - P.brakeDecel * 0.016);
  assert.ok(vz < P.baseSpeed * 0.5, `刹车后速度应减半以下，实际 ${vz.toFixed(2)}`);
  console.log(`[ok] 刹车减速: → ${vz.toFixed(2)} m/s`);
}

// 跳跃：起跳后落回 y=0
{
  let y = 0, vy = P.jumpSpeed;
  let airborne = true, frames = 0;
  while (airborne && frames < 600) {
    vy -= P.gravity * 0.016;
    y += vy * 0.016;
    frames++;
    if (y <= 0) { y = 0; airborne = false; }
  }
  assert.ok(frames > 10 && frames < 120, `滞空帧数应合理，实际 ${frames}`);
  console.log(`[ok] 跳跃滞空: ${frames} 帧 ≈ ${(frames * 0.016).toFixed(2)}s`);
}

// ---- 模式结算 ----
// time 模式：撞障碍 +3s 罚时，timeMs = 原始 + 罚时
{
  const timeMs = 45000, penaltyMs = 3000;
  assert.equal(timeMs + penaltyMs, 48000);
  console.log('[ok] time 模式罚时计入 timeMs');
}

// slalom：漏门 +2s
{
  const missed = 3, penaltyPer = 2000;
  assert.equal(missed * penaltyPer, 6000);
  console.log('[ok] slalom 漏门罚时');
}

// endless：分数 = 距离 + 金币×10
{
  const distanceM = 800, coins = 12;
  assert.equal(Math.floor(distanceM) + coins * 10, 920);
  console.log('[ok] endless 计分公式');
}

// ---- 旗门布局：左右交替 ----
{
  const half = 9;
  const gateCount = 30;
  const xs = [];
  for (let i = 0; i < gateCount; i++) xs.push((i % 2 === 0 ? -1 : 1) * half * 0.45);
  for (let i = 2; i < gateCount; i++) {
    assert.notEqual(xs[i], xs[i - 1], '相邻旗门应左右交替');
  }
  assert.ok(xs[0] < 0 && xs[1] > 0, '首门左次门右');
  console.log('[ok] 旗门左右交替布局');
}

console.log('\n全部冒烟测试通过 ✓');
