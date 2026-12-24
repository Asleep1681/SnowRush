# 竞速网关与手机手柄协议（v3）

传输：LAN 内 WebSocket 文本 JSON，二进制帧忽略。手柄页与 PC 玩家均连接 Netty WSS 网关 `wss://<PC host>:9443/ws`，主服务为 `https://<PC host>:8443`。`h2`、`h2,dev` 与生产默认均为 HTTPS/WSS，配对 URL 直接携带 `wss://`；只有显式设置正 `LAN_HTTP_PORT/LAN_WS_PORT` 才启用旧明文回退（HTTP 页面不可用陀螺仪）。开发/演示可用 `GATEWAY_PORT` 覆盖网关端口。

- 手柄：`?role=controller&code=<4位码>`（无 token）
- 玩家：`?role=player&token=<JWT>&code=<4位码>`（码须由该 JWT 用户申请）

## 生命周期

1. 玩家先建立 WS，网关绑定配对码；手柄再连接，两端各收到一次 `{"type":"paired","ok":true,"code":"1234"}`。
2. 码不存在/过期为 `{"type":"paired","ok":false,"message":"配对码无效或已过期"}` 并关闭；码存在但一方暂时不在线时另一端可先绑定等待。
3. 任一端断线清理（`clearPlayer/clearController`）或同一端用新通道替换（`bindPlayer/bindController`）时都会复位 `pairedSent`；双方再次就绪会重新向两端发 `paired`。因此手机 watchdog 自动重连、PC 网关重连后不会卡在 PAIRING/等待状态。首次正常配对仍只通知一次，不会重复。
4. 手柄 5s 发 ping，网关回 pong；手柄 20s 无服务端消息由看门狗断开并退避重连（1/2/4/5s）。网关默认 45s 无任何入站消息才清理失活通道（`GATEWAY_HEARTBEAT_TIMEOUT_SECONDS`），留出热点抖动/手机重连窗口。手机从后台或网络切换恢复时（`visibilitychange/pageshow/focus/online`）立即补发 ping 和最新输入；若静默已超过看门狗阈值则立即重建连接。

## 手柄 → 玩家：`input`（约 30Hz）

```json
{"type":"input","seq":123,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0,"drift":1}
```

| 字段 | 范围 | 语义 |
|---|---|---|
| `seq` | 非负整数 | 手柄递增序号，用于乱序/丢失观测；网关/PC 当前不按 seq 重排 |
| `steer` | -1..1 | 转向，负左正右；手机由陀螺仪左右倾角映射，**没有虚拟摇杆输入源** |
| `throttle` | 0..1 | 推进油门，0 滑行，1 满推进；大按钮按住强制 1 |
| `brake` | 0..1 | 刹车，0 无，1 最大；大按钮按住强制 1，不影响转向 |
| `airbrake` | -1..1 | 左负右正空气制动；手机页面不暴露，桌面调试键盘 Q/E 可产生 |
| `drift` | 0..1 | 按住漂移按钮 / PC Space 为 1；引擎在按住且转向时提高 yaw、产生外侧滑移并积累充能，松开释放 mini-boost |

旧字段 `tuck`、`jump`、`pause` 不属于 v3；即使夹带也被忽略/丢弃。真实网关 `forwardInput` 只重新构造 `type,seq,steer,throttle,brake,airbrake,drift` 七字段，数值钳制到上表范围并四舍五入 4 位。mock 网关对非数字 `drift` 报错，越界数字钳制并计入 `invalidFields`；缺省 `drift` 按 0。

体感映射（`ControllerCore.createTiltMapper`）：`steer` 来自标定后左右倾角，前倾为正 `throttle`，后仰为正 `brake`；死区/范围/平滑见 `TILT_DEFAULTS`。`composeInput` 将大按钮的 throttle/brake/drift 强制为 1，并保留 `airbrake` 兼容输入。

输入可靠性补充：

- 只有最近 `250ms` 内更新过方向样本的 `active` 体感姿态才参与 `steer/throttle/brake` 合成（`TILT_SAMPLE_TTL_MS`）。切后台、旋转屏幕或传感器暂停前缓存的后仰刹车会被立即清零，不会由 30Hz ticker 当作新鲜姿态反复重发；推进/刹车等按钮输入不依赖体感样本，仍可独立发送。
- 仅按住“推进”按钮（且没有同时按住刹车/键盘 S）时，显式推进优先并清除体感误判的 `brake`；同时按刹车时仍由刹车优先。
- 浏览器 WebSocket 的 `bufferedAmount > 1024` 时，新的 `input` 姿态帧直接丢弃，让下一次 ticker 发送最新姿态；`ping` 与 `event` 不受该丢弃规则影响。丢帧计入 `connStats.inputsSkipped`，不递增已成功发送的 `seq`。

## 手柄事件 `event`（白名单）

| event | 语义 | PC 行为 |
|---|---|---|
| `toggle-pause` | 暂停/继续二态切换，无参数 | `_togglePause()`：冻结/恢复 HexGL 主循环与计时器，并显示/关闭暂停面板 |
| `restart` | 手机二次确认后重开 | `_restartRace()`：隐藏暂停/结果，重新发车倒计时，计时与护盾/漂移充能清零 |
| `pause` | 旧暂停事件兼容别名 | 按 `toggle-pause` 处理 |

