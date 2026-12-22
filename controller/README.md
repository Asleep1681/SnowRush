# HexRush 手机竞速手柄（协议 v3）

纯静态 HTML/CSS/JS、无构建与运行时依赖。手机浏览器与 PC 扫码配对后，经 Netty 网关以 30Hz 发送竞速输入；同时接收 PC 下行的 `race_state`，显示速度 / 圈数 / 护盾 / 漂移充能，并在真实碰撞时调用振动 API。

**手机端只使用陀螺仪体感控制方向，不提供虚拟摇杆**：左右倾角 → `steer`，前倾 → `throttle`，后仰 → `brake`；屏幕上的 GYRO LINK 姿态仪是纯展示，不接收触摸。若浏览器没有 `DeviceOrientationEvent`、权限被拒绝或收不到传感器样本，页面会明确提示，可改用系统浏览器或 PC 键盘，不会偷偷降级为摇杆。

## 运行

正式：启动后端后用手机相机或微信扫描 PC 大厅二维码。二维码是后端生成的 LAN URL，并显式携带 `ws` 网关。无覆盖时从页面主机名推导 `ws(s)://<hostname>:9443/ws`。

独立 mock（不依赖后端，配对码 1234）：

```bash
npm run serve          # HTTP 8080 + ws 同端口，打开 http://127.0.0.1:8080/controller/?code=1234&ws=same
npm run serve:https    # 使用 certs 下开发证书
npm test               # core + ws/重连 + 真实 TCP/RFC6455 mock 网关，共 54 个测试
```

`config.js` 的 `wsBase`、`inputHz` 可调；URL `?ws=ws://IP:19443/ws` 可覆盖网关。`?input=touch|keyboard` 可强制输入方式，`?autostart=1` 跳过首次引导，`?debug=1` 显示桌面调试滑块与实时输入日志。

## 操控与映射

| 操作 | 手机陀螺仪 + 按钮（横屏） | 桌面键盘（`input=keyboard`） |
|---|---|---|
| 转向 `steer` | 左右倾斜（不需要也不存在摇杆），顶部可重新校准中立位 | A/D 或 ←/→ |
| 推进 `throttle` | 前倾，或按住右侧蓝色「推进」大按钮 | W 或 ↑ |
| 刹车 `brake` | 后仰，或按住左侧橙色「刹车」大按钮 | S 或 ↓ |
| 漂移 `drift` | 按住紫色「漂移」大按钮并保持倾斜方向；松开按钮发出一帧 `drift:0`，由 PC 引擎结算 mini-boost | 按住 Space 并配合 A/D；松开 Space 结束漂移 |
| 空气制动 `airbrake` | 手机页面不暴露（字段兼容保留） | Q=-1 左 / E=+1 右 |
| 暂停 | 顶栏「暂停/继续」→ `toggle-pause` 事件 | P |
| 重开 | 顶栏「重开」→ 二次确认 → `restart` 事件 | R → Enter 确认 |

输入默认值：`steer/airbrake ∈ [-1,1]`（左负右正），`throttle/brake/drift ∈ [0,1]`。体感通过重力向量在屏幕上的投影相对校准中立位计算，带低通、死区、线性量程和屏幕旋转补偿。按钮可多点同时按住；`composeInput` 将推进 / 刹车 / 漂移按钮强制为 1，不会改变当前的倾斜转向量。按钮点击本身不再占用触觉振动，振动只用于 PC 真实碰撞。

## 协议 v3（`window.ControllerCore`，`VERSION 3.0.0`）

```json
{"type":"input","seq":12,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0,"drift":1}
```

- 输入仅上述 7 字段；旧的 `tuck/jump/pause` 不再构造，也不会被 mock 网关归一化保留。网关与 mock 都会把 `drift` 钳制到 `0..1`；旧手柄缺省该字段时按 0 处理。
- 暂停 / 恢复：`{"type":"event","event":"toggle-pause"}`；重开：`{"type":"event","event":"restart"}`。
- 下行遥测：PC 玩家发送 `race_state`，网关仅转发给配对的手柄（白名单见 [协议文档](../docs/controller-protocol.md)）。手机 `onServerMessage` 直接处理该消息，不经 `input` 通道。
- 撞击振动：`race_state.impact === true` 时，`createHapticGate` 对同一 `impactId` 去重并做 180ms 最小间隔；轻擦 / 重撞根据 `intensity` 生成不同双脉冲，例如重撞 `[81,36,117]`、“已触发”计数更新，同时全屏边缘闪红。Android Chrome / Edge 的 `navigator.vibrate` 可用；不支持的浏览器（如 iOS Safari）仍显示闪红与遥测，但无法物理振动。
- 心跳：`{"type":"ping","t":毫秒}` / `pong`，5s 周期，20s 无消息判离线；重连退避 1/2/4/5s，配对失败（码过期/错误）不自动重连而提示重试。
- 1s 滑窗统计发送频率（约30Hz）；页面切后台释放 Wake Lock 并松开键盘，回前台恢复连接并重新校准体感。顶部「重开」发送前会松开所有按键，新一局倒计时到达时手机清空撞击去重门控。

## 文件

- `index.html` / `css/controller.css`：暗色竞速 HUD、横屏优先、竖屏提示；顶部配对码 / 状态 / 延迟 / 体感 / 撞击振动 / 常亮状态；GYRO LINK 只读姿态仪、PC 遥测面板、推进 / 刹车 / 漂移三大按钮、键盘替代键帽（含 Space 漂移）、首次引导与确认遮罩。
- `js/core.js`：无 DOM 纯函数（体感映射、输入合成、漂移字段、触觉波形/去重、消息编解码、白名单事件、配对码/地址、退避/延迟）。不再导出摇杆映射。
- `js/ws-client.js`：通用连接状态机、心跳看门狗、断线重连、延迟统计，协议字段无关。
- `js/app.js`：DOM 事件、Pointer 大按钮、体感权限与校准、遥测/振动处理、Wake Lock/全屏尝试、调试面板、`window.__controller.getSnapshot()` 与 `simulateRaceState()` 自动化钩子。
- `tools/mock-ws-server.mjs`：零依赖 RFC6455 mock，归一化并校验竞速输入（含 `drift`）、事件、seq 统计；`/api/stats` 查看。`tests/`：`core.test.mjs`、`ws-client.test.mjs`、`racing-mock.test.mjs`。

详细服务端视角见 [../docs/controller-protocol.md](../docs/controller-protocol.md)。
