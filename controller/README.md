# 雪境冲线 · 手机体感手柄（`controller/`）

《雪境冲线》的手机浏览器手柄页：**纯静态 HTML/CSS/JS，无需构建、无第三方依赖**。手机扫码/打开链接即可作为体感手柄，通过 WebSocket 与 PC 网关配对，30Hz 上报倾斜与按钮状态；传感器不可用或被拒绝时自动降级为虚拟摇杆。

**无手机时的电脑端**：桌面浏览器（无触摸能力）会自动切换为**键盘控制**——`W` 前进、`A` 左转、`S` 刹车、`D` 右转、`空格` 跳跃，隐藏虚拟摇杆与点击大按钮，手机端交互保持不变。

- 协议细节（字段、频率、心跳、重连、映射公式）：[`docs/controller-protocol.md`](../docs/controller-protocol.md)
- 测试记录（已测/未实测项、延迟与稳定性数据）：[`docs/controller-test.md`](../docs/controller-test.md)
- 证书与手机访问步骤：[`docs/controller-https.md`](../docs/controller-https.md)

## 1. 目录结构

```
controller/
├── index.html                # 手柄页（横屏 HUD：状态栏 / 大按钮 / 摇杆 / 键盘面板 / 遮罩 / 调试面板）
├── config.js                 # 可选运行时配置：wsBase、inputHz
├── manifest.webmanifest      # PWA 清单（全屏、横屏、图标）
├── css/controller.css        # 样式：安全区、竖屏旋转提示、大触控目标、键盘面板、禁止滚动/缩放
├── js/
│   ├── core.js               # 纯逻辑（浏览器 window.ControllerCore / Node require）：姿态换算、映射、协议编解码、退避、延迟统计
│   ├── ws-client.js          # 连接管理（window.ControllerNet）：配对、心跳、看门狗、重连、延迟测量
│   └── app.js                # 页面交互：输入方式识别（触摸/键盘）、传感器权限/事件、校准、摇杆、键盘、遮罩、Wake Lock、调试面板
├── assets/icon.svg           # 图标
├── tools/
│   ├── mock-ws-server.mjs    # 零依赖 mock 网关（静态托管 + WS 协议 + /api/stats、/api/demo + HTTPS 可选）
│   ├── debug.html / debug.js # 桌面模拟/调试页（滑块 + 键盘 + 收发日志）
│   ├── demo.html             # PC 端实时数据演示看板（/demo：方向/加速/刹车/跳跃 + 10 秒曲线 + 事件记录）
│   ├── monitor.html          # mock 网关实时监控页（/monitor）
│   └── gen-cert.mjs          # 生成开发证书（mkcert 优先；未装时自动探测 Git 自带 openssl 回退，PowerShell 可直接运行）
├── tests/
│   ├── core.test.mjs         # 核心逻辑单元测试
│   ├── ws-client.test.mjs    # 连接管理单元测试（FakeWS + 虚拟时钟）
│   ├── mock-server.test.mjs  # mock 网关集成测试（真实 TCP + RFC6455 + Node 原生 WebSocket）
│   ├── e2e.browser.mjs       # 真实浏览器端到端测试（无头 Chrome + CDP + 真实触摸事件）
│   └── e2e/                  # 端到端/稳定性/HTTPS 报告与截图
└── package.json              # 仅脚本入口（无依赖）
```

## 2. 快速开始（桌面，无需证书）

需要 Node.js ≥ 22（测试用到内置 `node:test` 与原生 `WebSocket`；页面本身只要求现代浏览器）。

```bash
cd E:/PC_phone/controller
npm run serve
# 等价于：node tools/mock-ws-server.mjs --port 8080 --codes 1234
```

启动后终端会打印访问地址：