其他事件（如旧 `jump`）由真实网关返回 `{"type":"error","message":"不支持的手柄事件: ..."}`，controller mock 同样拒绝。暂停不放在 input 帧里，避免连续 30Hz 重复触发与本地/主机状态不同步。

## 玩家 → 手柄：`race_state`（下行遥测与撞击触觉）

PC 主机在竞速中约 10Hz 发遥测；检测到真实碰撞计数上升沿时**立即**发送带 `impact:true` 的一帧。仅 `role=player` 可发；手柄伪造该消息会被网关拒绝。若无手柄在线则静默丢弃，不打断 PC 驾驶。

```json
{"type":"race_state","phase":"racing","lap":2,"maxLaps":3,"speed":941,"shield":72,"driftActive":true,"driftCharge":0.84,"impact":true,"impactId":3,"intensity":0.8}
```

| 字段 | 网关钳制/白名单 | 手机行为 |
|---|---|---|
| `phase` | `countdown/racing/paused/finished`，其它归 `racing` | 遥测面板显示状态；新一局 `countdown` 重置触觉去重门控 |
| `lap` / `maxLaps` | 0..20 / 1..20 整数 | 显示 `lap / maxLaps` |
| `speed` | 0..2000 整数 | 显示 km/h 数值 |
| `shield` | 0..100 整数 | 护盾条；低于 30 变橙红 |
| `driftActive` / `driftCharge` | 布尔 / 0..1 | 紫色漂移条与激活状态 |
| `impact` | 布尔 | `true` 时进入触觉处理（结合后两项去重/定强度） |
| `impactId` | 0..1,000,000 整数 | 同一撞击计数不重复触发 |
| `intensity` | 0..1 | 决定轻擦或重撞的双脉冲波形 |

真实网关 `forwardRaceState` 用 `LinkedHashMap` 重建以上 10 个业务字段（外加 `type`），丢弃其它键。手机 `createHapticGate` 对同一 `impactId` 2.5 秒内去重并限制最小 180ms 间隔；`buildHapticPattern(intensity)` 轻擦用短双脉冲、重撞使用更长更强的双脉冲。没有振动 API 的浏览器仍显示闪红；振动能力取决于浏览器/系统（Android Chrome、Edge 支持，iOS Safari 通常不支持 Web Vibration）。

## 玩家 `score` / `score_ack`

见 [backend-api.md](backend-api.md)。网关只允许玩家提交；手柄发 score 返回错误。分数完整字段：`type, mode, totalMs, bestLapMs, topSpeedKph, boostCount, collisions`（`laps`、`driftBoosts` 等额外字段会被忽略）。成功后 PC 结算页显示名次、个人最佳总用时/最快圈与发放积分；未连接或错误时保留重传按钮。

## 范围与校验

- 真实 Netty `GatewayHandler.forwardInput`：白名单七字段输入；`steer/airbrake` 钳制 [-1,1]，`throttle/brake/drift` 钳制 [0,1]，四舍五入 4 位。缺失/非数字默认 0。
- `forwardRaceState`：只允许玩家角色；白名单字段，未知字段丢弃；手柄离线和未配对不破坏比赛。
- mock `tools/mock-ws-server.mjs` 更严格：非数字/非法 seq 回 error 并计数；越界数字钳制并累计 `invalidFields`；供手柄单元测试和独立调试。mock 仅模拟 controller 角色，不实现完整 PC 下行。
- 手机页面不再生成任何虚拟摇杆 DOM，也不导出 `mapJoystick`/`JOY_DEFAULTS`；方向输入唯一来源是 `DeviceOrientationEvent` → `createTiltMapper`。

## 已知限制

- 旧单人模式配对码（5000–9999）采用滑动有效期：等待配对且从未活动时仍按签发后 10 分钟过期；一旦 PC 或手机通道绑定并有输入/心跳，就从最近活动起重新获得 10 分钟窗口。仅靠 PC 心跳保持在线也可以让手机短暂断线后使用原码重连；双方都停止活动超过 TTL 后正常回收。
- PC 旧单人 `NetClient` 断线后保留同一配对码/token 自动重连（500ms 起、2× 退避、5s 封顶），重连后由网关重新下发 `paired` 恢复输入；主动关闭或重新配对不会残留重连定时器。Arena 电脑端与手柄端也均会自动重连。
- 没有 WebRTC/低延迟 UDP；30Hz WebSocket+LAN 已可操控。`race_state` 为尽力而为遥测，不用于成绩结算。
- 首次使用本地 HTTPS 时必须让手机信任 `snowrush-local-ca.crt`。电脑端二维码在 HTTPS 模式下先指向明文 `http://<热点IP>:8088/controller/setup` 引导页（只提供说明与公开证书下载），避免手机在未信任证书时直接被 TLS 警告拦截。
- 真机陀螺仪需要安全上下文：HTTPS 或 localhost；后端 HTTPS 模式的 LAN 明文手柄入口见根 README。实际振动手感与 iOS 不支持振动 API 的边界需真机确认。
- 跨公网/VPN 延迟与 NAT 不在演示范围。
