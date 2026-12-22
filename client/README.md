# HexRush PC 竞速端

原生 Vite 单页应用：账号登录、赛制大厅与排行榜、扫码配对、HexGL 竞速装载/HUD/暂停/结算，以及向网关提交竞速遥测。游戏不再是原 Three.js 滑雪场景，而是把 [BKcore/HexGL](https://github.com/BKcore/HexGL) 的 Cityscape 环道、Feisar 赛艇、光照/物理与资源 vendor 进 `public/hexgl/`，在隔离的同源 iframe 中运行，主页面负责输入/网络/UI。

## 命令

```bash
npm install
npm run dev       # Vite 开发服务器 :5173，/api 代理 VITE_DEV_API（默认 http://127.0.0.1:8080）
npm run build     # 输出 dist/（含 hexgl 运行库）
npm test          # Node 内置测试：完赛遥测整理与圈速一致性
npm run preview
```

构建后回仓库根目录运行 `node tools/sync-static.mjs` 将 `dist/` 同步到后端 `static/game/`。后端已提交一份构建结果，直接启动即可。

## 目录

| 路径 | 说明 |
|---|---|
| `src/main.js` | App 流程：登录→大厅→配对/装载→本地 rAF 输入回环→完赛上传；通过 postMessage 控制 iframe |
| `src/config.js` | 后端地址、三个赛制（圈数/难度/文案）、HexGL quality、网络参数 |
| `src/input/input.js` | 键盘与手机输入统一为 `{steer,throttle,brake,airbrake}`；手机中立时回退键盘 |
| `src/race.js` | 完赛遥测整理为后端成绩契约的纯函数 |
| `src/net/api.js` | REST：登录注册、配对、排行榜、个人最佳；仅后端不可达时使用演示数据回退 |
| `src/net/ws.js` | 玩家 WebSocket：接收手柄转发输入/事件、心跳、提交成绩并等待 ack |
| `src/ui/ui.js`、`src/styles.css` | 暗色霓虹竞速 UI：登录、大厅、排行、配对二维码、装载、HUD、暂停、结算、来源许可说明 |
| `public/hexgl/race.html` | 精简的 HexGL 加载页（无原版菜单、社交链接、统计脚本、外链资源） |
| `public/hexgl/race-bridge.js` | 本项目原创桥接：boot/start/pause/abort/input 命令，遥测与 finish 事件 |
| `public/hexgl/bkcore/hexgl/ShipControls.js` | 上游文件 + 标注过的改动：模拟输入、后退刹车、统计计数 |
| `public/hexgl/bkcore/hexgl/HexGL.js` | 上游文件 + 标注过的改动：pause、主程序完赛钩子、可重启 |
| `public/hexgl/bkcore/hexgl/HUD.js` | 上游文件 + 标注过的改动：可关闭其时间/圈数文字，由高对比 DOM HUD 替代 |
| `public/hexgl/` 其余 | 上游 Three.js r53、音效、纹理、几何体、许可与 README |

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_API_BASE` | 页面同源 | REST 根地址，如 `https://192.168.1.10:8443` |
| `VITE_WS_URL` | `ws(s)://<hostname>:9443` | Netty 网关基地址；可带或不带 `/ws` |
| `VITE_DEV_API` | `http://127.0.0.1:8080` | 仅 Vite dev `/api` 代理目标 |
| `VITE_DEV_WS` | `ws://127.0.0.1:8080` | 仅 Vite dev `/ws` 代理目标（正式网关在 9443） |

URL 参数 `?quality=0|1|2|3` 可覆盖默认 `quality=2`。quality 0 减半分辨率；2 使用全尺寸纹理但跳过泛光和阴影；3 最重，软件渲染/低端机可能掉帧。

## 三个赛制与输入

- `sprint` 单圈冲刺：1 圈、difficulty=0；`circuit` 三圈正赛：3 圈、difficulty=0；`grandprix` 极速大奖赛：3 圈、difficulty=1。计时从 HexGL 倒计时结束的 GO 开始，完赛遥测包含逐圈 `lapTimesMs`、总用时、极速、氮气带触发次数、碰撞次数。
- PC 键盘：`W/↑` throttle，`S/↓` brake，`A/D/←/→` steer，`Q/E` airbrake，`Esc/P` 暂停，`R` 重开。所有输入经 `InputManager` 归一化，再通过 postMessage 写入 `ShipControls.externalInput`。
- 手机经 Netty 网关发来 `input/event`。手机有非中立操控时优先；松手/断线回退键盘。`event:restart` 直接重开，`toggle-pause` 切换暂停，暂停时真实冻结 HexGL 主循环与计时器并在恢复时补偿暂停时长。
- 配对页二维码直接使用后端返回的 LAN URL（带 `ws` 参数），页面同时显示完整链接与复制按钮；若 URL 仍是 localhost 会给出橙色提示，指导检查热点/网卡或设置 `GATEWAY_PUBLIC_HOST`。手机在微信内打开无需安装 App。
- 旧的 `src/scene`、`src/player`、`src/modes`、`src/audio`、滑雪公共素材与音频已删除，不再随构建发布。

## 桥接约定

- 主机→iframe：`{source:'hexrush-host', type:'boot', quality}`、`start {config:{laps,difficulty}}`、`input {steer,throttle,brake,airbrake}`、`pause {paused}`、`abort`。
- iframe→主机：`{source:'hexgl-frame', type:'loading'|'ready'|'telemetry'|'finish'|'error', data}`；`telemetry` 每 50ms 上报 phase/lap/timeMs/lapTimesMs/bestLapMs/speed/shield/stats。
- 完赛只接受 `Gameplay.result===FINISH(1)`；护盾归零 `DESTROYED` 仅显示 DNF，不提交成绩。总用时取 HexGL `finishTime`，最快圈取 `Math.min(lapTimesMs)`，映射见 `src/race.js`。

## 验证与注意

- `npm test`：5 个纯逻辑测试全部通过；`npm run build` 成功（JS 约 62KB，另加 vendor HexGL 约 13MB）。
- Chrome 136 软件 WebGL 实测：后端静态路径加载场景/赛艇，倒计时→GO→速度/转向变化，暂停冻结/恢复，手机 WebSocket 模拟输入与 HUD 更新，以及完赛→结算上传。
- 重启回归（审查修复）：`HexGL.start()` 原来在 active=false 后停止 requestAnimationFrame 调度，`reset()` 只把 active 置回 true 却没有循环，导致「再来一局/暂停后重新发车/退出大厅再进」画面与计时卡死。新实现由 `_ensureRenderLoop/stopRenderLoop` 管理单一持久 RAF；实测结算后重开倒计时→行驶速度 113，暂停重开、退出重进另一赛制同样恢复。
- `public/hexgl/` 为第三方引擎，老 Three.js 在软件 WebGL 下控制台可能出现 shader `program not linked` 警告，但真实场景/计时/输入仍工作；真实 GPU 桌面浏览器为目标环境。
- HexGL 资源许可见 `public/hexgl/LICENSE`、`public/hexgl/audio/LICENSE` 与 [../docs/third-party-notices.md](../docs/third-party-notices.md)；仅非商业课程演示。不要在未重新评估许可的情况下商用。
