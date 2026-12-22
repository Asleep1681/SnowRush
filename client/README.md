# HexRush PC 竞速端（v6 历史单人 / 配对入口）

> **v7 更新**：项目主版本已改为手机优先的同场联机 **AURORA PARTY**，入口 `/game/arena/index.html`，源码在 `public/arena/` 与 `public/hexgl/` 的 v7 模块，根 [README](../README.md) 是最新说明。本文件余下内容是旧 PC 登录/单人/配对客户端历史说明；新增 arena 与 v7 自动测试后，`npm test` 当前为 28 项（含 v4–v6 回归、v7 赛道/联机客户端模块），不再只是下面的 22 项。

原生 Vite 单页应用：账号登录、赛制大厅与排行榜、扫码配对、HexGL 竞速装载/HUD/暂停/结算，以及向网关提交竞速遥测/向手机下发竞速状态。游戏不再是原 Three.js 滑雪场景，而是把 [BKcore/HexGL](https://github.com/BKcore/HexGL) 的 Cityscape、Feisar、光照/物理与资源 vendor 进 `public/hexgl/`，再叠加原创 **Aurora Vertigo 极光回旋**。当前 v5：Sculta 原创建筑、加宽约58.5%的赛道与可见肩道、四条 MAGLEAP 磁跃飞坡近道、600 km/h 硬上限、漂移 mini-boost，以及仅作用于游戏的超采样/抗锯齿高清渲染，在隔离的同源 iframe 中运行，主页面负责输入/网络/UI。

## 命令

```bash
npm install
npm run dev       # Vite 开发服务器 :5173，/api 代理 VITE_DEV_API（默认 http://127.0.0.1:8080）
npm run build     # 输出 dist/（含 hexgl 运行库）
npm test          # Node 内置测试：遥测/输入8 + Sculta 5 + v5静态回归5 + v6错位弯/防坠/分段增压4 = 22 个
npm run preview
```

构建后回仓库根目录运行 `node tools/sync-static.mjs` 将 `dist/` 同步到后端 `static/game/`。后端已提交一份构建结果，直接启动即可。

## 目录

| 路径 | 说明 |
|---|---|
| `src/main.js` | App 流程：登录→大厅→配对/装载→本地 rAF 输入回环→完赛上传；通过 postMessage 控制 iframe |
| `src/config.js` | 后端地址、三个赛制（圈数/难度/文案）、HexGL quality、网络参数 |
| `src/input/input.js` | 键盘与手机输入统一为 `{steer,throttle,brake,airbrake,drift}`；Space 为 PC 漂移，手机输入含漂移压力；手机全中立时回退键盘 |
| `src/race.js` | 完赛遥测整理为后端成绩契约的纯函数 |
| `src/net/api.js` | REST：登录注册、配对、排行榜、个人最佳；仅后端不可达时使用演示数据回退 |
| `src/net/ws.js` | 玩家 WebSocket：接收手柄转发输入/事件、心跳、提交成绩并等待 ack；`sendRaceState` 向配对手机下发遥测/撞击脉冲 |
| `src/ui/ui.js`、`src/styles.css` | 暗色霓虹竞速 UI：登录、大厅、排行、配对二维码、装载、HUD、暂停、结算、来源许可说明 |
| `public/hexgl/race.html` | 精简的 HexGL 加载页（无原版菜单、社交链接、统计脚本、外链资源） |
| `public/hexgl/race-bridge.js` | 本项目原创桥接：boot/start/pause/abort/input（含 drift）命令，遥测增加 drifting/driftCharge/driftBoosts 与 finish 事件 |
| `public/hexgl/bkcore/hexgl/ShipControls.js` | 上游文件 + 改动：模拟输入、后退刹车、漂移/统计、v5 `hardSpeedCap=6.0`、jumpSystem 飞行状态机、干净 reset |
| `public/hexgl/bkcore/hexgl/HexGL.js` | 上游文件 + 改动：pause、完赛钩子、可重启、v5 调校（巡航530/540封顶600）、超采样/MSAA/各向异性 |
| `public/hexgl/bkcore/hexgl/HUD.js` | 上游文件 + 改动：可关闭原生计时文字；v5 以 pixelRatio 放大背衬但保持逻辑坐标，HUD更清晰 |
| `public/hexgl/bkcore/hexgl/tracks/Cityscape.js` | 上游文件 + 标注过的改动：buildScenes 末尾可选调用 `applyHexRushUpgrade` 并在渲染循环 updateArena |
| `public/hexgl/hexrush-arena.js`、`data/aurora-vertigo.js` | 原创场景层：高度/网格、Aero Kit、极光/行星/门/拖尾；v5不再调用旧窄桥函数 |
| `data/aurora-jumps.js`、`hexrush-jumps.js`、`hexrush-runway.js` | v5四条 MAGLEAP 飞坡参数/台面与落点准备/程序模型/全息牌，以及宽路可见肩道/护栏/侧裙；v6曲线进近/落地路由切向 |
| `textures[.full]/.../collision-apex.png`、`data/aurora-chicanes.js`、`hexrush-chicanes.js` | v6三枚交替胶囊障碍（仅撞不毁）的派生碰撞图、布局数据与装甲警示环渲染 |
| `public/hexgl/sculta/`、`hexrush-sculpt.js`、`hexrush-arch.js` | v4 Sculta 四模型运行库、r53网格材质适配、主门/航标/圣所编排 |
| `textures[.full]/tracks/cityscape/*-wide.png` | v5派生加宽碰撞与24-bit高度图（由根 tools/build-wide-circuit.py 生成） |
| `public/hexgl/` 其余 | 上游 Three.js r53、音效、纹理、几何体、许可与 README |

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_API_BASE` | 页面同源 | REST 根地址，如 `https://192.168.1.10:8443` |
| `VITE_WS_URL` | `ws(s)://<hostname>:9443` | Netty 网关基地址；可带或不带 `/ws` |
| `VITE_DEV_API` | `http://127.0.0.1:8080` | 仅 Vite dev `/api` 代理目标 |
| `VITE_DEV_WS` | `ws://127.0.0.1:8080` | 仅 Vite dev `/ws` 代理目标（正式网关在 9443） |

URL 参数 `?quality=0|1|2|3` 可覆盖默认 `quality=2`。quality 0 半分辨率旧低清；1 为1×、低清贴图、aniso2；2（默认）全尺寸纹理+1.5–2×超采样+MSAA+aniso8，无泛光/阴影；3 为2×超采样+MSAA+原泛光/阴影，最重。仅HexGL渲染受影响，主页面/手柄不变。

## 三个赛制与输入

- `sprint` 单圈冲刺：1 圈、difficulty=0；`circuit` 三圈正赛：3 圈、difficulty=0；`grandprix` 极速大奖赛：3 圈、difficulty=1。计时从 HexGL 倒计时结束的 GO 开始，完赛遥测包含逐圈 `lapTimesMs`、总用时、极速、氮气带触发次数、碰撞次数。
- PC 键盘：`W/↑` throttle，`S/↓` brake，`A/D/←/→` steer，`Space+方向` 漂移（松开释放 mini-boost），`Q/E` airbrake，`Esc/P` 暂停，`R` 重开。所有输入经 `InputManager` 归一化，再通过 postMessage 写入 `ShipControls.externalInput`。
- 手机经 Netty 网关发来 `input/event`，手机只有陀螺仪转向 + 推进/刹车/漂移大按钮，无虚拟摇杆。手机有非中立操控（含按着漂移）时优先；松手/断线回退键盘。`event:restart` 直接重开，`toggle-pause` 切换暂停，暂停时真实冻结 HexGL 主循环与计时器并在恢复时补偿暂停时长。
- v5 飞坡无需按键：驶上30宽导向斜坡并在唇口速度≥115自动起飞，飞行中转向只影响视觉侧倾；落地后自动恢复普通操控。手机与PC同样可触发，未要求新增手柄字段/协议。
- 主机 `_relayRaceState` 将遥测约10Hz映射到 `{phase,lap,maxLaps,speed,shield,driftActive,driftCharge,impact,impactId,intensity}` 经 `NetClient.sendRaceState` 发送；碰撞计数上升沿强制立即下发 `impact:true`，用于手机振动。
- 配对页二维码直接使用后端返回的 LAN URL（带 `ws` 参数），页面同时显示完整链接与复制按钮；若 URL 仍是 localhost 会给出橙色提示，指导检查热点/网卡或设置 `GATEWAY_PUBLIC_HOST`。手机在微信内打开无需安装 App。
- 旧的 `src/scene`、`src/player`、`src/modes`、`src/audio`、滑雪公共素材与音频已删除，不再随构建发布。

## 桥接约定

- 主机→iframe：`{source:'hexrush-host', type:'boot', quality}`、`start {config:{laps,difficulty}}`、`input {steer,throttle,brake,airbrake,drift}`、`pause {paused}`、`abort`。
- iframe→主机：`{source:'hexgl-frame', type:'loading'|'ready'|'telemetry'|'finish'|'error', data}`；`telemetry` 每 50ms 上报 phase/lap/timeMs/lapTimesMs/bestLapMs/speed/shield/stats/drifting/driftCharge/driftBoosts。
- 完赛只接受 `Gameplay.result===FINISH(1)`；护盾归零 `DESTROYED` 仅显示 DNF，不提交成绩。总用时取 HexGL `finishTime`，最快圈取 `Math.min(lapTimesMs)`，映射见 `src/race.js`。

## 验证与注意

- `npm test`：18 个测试全部通过；`npm run build` 成功。Chrome 136 软件 WebGL 实测：v5宽路约125.75世界单位、四座飞坡均自动触发并精确落到对面宽路（空中158/176/205/205帧、零碰撞）、两档速度封顶600、高速漂移可满充能释放mini-boost；quality1/2/3均可启动渲染。历史v4配对/手机路径见根README与 [../docs/hexgl-integration.md](../docs/hexgl-integration.md)，v5细节见 [../docs/v5-wide-circuit.md](../docs/v5-wide-circuit.md)。
- 重启回归（审查修复）：`HexGL.start()` 原来在 active=false 后停止 requestAnimationFrame 调度，`reset()` 只把 active 置回 true 却没有循环，导致「再来一局/暂停后重新发车/退出大厅再进」画面与计时卡死。新实现由 `_ensureRenderLoop/stopRenderLoop` 管理单一持久 RAF；实测结算后重开倒计时→行驶速度 113，暂停重开、退出重进另一赛制同样恢复。
- `public/hexgl/` 为第三方引擎，老 Three.js 在软件 WebGL 下控制台可能出现 shader `program not linked` 警告，但真实场景/计时/输入仍工作；真实 GPU 桌面浏览器为目标环境。r53 的材质 API 与新版 Three.js 有差异（`mesh.doubleSided=true`、Color 使用 hex/setRGB），修改 `hexrush-arena.js` 时需保持兼容。
- HexGL 资源许可见 `public/hexgl/LICENSE`、`public/hexgl/audio/LICENSE` 与 [../docs/third-party-notices.md](../docs/third-party-notices.md)；仅非商业课程演示。不要在未重新评估许可的情况下商用。
