# SnowRush 后端

「网络互联版 3D 体感游戏」的后端/平台模块（成员 A）：Netty WSS 网关、账号与积分、排行榜、配对转发、MySQL、管理端与部署。

## 技术栈

Java 17 · Maven · Spring Boot 3.5 · Netty 4.1 · MySQL 8 · JWT(jjwt) · BCrypt · Thymeleaf + Bootstrap

## 快速开始

**无 MySQL 也能跑**（H2 文件模式，数据落 `backend/data/`，重启不丢）：

```bash
bash scripts/run-h2.sh            # HTTPS 8443 + WSS 9443
bash scripts/run-h2.sh --dev      # HTTP 8080 + 明文 WS（调试）
```

**生产（MySQL 8）**：

```bash
# 1) 建库（MySQL 8）
mysql -e "CREATE DATABASE snowrush DEFAULT CHARACTER SET utf8mb4;"

# 2) 生成证书（HTTPS/WSS 需要）
bash scripts/generate-keystore.sh

# 3) 启动（默认 profile 连 MySQL localhost:3306/snowrush；按 .env.example 配环境变量）
mvn spring-boot:run
```

启动后：
- PC 游戏页：`https://<PC-IP>:8443/`
- 手机手柄页：`https://<PC-IP>:8443/controller`
- 管理端：`https://<PC-IP>:8443/admin/login`（admin / admin123，演示用请尽快改）
- REST API：`/api/**`（见 ../docs/backend-api.md）

## 测试

```bash
mvn test
```

20 个自动化测试（H2，不依赖 MySQL）：注册登录、封禁立即生效、配对码、三模式排行榜排序、分数校验入库与
积分累加、网关配对/输入转发/事件转发/心跳/分数应答、管理端权限。

网关集成测试用 Java-WebSocket 客户端直连真实 Netty 端口（测试 profile 随机端口、明文 WS）。

## 目录结构

```
backend/
├── pom.xml
├── .env.example            # 环境变量样例（禁止提交真实密钥）
├── scripts/generate-keystore.sh
├── scripts/run-h2.sh       # 无 MySQL 一键启动（H2 文件模式）
├── tools/ws-test.html      # WebSocket 联调工具（浏览器打开）
├── data/                   # h2 profile 数据落盘目录（已 gitignore）
├── src/main/java/com/snowrush/
│   ├── auth/               # 注册登录、JWT
│   ├── game/               # 排行榜、配对码
│   ├── gateway/            # Netty WSS 网关（独立端口 9443）
│   ├── admin/              # 管理端（会话鉴权）
│   ├── repository/         # JdbcTemplate 数据访问
│   └── config/             # 配置属性绑定
└── src/main/resources/
    ├── application.yml / -dev / -h2 / -test
    ├── db/schema.sql、data.sql
    ├── static/game/、static/controller/   # B/C 构建产物投放处
    └── templates/admin/                   # 管理端页面
```

## 给 B/C/D 的接入说明

- **B（Three.js PC 页）**：构建产物放 `src/main/resources/static/game/`，经 `https://<PC-IP>:8443/` 访问。
  登录→`POST /api/pair` 拿配对码→`wss://<PC-IP>:9443/ws?role=player&token=<JWT>&code=<码>`。
- **C（手机手柄页）**：构建产物放 `src/main/resources/static/controller/`，手机打开
  `wss://<PC-IP>:9443/ws?role=controller&code=<码>`；每 5 秒发 `ping`，输入按 30Hz 发送。
- **协议细节**：`../docs/backend-api.md`；部署与手机信任证书：`../docs/backend-deployment.md`。
- 联调工具：`tools/ws-test.html`（浏览器打开，可模拟双端收发）。

## 已知限制

- 默认 profile 连 MySQL（技术约定）；本机无 MySQL 时用 `h2` profile（`scripts/run-h2.sh`），数据落 H2 文件。
- MySQL 8.0.46 实测通过：建表、数据持久化、排行榜、配对转发全链路验证。
- 管理端会话无过期；输入转发在内存，重启丢失进行中配对。
- 封禁在用户下次调用受保护接口/WS 分数提交时立即生效（token 有效期内也拦截）。
- 仅课程演示：无付费、无广告、无真实用户数据。
