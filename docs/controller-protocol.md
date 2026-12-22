# 手机竞速手柄协议（v2）

传输：LAN 内 WebSocket 文本 JSON，二进制帧忽略。手柄页与 PC 玩家均连接 Netty 网关 `ws(s)://<PC host>:9443/ws`，HTTP 主服务在 8080（dev）或 8443（TLS）。连接 URL：

- 手柄：`?role=controller&code=<4位码>`（无 token）
- 玩家：`?role=player&token=<JWT>&code=<4位码>`（码须由该 JWT 用户申请）

## 生命周期

1. 玩家先建立 WS，网关绑定配对码；手柄再连接，两端各收到一次 `{"type":"paired","ok":true,"code":"1234"}`。
2. 码不存在/过期为 `{"type":"paired","ok":false,"message":"配对码无效或已过期"}` 并关闭；码存在但一方暂时不在线时另一端可先绑定等待。
3. 任一端断线清理（`clearPlayer/clearController`）或同一端用新通道替换（`bindPlayer/bindController`）时都会复位 `pairedSent`；双方再次就绪会重新向两端发 `paired`。因此手机 watchdog 自动重连、PC 网关重连后不会卡在 PAIRING/等待状态。首次正常配对仍只通知一次，不会重复。
4. 手柄 5s 发 ping，网关回 pong；20s 无任何入站消息由看门狗断开并退避重连（1/2/4/5s）。玩家心跳同样处理。

## 手柄输入 `input`（约 30Hz）

```json
{"type":"input","seq":123,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0.12}
```

| 字段 | 范围 | 语义 |
|---|---|---|
| `seq` | 非负整数 | 手柄递增序号，用于乱序/丢失观测；网关/PC 当前不按 seq 重排 |
| `steer` | -1..1 | 转向，负左正右 |
| `throttle` | 0..1 | 推进油门，0 滑行，1 满推进；大按钮按住强制 1 |
| `brake` | 0..1 | 刹车，0 无，1 最大；大按钮按住强制 1，不影响转向 |
| `airbrake` | -1..1 | 左负右正空气制动/漂移；手机 UI 暂未暴露，桌面虚拟手柄 Q/E 可产生 |

旧字段 `tuck`、`jump`、`pause` 不属于 v2；即使夹带也被忽略/丢弃。`tuck`/`throttle` 的实质连续变化：两者都表示推进程度，但 v2 语义为赛车油门而非滑雪收身。

体感映射（`ControllerCore.createTiltMapper`）：`steer` 来自标定后左右倾角，前倾为正 `throttle`，后仰为正 `brake`；死区/范围/平滑见 `TILT_DEFAULTS`。虚拟摇杆：左右→steer，上推→throttle，下拉→brake，斜向可同时转向+推进/刹车。`composeInput` 将物理大按钮/键盘的 throttle/brake 强制为 1，并支持可选 airbrakeLeft/Right。

## 手柄事件 `event`（白名单）

| event | 语义 | PC 行为 |
|---|---|---|
| `toggle-pause` | 暂停/继续二态切换，无参数 | `_togglePause()`：冻结/恢复 HexGL 主循环与计时器，并显示/关闭暂停面板 |
| `restart` | 手机二次确认后重开 | `_restartRace()`：隐藏暂停/结果，重新发车倒计时，计时与护盾清零 |
| `pause` | 旧暂停事件兼容别名 | 按 `toggle-pause` 处理 |

其他事件（如旧 `jump`）由真实网关返回 `{"type":"error","message":"不支持的手柄事件: ..."}`，controller mock 同样拒绝。暂停不放在 input 帧里，避免连续30Hz重复触发与本地/主机状态不同步。

## 玩家 `score` / `score_ack`

见 [backend-api.md](backend-api.md)。网关只允许玩家提交；手柄发 score 返回错误。分数完整字段：`type, mode, totalMs, bestLapMs, topSpeedKph, boostCount, collisions`（客户端可带 laps 但被忽略）。成功后 PC 结算页显示名次、个人最佳总用时/最快圈与发放积分；未连接或错误时保留重传按钮。

## 范围与校验

- 真实 Netty `GatewayHandler.forwardInput`：只构造 `type,seq,steer,throttle,brake,airbrake` 六字段，`steer/airbrake` 钳制 [-1,1]，`throttle/brake` 钳制 [0,1]，四舍五入 4 位。数值缺失默认 0，非数字默认 0。
- mock `tools/mock-ws-server.mjs` 更严格：非数字/非法 seq 回 error 并计数；越界数字钳制并累计 `invalidFields`；供手柄单元测试和独立调试。
- `race_state` 下行（PC 遥测回传手机显示）当前未实现；手机只显示本地 RTT/连接/暂停按钮状态。HUD 实时竞速数据在 PC DOM 中更新。

## 已知限制

- PC 前端 `NetClient` 尚不会像手机端那样自动重连；后端已支持同一配对码重连并重发 paired，手机侧自动重连已可用。PC 刷新/重新打开后重新登录申请新码即可；不自动重连时仍可用键盘继续当前比赛。
- 没有 WebRTC/低延迟 UDP；30Hz WebSocket+LAN 已实测可操控。跨公网/VPN 延迟与 NAT 不在演示范围。
