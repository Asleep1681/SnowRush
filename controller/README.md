# HexRush 手机竞速手柄

纯静态 HTML/CSS/JS、无构建与运行时依赖。手机浏览器作为 HexGL PC 端的无线方向盘/推进器：与 PC 扫码配对后，经 Netty WSS 以 30Hz 发送竞速输入。原雪境滑雪手柄的 `tuck/jump` 已替换为 `throttle/brake/airbrake`，UI 大按钮改为「推进」「刹车」。

## 运行

正式：启动后端后用微信/手机相机扫描 PC 大厅二维码。二维码是后端生成的 LAN URL（不是 localhost），并显式带 `ws` 网关（HTTPS 模式 `http://<LAN>:8081/controller?code=...&ws=ws://<LAN>:9444/ws`；开发模式 `http://<LAN>:8080/...&ws=ws://<LAN>:9443/ws`）。手机会话页面缓存版本用 `?v=2.0.0` 刷新。无配置时仍从页面主机名推导 `ws(s)://<hostname>:9443/ws`。

独立 mock（不依赖后端，配对码 1234）：

```bash
npm run serve          # HTTP 8080 + ws 同端口，打开 http://127.0.0.1:8080/controller/?code=1234&ws=same
npm run serve:https    # 使用 certs 下开发证书
npm test               # core + ws/重连 + 真实 TCP/RFC6455 mock 网关，共 53 个测试
```

`config.js` 的 `wsBase`、`inputHz` 可调；URL `?ws=ws://IP:9443/ws` 可覆盖网关。`?input=touch|keyboard` 可强制输入方式，`?autostart=1` 跳过首次引导，`?debug=1` 显示桌面调试滑块与实时输入日志。

## 操控与映射

| 操作 | 体感模式（横屏） | 虚拟摇杆模式 | 桌面键盘（`input=keyboard`） |
|---|---|---|---|
| 转向 `steer` | 左右倾斜，校准后可重设中立位 | 左手摇杆左右 | A/D 或 ←/→ |
| 推进 `throttle` | 前倾，或按住右侧蓝色「推进」 | 上推，或按住右侧蓝色「推进」 | W 或 ↑ |
| 刹车 `brake` | 后仰，或按住「刹车」 | 下拉，或按住「刹车」 | S 或 ↓ |
| 空气制动 `airbrake` | — | — | Q=-1 左 / E=+1 右（对应 PC 的 Q/E） |
| 暂停 | 顶栏「暂停/继续」，发 `toggle-pause` 事件 | 同左 | P |
| 重开 | 顶栏「重开」→ 二次确认 → `restart` 事件 | 同左 | R → Enter 确认 |

物理量：`steer/airbrake ∈ [-1,1]`（左负右正），`throttle/brake ∈ [0,1]`。体感通过重力向量在屏幕上的投影相对校准中立位计算；左右倾斜→steer，前倾→throttle，后仰→brake；带低通、死区、线性量程和屏幕旋转补偿。陀螺仪不可用/拒绝时自动回落虚拟摇杆。按住大按钮强制对应轴为 1，支持与摇杆转向多点同时触控。

## 协议 v2（`window.ControllerCore`，`VERSION 2.0.0`）

```json
{"type":"input","seq":12,"steer":-0.35,"throttle":0.8,"brake":0,"airbrake":0}
```

- 仅上述 6 字段；旧的 `tuck/jump/pause` 不再构造也不再被 mock/网关接受为业务字段。暂停/恢复为独立事件 `{"type":"event","event":"toggle-pause"}`；重开为 `{"type":"event","event":"restart"}`。
- 心跳 `{"type":"ping","t":毫秒}` / `pong`，5s 周期，20s 无消息判离线；重连退避 1/2/4/5s，配对失败（配对码过期/错误）不自动重连而提示重试。
- 1s 滑窗统计发送频率（约30Hz）；页面切后台释放 Wake Lock 并松开键盘，回前台恢复连接/体感校准。
- 手机暂停按钮切换自己的按钮文案并立刻发送 `toggle-pause` 事件；主机端实际冻结 HexGL（计时器不增长）并显示暂停面板，恢复时关闭面板。重开清空当前计时/护盾从倒计时重新开始。后端已修复断线重连不再重发 paired 的 bug，watchdog 重连后可以继续操控。

详细服务端视角见 [../docs/controller-protocol.md](../docs/controller-protocol.md)。

## 文件

- `index.html` / `css/controller.css`：暗色竞速 HUD、横屏优先、竖屏提示、顶部配对码/状态/延迟/体感/常亮状态，左手摇杆、右侧推进/刹车大按钮、键盘替代键帽、首次引导与确认遮罩。
- `js/core.js`：无 DOM 纯函数（体感、摇杆、合成、消息、白名单事件、配对码/地址、退避/延迟）。
- `js/ws-client.js`：通用连接状态机、心跳看门狗、断线重连、延迟统计，协议字段无关，保持原稳定实现。
- `js/app.js`：DOM 事件、Pointer/Touch、体感权限与校准、Wake Lock/全屏尝试、调试面板、`window.__controller.getSnapshot()` 自动化只读快照。
- `tools/mock-ws-server.mjs`：零依赖 RFC6455 mock，归一化并校验竞速输入、事件、seq 统计；`/api/stats` 查看。`tests/`：`core.test.mjs`、`ws-client.test.mjs`、`racing-mock.test.mjs`。
- 旧滑雪 E2E 报告截图和 `/demo`、`/monitor` 演示页已去除；真实双端链路由根 README 的浏览器验证步骤覆盖。