| 用途 | 地址 |
| --- | --- |
| 手柄页（电脑上自动为键盘模式） | `http://localhost:8080/controller/?code=1234&ws=same`（加 `&debug=1` 可同时显示调试面板） |
| 桌面调试/模拟器 | `http://localhost:8080/controller/tools/debug.html` |
| **实时数据演示看板（推荐，验证手机→电脑）** | `http://localhost:8080/demo` |
| 实时监控（输入频率/seq/延迟/最后输入） | `http://localhost:8080/monitor` |
| 统计接口 | `http://localhost:8080/api/stats`（演示缓冲：`/api/demo`） |

- **无手机（桌面浏览器）**：检测到设备没有触摸能力时自动进入**键盘控制**模式，用它替代原来的虚拟摇杆与点击刹车/跳跃按钮：
  - `W` 前进（`tuck=1`）、`A` 左转（`steer=-1`）、`S` 刹车（`brake=1`）、`D` 右转（`steer=+1`）、`空格` 跳跃（`jump=true`，按住生效、松开停止）；
  - `P` 暂停/继续，`R` 重开（`Enter` 确认 / `Esc` 取消）；窗口失焦或切到后台时自动松开所有按键，避免卡键；
  - 键盘模式下开始页显示键盘说明、隐藏体感入口与虚拟摇杆/点击大按钮，进入后显示键帽面板并随按键高亮；按下/松开立即发送，不等 30Hz 节拍；
  - 可用 `?input=keyboard` 强制键盘模式、`?input=touch` 强制原触摸/虚拟摇杆模式（带触摸屏的笔记本默认仍按触摸设备处理，可用 `?input=keyboard` 切换）；手机/平板仍保持原体感 + 虚拟摇杆 + 大按钮交互。
- 桌面 Chrome 窗口宽度小于高度时，触摸模式会显示竖屏旋转提示（`@media (orientation: portrait)`），把窗口拉宽或使用手机横屏即可；键盘模式不显示旋转遮罩。
- 不带 `ws=same` 时页面会按正式约定连接 `wss://<页面主机名>:9443/ws?role=controller&code=<code>`（即成员 A 的网管）；本地 mock 联调请保留 `ws=same`。

## 3. 手机访问

### 3.1 对接成员 A 的真实网关（正式方式）

1. PC 端启动游戏与 Java 网管（HTTPS `8443` 提供页面与配对码，WSS `9443` 提供 `/ws`）。
2. 手机与 PC 连同一 Wi-Fi，扫描电脑端二维码或打开：`https://<PC-IP>:8443/controller?code=<4 位配对码>`。
3. 首次进入点「启用体感并开始」（iPhone 弹出「动作与方向」权限点允许）→ 当前握持姿态自动记为中立位 → 倾斜即可控制。

> 页面资源全部使用绝对路径 `/controller/...`，因此 `/controller?code=1234`（无尾斜杠）也可正常加载；A 侧需把 `controller/` 目录整体映射到 `/controller/**`（见协议文档 §10）。如果网关地址不是默认的 `wss://<hostname>:9443/ws`，可在链接加 `?ws=wss://IP:端口/ws` 或在 `config.js` 改 `wsBase`。

### 3.2 用 mock 网关在手机上联调（无需 A）

```bash
# 1) 生成含本机局域网 IP 的开发证书（需先安装 mkcert 并在手机上信任其根 CA，详见 docs/controller-https.md）
node tools/gen-cert.mjs
# 2) 启动 HTTPS + WSS 的 mock 网关
npm run serve:https
#   等价于：node tools/mock-ws-server.mjs --port 8443 --codes 1234 --cert certs/dev-cert.pem --key certs/dev-key.pem
```

手机打开：`https://<PC-IP>:8443/controller/?code=1234&ws=same`（页面自动使用 `wss://<PC-IP>:8443/ws`）。防火墙需放行 8443（桌面 http 联调为 8080；正式网管为 8443/9443）。

> 手机通过局域网 IP 访问时**必须 HTTPS 且证书受信任**，否则浏览器不会授予传感器权限（页面会提示并降级到虚拟摇杆）。完整步骤与排查见 [`docs/controller-https.md`](../docs/controller-https.md)。

