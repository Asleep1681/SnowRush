# 雪境冲线（SnowRush）

单机 3D 滑雪速降体感游戏（课程演示项目）：PC 浏览器跑 Three.js 3D 游戏，手机浏览器当体感手柄，通过局域网 WebSocket 实时操控。

**背景故事**：见 [`docs/story-script.md`](docs/story-script.md)（游戏内登录后可在「故事」按钮查看）。

---

## 仓库结构（三部分合并）

| 目录 | 内容 | 技术栈 |
|---|---|---|
| `client/` | PC 3D 客户端：Three.js + Vite，登录/大厅/配对/游戏/结算流程 | JavaScript、Three.js、Vite |
| `controller/` | 手机体感手柄页：倾斜控制 + 虚拟摇杆兜底 + 断线重连 | 纯静态 HTML/CSS/JS |
| `backend/` | 后端/平台：Spring Boot REST + Netty WSS 网关 + 管理端 | Java 17、Maven、Spring Boot 3.5、Netty、MySQL/H2 |

## 快速开始（无 MySQL）

```bash
cd backend
bash scripts/run-h2.sh        # HTTPS 8443 + WSS 9443（H2 文件模式，数据落 backend/data/）
```

启动后：

- PC 游戏页：`https://<PC-IP>:8443/`
- 手机手柄页：`https://<PC-IP>:8443/controller?code=<4位配对码>`（配对码在大厅点「手机配对」获得）
- 管理端：`https://<PC-IP>:8443/admin/login`（admin / admin123，演示用请尽快改密码）

生产（MySQL 8）：`mvn spring-boot:run`，配置见 `backend/.env.example`。

## 开发模式（三端独立联调）

```bash
# 1) 后端（HTTP 8080 + 明文 WS 8080）
cd backend && mvn spring-boot:run -Dspring-boot.run.profiles=h2,dev

# 2) PC 客户端（Vite 5173，自动代理 /api 与 /ws 到 8080）
cd client && npm install && npm run dev

# 3) 手机手柄 mock 网关（可选，不依赖后端）
cd controller && npm run serve          # ws://127.0.0.1:8080/ws，配对码 1234
```

## 测试

```bash
cd backend  && mvn test        # 20+ 个自动化测试（H2，不依赖 MySQL）
cd client   && npm run build   # 构建验证
cd client   && node tools/smoke-test.mjs   # 核心逻辑冒烟
cd controller && npm test      # 59 个手柄单元测试（体感映射/协议/重连）
```

## 通信协议（速查）

- 配对：`POST /api/pair`（JWT）→ `{code, controllerUrl, expiresAt}`
- WebSocket：`wss://<PC-IP>:9443/ws?role=player|controller&token=<JWT>&code=<4位码>`
- 输入：`{"type":"input","seq":N,"steer":-1..1,"tuck":0..1,"brake":0..1,"jump":bool,"pause":bool}`（30Hz）
- 事件：`{"type":"event","event":"restart"}`
- 心跳：5s `ping` / `pong`，20s 无消息判离线
- 成绩：`{"type":"score","mode":"time|endless|slalom","score":N,"timeMs":N,"distanceM":N,"coins":N}`
  → `{"type":"score_ack","recordId":N,"best":N,"rank":N}`

详细协议：`docs/controller-protocol.md`、`docs/backend-api.md`。

## 游戏模式

| 模式 | 结束条件 | 排名依据 |
|---|---|---|
| 计时速降 time | 滑完 1200m | timeMs 升序（撞障碍 +3s） |
| 无尽滑行 endless | 3 条命耗尽 | score 降序（距离 + 金币×10） |
| 旗门挑战 slalom | 滑完 1500m | timeMs 升序（漏门 +2s） |

## 操作

- **键盘**：A/D 或 ←/→ 转向，W/↑ 收身加速，S/↓ 刹车，空格跳跃，R 重开，Esc 暂停
- **手机**：左右倾斜转向，前倾收身加速，后仰/刹车按钮减速，跳跃大按钮，掉线时键盘仍可玩
