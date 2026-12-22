# v6 极光错位弯 · 飞坡防坠 · 600/700 分段增压

v6 在 v5 的宽体环道、Sculta 建筑、MAGLEAP 飞坡与超采样基础上，修复飞坡落地冲出路面，并重做速度/漂移奖励和起步直道线形。

![v6 起步直道的实体错位弯装甲障碍与 HUD](screenshots/v6-weave-start-hud.jpg)

## 1. 飞坡不再落地冲出道路毁坏

**原因**：v5 沿旧近道弦线直飞、落地后保留入弯朝向。旧近道出口与主环线方向相差很大，且落点沿旧捷径方向，落地继续直行 18–20 帧便冲出路面，在极光/泰坦落点甚至触发 `fall()`。确定性复现：v5 极光落点第19帧、泰坦第20帧 `falling=true, destroyed`。

**修复**：

- `hexrush-jumps.prepare()` 在落点寻找有序主环线最近样本，取 `next-prev` 为落地后的真实车流切向 `landingDir`。
- 水平航迹由直线升级为带端点切向的三次 Bézier：起飞沿斜坡/弦方向，落地前平滑滚转至对岸行驶方向；`flyJumpFrame()` 每帧由曲线导数计算偏航四元数，机头/相机自然随弯，不再横着砸向道路。
- 落地后将 `jumpSystem.assistFrames=120`（约2秒）开启**磁力着陆引导**：沿有序主环线最近索引向前看两样本，给轻量路线保持转向；玩家一旦输入 `|steer|≥0.15` 立即取消辅助，撞墙也立即取消。
- 飞行时长按 Bézier 弧长/5.4计算：Aurora 183帧、Titan 204、Polar 226、Zenith 220（@60fps，约3.05–3.77s）；HUD飞行速度539–540。落点误差仍≤0.0005世界单位，全程碰撞0。
- **落地实测**：四个飞坡分别落地后，不再操作转向、仅保持油门=1连续120帧：全部 `collisions=0, shield=100%, falling=false, active=true, speed=600`，仍行驶在各自宽路面上；油门=0时同样120帧无碰撞。两秒引导期给了玩家足够接管时间。

## 2. 更复杂的弯道：AURORA WEAVE 极光错位弯

`tools/build-apex-circuit.py` 在 v5 宽碰撞图的起步直道上新增三段交错胶囊形顶点障碍（`collision-apex.png`，高低画质同步），把原本可全速直行的直道变为连续的左—右—左—右大角度 S 弯：

| 障碍 | 主线参数位置 | 世界中心(x,z) | 占据侧 | 作用 |
|---|---:|---|---|---|
| weave-1 | 1.25 | (−2266.5, −733.7) | +侧 | 只留另一侧通道 |
| weave-2 | 3.05 | (−2263.4, −522.5) | −侧 | 强制反向切回 |
| weave-3 | 4.85 | (−2251.4, −303.7) | +侧 | 再反向出弯，通向 Aurora Crown |

- 障碍为半径13、沿半径方向从14延展到74的胶囊；实际可行驶宽度约128，每段只留约60+宽通道，连续变线摆幅约66世界单位，间隔约210世界单位，形成明显大于原直道的转向需求。
- 碰撞像素写 RGB(160,0,0) 而非黑/低红：`R<255` 会触发碰墙掉速/护盾，但 `R≥128` 不进入 `fall()` 致死分支，因此撞障碍不会掉出赛道毁坏。
- `hexrush-chicanes.js` 用同一生成数据渲染深蓝装甲滚柱、琥珀警示环、冰瓷端环，正好横在受阻半幅；仅装饰，物理以 `collision-apex.png` 为准。可用 `aria`/碰撞探针验证通道未堵死。

## 3. 速度模型：正常600，氮气带+100持续3秒，漂移势能+100持续2秒

`speed` 为基础车速，`boost` 为临时超速量（最大1.0）。内部单位×100=HUD。`hardSpeedCap=6.0` 限制基础车速，`overSpeedCap=7.0` 限制总和；只有 `applyOverBoost()` 可临时授予+1.0。

- **正常行驶**：新秀、专业均 `maxSpeed=6.0`，900帧全油门无增益实测 HUD=600、live=6.000、stats.topSpeed=6.000；难度差异只在加速/转向/护盾。
- **加速带（氮气条）**：真实碰撞图红色 `R255,G<127,B<127` 像素仍由 `boosterCheck()` 检测。首次驶入触发 `applyOverBoost(1.0, 180, 'boost-pad')`，stats.boostCount+1；在带上按住会刷新保持平台，离开后额定时钟约180帧=3.0秒，此间正常速度600+100=**700**。之后 `boosterDecay=0.0125/frame` 线性下降80帧≈1.33秒回到600。
- **漂移耗速**：按住漂移+转向并保持油门时，每帧额外 `driftSpeedLoss=0.03`，叠加原 driftDrag；实测从598 km/h持续降为563→527→490→417 km/h（20/40/60/100帧），确实掉速而非越漂越快。为让宽路漂移更可控，新秀 `driftYawBoost .55 / slide .95 / sideVelocity1.55`，专业 `.65/1.00/1.70`。
- **漂移势能**：`driftCharge` 0..1，阈值由.18提高到 **0.30**。清洁漂移≥阈值且未撞墙，松开/回正时立即 `applyOverBoost(1.0, 120, 'drift')`：基础恢复至正常上限600并叠加+100 → HUD瞬时 **700**，平台保持120帧=2.0秒，再80帧线性回落至600；`stats.driftBoosts+1`。未达阈值/撞墙取消不给奖励。
- 速度/衰减实测（确定性 dt=1）：氮气带 HUD700 @live7.000 → 平台后逐步683→658→633→608→600；漂移释放同样700→650(f160)→625(f180)→600(f200)。`topSpeedKph` 最高700。飞坡过程中仍归零额外增压，按自身弧长速度539–540飞行。

## 4. 验证

- 新 `client/tests/v6-apex.test.mjs` 4项 + 更新v5静态回归：客户端 **22/22**；手柄54、后端30回归保持不变。
- Chrome 136 headless/SwiftShader质量2截图：起步可见三枚交替装甲障碍；v6切向飞坡空中姿态/滚转正常。`quality=1/2/3` 超采样代码未变。
- 文件：`tools/build-apex-circuit.py`、`design/exports/apex-circuit.json`、`data/aurora-chicanes.js`、`hexrush-chicanes.js`、`textures[.full]/.../collision-apex.png`；`ShipControls.js`/`HexGL.js`/`hexrush-jumps.js` 更新。
- 重建：`python tools/build-wide-circuit.py` → `python tools/build-apex-circuit.py` → client build → `node tools/sync-static.mjs`。
