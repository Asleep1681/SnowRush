# 雪境冲线 · PC 3D 客户端（成员 B）

网络互联版 3D 体感滑雪游戏的 PC 浏览器端：Three.js + Vite 实现，三个模式、键盘 + 手机 WebSocket 输入、登录/大厅/配对/结算/排行榜界面、音效。

## 快速开始

```bash
cd client
npm install
npm run dev      # 开发服务器 http://localhost:5173
npm run build    # 构建到 client/dist（供 A 的 Spring Boot 静态目录）
npm run preview  # 本地预览构建产物
npm run mock-ws  # 启动本地 mock WebSocket（ws://127.0.0.1:9443/ws，联调用）
```

## 环境变量

| 变量 | 默认 | 说明 |
|------|------|------|
| `VITE_API_BASE` | 按 `window.location` 推导 | REST API 根地址，如 `https://192.168.1.10:8443` |
| `VITE_WS_URL` | 按 `window.location` 推导（https→wss） | WebSocket 地址，如 `wss://192.168.1.10:9443` |
| `VITE_DEV_API` | `http://127.0.0.1:8080` | Vite 开发代理 `/api` 目标 |
| `VITE_DEV_WS` | `ws://127.0.0.1:8080` | Vite 开发代理 `/ws` 目标 |

开发时把后端跑在 8080，Vite 自动代理 `/api` 与 `/ws`；生产由 A 的 Spring Boot 直接托管 `dist/`。

## 目录结构

```
client/
├── index.html            # Vite 入口页
├── vite.config.js
├── public/
│   ├── controller.html   # 手机手柄页（倾斜+按钮，经 WS 控制 PC）
│   └── assets/
│       ├── audio/        # BGM/风声/摩擦/金币/碰撞/过门（CC0，来源见 docs/client-assets.md）
│       └── textures/     # 雪地/岩石/树/木纹纹理（CC0）
├── src/
│   ├── main.js          # 流程编排：登录→大厅→配对→游戏→结算
│   ├── config.js        # 全局配置：API/WS、模式参数、物理手感、镜头、网络
│   ├── scene/scene.js   # 3D 场景：雪坡/天空/雪山/树/岩石/旗门/金币/角色/跟随镜头
│   ├── player/skier.js  # 滑雪角色：下滑/转向/收身/刹车/跳跃/碰撞硬直
│   ├── input/input.js   # 输入抽象：键盘与手机 WS 统一映射为 InputState
│   ├── modes/modes.js   # time / endless / slalom 三模式实现
│   ├── modes/mode.js    # 模式基类：碰撞/金币/旗门判定/结束统计
│   ├── ui/ui.js         # 登录/大厅/配对/HUD/暂停/结算 DOM 界面
│   ├── net/api.js       # REST：登录/注册/配对/排行榜（后端未就绪自动降级 mock）
│   ├── net/ws.js        # WebSocket：手机输入/心跳/成绩提交/断线检测
│   └── audio/audio.js   # 音频管理：文件优先 + Web Audio 程序合成兜底
├── tools/mock-ws.mjs    # 本地 mock WS（联调用，非最终实现）
└── dist/                # 构建产物（提交给 A 挂静态目录）
```

## 已实现模式

- **time 计时速降**：固定 1200m 雪道，撞障碍 +3 秒罚时，按 `timeMs` 升序排名。
- **endless 无尽滑行**：程序化无限生成，速度渐快（上限 42 m/s），3 条命，分数 = 距离 + 金币×10。
- **slalom 旗门挑战**：固定 1500m 赛道，30 个左右交替旗门，漏门 +2 秒，按最终用时排名。

## 操作

| 输入 | 键盘 | 手机手柄页 |
|------|------|-----------|
| 转向 | A/D 或 ←/→ | 倾斜（gamma/30） |
| 收身加速 | W/↑ | 「加速」按钮 |
| 刹车 | S/↓ | 「刹车」按钮 |
| 跳跃 | 空格 | 「跳跃」按钮 |
| 重开 | R | — |
| 暂停 | Esc | 暂停按钮 |

手机输入经 WebSocket 送达，映射为统一 `InputState { steer, tuck, brake, jump, pause }`，游戏逻辑不区分输入来源。断线时键盘仍可玩。

## 自测清单

- [x] `npm run build` 成功（563 KB，gzip 150 KB）
- [x] 键盘可完整玩一局（3 个模式均可）
- [x] 手机 WS 输入控制角色（倾斜转向、加速/刹车、跳跃）
- [x] 配对码和二维码显示，配对成功/断线状态可见
- [x] 三个模式可切换，结束条件和计分符合约定
- [x] 成绩通过 WS 提交，结算页显示最好成绩/排名
- [x] 排行榜按模式加载，个人最佳正确
- [x] 断线时键盘仍可玩，成绩上传失败有重试
- [x] 音效/BGM 可静音，素材来源已登记（见 docs/client-assets.md）
- [x] 本地资源运行，不依赖外部 CDN；音频/纹理加载失败有合成/纯色兜底

## 已知限制

- 后端未就绪时 REST 自动降级本地 mock（账号/排行榜为演示数据，仅联调用）。
- mock WebSocket 需 `npm run mock-ws` 启动；真实联调以 A 的 Netty 服务为准。
- 纹理若未下载成功，回退纯色材质（低多边形风格可接受）。
- 音频若文件缺失，用 Web Audio API 合成兜底（金币/碰撞/过门/风声/BGM 均有合成版）。
- Canvas 截图验证需浏览器环境；建议人工打开 `npm run dev` 走一遍流程。

## 给 A/C 的对接说明

- **A（后端）**：REST 契约见 `docs/client-design.md`；WS 消息格式（input/event/ping/score/score_ack/paired/error）见 `docs/client-input.md`。构建产物 `client/dist/` 直接挂 Spring Boot 静态目录即可。
- **C（手机手柄页）**：`public/controller.html` 已实现倾斜 + 三按钮，经 `wss://<PC-IP>:9443/ws?role=controller&token=<JWT>&code=<code>` 连接，输入格式 `{"type":"input","seq":N,"steer":-1..1,"tuck":0..1,"brake":0..1,"jump":bool,"pause":bool}`。