## 4. 操作与界面

| 区域 | 内容 |
| --- | --- |
| 顶部状态 | 配对码、连接状态（未连接/连接中/配对中/已连接/重连 Ns/配对失败）、延迟 ms（≤80 绿 / ≤200 黄 / >200 红）、体感状态（关/请求中/等待数据/开/被拒绝/不可用/异常）、屏幕常亮状态（开/关/不支持/未授权） |
| 顶部按钮 | 启用体感（开启后为「关闭体感」）、校准、暂停（暂停后为「继续」）、重开（需二次确认） |
| 体感模式 | 左下「刹车」大按钮、右下「跳跃」大按钮；底栏提示倾斜操作说明 |
| 虚拟摇杆模式（手机/触摸设备） | 左下摇杆（左右→转向，上推→加速，下拉→刹车），右下并排「刹车」「跳跃」大按钮 |
| 键盘模式（无手机/桌面） | 居中键盘面板：`W` 前进、`A` 左转、`S` 刹车、`D` 右转、`Space` 跳跃，按键时对应键帽高亮；底栏提示键盘操作；顶部隐藏体感相关按钮 |
| 横幅 | 连接/配对进度、断线重连（第 N 次、约 N 秒后）、网络较差（延迟 EMA>200ms）、服务端错误（临时） |
| 遮罩 | 首次操作提示（两个开始按钮）、配对码输入（缺失/格式错误时）、配对失败/过期（重试 / 更换配对码）、重开确认、竖屏旋转提示 |

- **按钮按住语义**：刹车/跳跃在按住期间持续生效（`brake=1` / `jump=true`），松开立即恢复并立即补发一条输入；支持**多点触控**（拖动摇杆的同时按跳跃/刹车）。
- **校准**：进入体感时自动以当前姿态为中立位；点击「校准」随时重设，立即输出 0；屏幕方向变化或从后台返回时自动重新校准并提示。
- **暂停**：切换 `pause` 并立即上报，底栏显示「已暂停 · 点击「继续」恢复」。
- **重开**：弹出确认框，确认后发送 `{"type":"event","event":"restart"}`，同时清空暂停状态。
- 页面已禁用滚动、双指缩放、双击缩放、长按菜单与文字选择；适配刘海/安全区（`viewport-fit=cover` + `env(safe-area-inset-*)`）；竖屏时显示「请横屏使用手柄」。

## 5. URL 参数与配置

| 参数 | 说明 |
| --- | --- |
| `code` | 4 位数字配对码。缺失或非 4 位时页面显示输入框并明确提示 |
| `ws` | 覆盖 WS 地址：`same`（同源 `/ws`）、`/path`、`ws://…`、`wss://…`；最终都会带 `role=controller&code=<code>` |
| `debug=1` | 显示桌面调试面板并启用滑块/调试键盘（触摸设备上仍为摇杆/体感优先） |
| `autostart=1` | 跳过首次提示，直接连接（触摸/桌面分别进入虚拟摇杆/键盘模式；仅自动化测试用） |
| `input=keyboard` / `input=touch`（或 `kb=1` / `touch=1`） | 手动指定输入方式：桌面无触摸默认 `keyboard`，触摸设备默认 `touch`；用于强制切换 |

`config.js`：

```js
window.CONTROLLER_CONFIG = {
  wsBase: '',   // 可选：'same' 或 'wss://192.168.1.10:9443/ws'；URL 的 ?ws= 优先
  inputHz: 30   // 输入发送频率，默认 30
};
```

## 6. 调试与联调工具

- **页面内调试面板（`?debug=1`）**：三个滑块（steer/tuck/brake）+ 「接管输入」开关；拖动滑块自动接管；键盘 `←/→ ↑ ↓ 空格 P C R Esc`（接管后优先于摇杆/键盘模式）；面板底部实时显示 `state/seq/tx Hz/rtt/mode/tilt/out`。取消接管后恢复体感/摇杆输入。桌面 Chrome 无传感器时，可在控制台用 `DeviceOrientationEvent` 测试替身 + `window.dispatchEvent(new DeviceOrientationEvent('deviceorientation',{beta,gamma}))` 合成传感器事件（自动化测试即用此法，见 `tests/e2e.browser.mjs` 的 S8 段）。
- **独立调试页 `/controller/tools/debug.html`**：面向没有手机的桌面环境，用滑块/键盘直接构造与手机端相同的 `input` 消息连接 mock 或真实网关，带收发日志、seq/频率/RTT 统计、手动 ping、发送重开事件。
- **实时数据演示看板 `/demo`（PC 浏览器打开）**：手机操作手柄时，电脑上实时显示「方向 steer（左转/直行/右转 + −1~+1 数值 + 指针）、加速 tuck、刹车 brake（亮红灯「刹车中」）、跳跃 jump（灯亮「跳跃中」）、暂停状态」，以及最近 10 秒四通道曲线、逐条变化事件记录（跳跃按下/松开、刹车踩下/松开、方向切换、重开事件、连接/断开）和最后一条输入 JSON。页面每 100ms 轮询 `/api/demo`（mock 网关在内存中保留最近 15 秒、最多 600 条带时间戳的输入样本与最近 20 条事件）；手机未操作超过 0.7 秒会自动标灰并提示「等待操作」。适合验收「刹车/跳跃/体感转向 是否真的传到电脑」。
- **监控页 `/monitor`**：观察 mock 网关收到的输入总数、近 2 秒频率、平均到达间隔、最后 seq、seq 缺口/回退、ping 数、重开次数、错误数、最后一条输入 JSON。
- **自动化钩子**：`window.__controller.getSnapshot()` 返回可序列化的运行快照（连接状态、seq、lastInput、tilt、joy、overlays、connStats 等），`enableTilt() / calibrate() / togglePause() / feedOrientation(beta, gamma)` 供自动化测试驱动；不绕过正常协议与逻辑。

### mock 网关常用参数

```bash
node tools/mock-ws-server.mjs --port 8080 --codes 1234,5678 \
  --expired 9999 --expire-after-ms 0 --pong-delay-ms 0 \
  --drop-once-after-inputs 0 --cert certs/dev-cert.pem --key certs/dev-key.pem
```

| 参数 | 作用 |
| --- | --- |
| `--codes` | 有效配对码（逗号分隔） |
| `--expired` | 始终判定过期的配对码（页面显示过期提示） |
| `--expire-after-ms N` | 首次配对后 N 毫秒过期（联调「过期」提示/重新配对流） |
| `--pong-delay-ms N` | 人为延迟 pong，用于验证「延迟显示 / 网络较差」分级 |
| `--drop-once-after-inputs N` | 收到 N 条输入后断开一次（close 1012），验证自动重连（约 1 秒后恢复） |
| `--cert` / `--key` | 启用 HTTPS + WSS |
| `--quiet` | 静默日志 |

## 7. 测试

```bash
cd E:/PC_phone/controller
npm test                    # 59 项：core 单元 + ws-client 单元（FakeWS/虚拟时钟）+ mock 网关集成（含 /demo、/api/demo）
npm run test:e2e            # 117 项：无头 Chrome + CDP 端到端，含 S16 电脑端 /demo 看板联动与 S17 无手机桌面键盘控制（需本机 Chrome/Edge）
node tests/e2e/https.browser.mjs    # 7 项：HTTPS/WSS 路径（需先生成 certs/）
node tests/e2e/stability.browser.mjs # 10 分钟稳定性（默认 600000ms，可加 --ms 60000 缩短）
```

E2E 使用本机 Chrome/Edge 无头模式（自动探测，找不到时设置环境变量 `CHROME_PATH`），不依赖任何 npm 包；结果写入 `tests/e2e/e2e-report.json`、`https-report.json`、`stability-report.json`，截图写入 `tests/e2e/screens/`。已执行的真实结果与未实测项（真机 Android/iOS、与 A 的真实网关联调）见 [`docs/controller-test.md`](../docs/controller-test.md)。

## 8. 给成员 A / B 的对接要点

- **A（网管）**：`/ws` 上实现 `paired / pong / error` 三个下行消息与 `input / ping / event` 三个上行消息（协议文档 §4）；把 `controller/` 映射为 `/controller/**` 静态资源；输入按会话聚合、异步批量入库；20s 无消息剔除会话；配对码失效/过期回 `paired ok:false` 或 `error` 并关闭（客户端不会自动重连）。
- **B（游戏）**：消费 `steer∈[-1,1]`（负左正右）、`tuck∈[0,1]`、`brake∈[0,1]`、`jump/pause` 布尔、`event: restart`；建议 300ms 未收到新输入按信号丢失处理；`tuck` 与 `brake` 同时为正时以 `brake` 优先（协议文档 §5）。
- 页面默认连接 `wss://<当前页面主机名>:9443/ws`；A 改端口/路径时用 `?ws=` 或 `config.js` 覆盖即可，无需改动页面代码。

## 9. 已知限制

- iOS Safari 不支持对普通页面做全屏与横屏锁定：页面用竖屏遮罩 + 提示引导横屏，其余功能不受影响；`requestFullscreen` / `orientation.lock` 失败会被静默忽略。
- iPhone 的 `DeviceOrientationEvent.requestPermission()` 需要 HTTPS、用户点击手势；拒绝后只能使用虚拟摇杆（可再次点击「启用体感」重试）。
- 手机横屏的 `90° / 270°` 两种朝向都已按公式处理；若个别机型 `screen.orientation.angle` 上报异常，可点击「校准」重设中立位。
- 桌面浏览器（无触摸）自动进入键盘控制模式，不启用体感；若用 `?input=touch` 强制触摸模式再点「启用体感」，桌面 Chrome 在安全上下文下存在 `DeviceOrientationEvent` 但永远收不到样本，页面会在 1.8 秒后提示「未检测到传感器数据」并切换虚拟摇杆。
- `navigator.vibrate` 仅 Android Chrome 支持；无用户手势时会被浏览器拦截（按钮按下时触发，属正常）。
- 真机 Android Chrome / iPhone Safari、真实网关联调尚未实测，详见测试文档。

## 10. 常见问题

| 现象 | 处理 |
| --- | --- |
| 打开提示输入配对码 | 链接缺少 `?code=1234` 或格式不对；扫码或手动输入 4 位数字 |
| 运行 `gen-cert.mjs` 提示「未找到 mkcert 或 openssl」 | 脚本会自动探测 Git 自带的 openssl 与常见 mkcert 安装位置；仍失败说明本机既无 Git 也无 mkcert：用 Git Bash 运行，或 `winget install FiloSottile.mkcert` 后重开终端 |
| 一直「重连 1s」 | WS 地址不对/网关未启动/防火墙拦截。mock 联调需带 `ws=same`；正式网关确认 `wss://<PC-IP>:9443/ws` 可达 |
| 「配对失败：配对码无效或已过期」 | 在电脑端刷新配对码后点「重试连接」或「更换配对码」 |
| 电脑上打开手柄页只看到键盘、没有摇杆/大按钮 | 正常：无触摸能力的桌面浏览器自动进入键盘模式（`W/A/S/D` + 空格）；手机或加 `?input=touch` 即回到原触摸手柄样式 |
| 点「启用体感」后自动变成虚拟摇杆 | 传感器不可用/权限被拒绝/1.8 秒无数据，页面会提示原因；检查 HTTPS 证书是否受信任 |
| 倾斜方向相反 | 点「校准」时保持自然握持重新校准；确认手机为横屏放置 |
| 竖屏时只看到旋转提示 | 正常行为，横屏后自动恢复 |
| 延迟一直 `--` | 尚未收到 `pong`（配对后立即探测一次，之后每 5 秒）；检查服务端是否原样回显 `t` |
