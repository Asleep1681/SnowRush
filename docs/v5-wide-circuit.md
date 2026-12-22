# v5 宽体赛道 · MAGLEAP 磁跃飞坡 · 600 限速 · 清晰度升级

v5 是针对驾驶手感与画面观感的一次玩法级重构。它保留 v4 的原创 Sculta 建筑、漂移机制、三赛制、手机手柄与后端协议，只改动赛道物理尺寸、原近道的形态、战机速度上限及 HexGL 游戏画面的渲染清晰度。

![v5 宽体环道与 Aurora Crown](screenshots/v5-wide-circuit-crown.jpg)

## 1. 旧窄桥近道已删除

- v3/v4 的 4 条 `13→24` 世界单位窄桥不再烘焙进碰撞图/高度图，也不再生成桥面、霓虹边轨、虚线、侧裙或入口针环。
- `arena.shortcuts` 现在为空数组；主门位从 v4 的 12（含 4 个针冠）恢复为 **8**：1 座 Aurora Crown + 7 座 Aegis Halo 检查点。
- `hexrush-arena.js` 中旧 `prepareShortcuts`、`deckTexture` 等实现仅作为历史参考保留，**没有任何调用点**；v5 的运行时由独立 `hexrush-jumps.js` / `hexrush-runway.js` 提供。
- 原 `DATA.shortcuts` 的 id、颜色、旧 Bezier leave/merge 锚点保留下来，用途改为确定四座新飞坡的起跳与落点；不再使用其窄桥宽度或旧桥面高度。

## 2. 道路加宽：可行驶面积 +58.5%

`tools/build-wide-circuit.py` 读取原始 Cityscape 碰撞/高度图（原文件不变），输出 `collision-wide.png`、`height-wide.png`，同时放入低/高质量两个纹理入口。

- 原碰撞图 R=255 的可行驶像素：**301,205**。
- 每个边界向外做欧氏半径 **24 世界单位（8.192 px）** 的圆角扩张：新增 **176,321** 个可行驶像素，总计 **477,526**（约 +58.5% 面积）。
- 原主路可见宽度约 80 世界单位；v5 名义可行驶宽度约 **128**，起点横截面浏览器实测左 61 + 右 64.75 ≈ **125.75** 世界单位。
- 每个新增像素的 24-bit 高度从最近的原可行驶有效像素复制，因此边缘是沿原坡面自然延伸的平台，不改变原有山脊/低谷/近道高度；`elevationDelta` 照常叠加。
- 新图仍为 2048²、2048/6000 像素比例；`Cityscape.js` 的高/低画质加载路径都改指宽图。`design/exports/wide-circuit.json` 保存尺寸、新增像素、SHA-256，供自动测试核对。

### 可见的加宽

仅扩大碰撞图会让隐形墙外移但画面看不出。`hexrush-runway.js` 沿实时闭环中心线（269 点 Catmull-Rom 4 倍细分 → 1,072 个采样）生成两侧**霜蓝合金肩道**：

- 每侧从距中心 30.0 延展到 62.5 世界单位（内侧压住原冰霜甲板约 10 单位，无缝叠合；外沿落在物理宽边内）。
- 程序生成 256×1024 可平铺拉丝金属/斜纹甲片/虚线分道/细导光槽纹理，环绕重复 210 次；MeshBasic 自发光纹理确保高速下仍可辨车道。
- 外侧冰蓝护栏、内侧青色接缝光带、深海军蓝装甲侧裙；原 v4 冷锻中心甲板仍保留在中间，视觉上是原赛道向两边扩建，而非替换旧场景。
- 霜卫航标同步外移 24 单位，继续悬浮在新路缘外侧，不占行车道。

![加宽后的实战发车画面](screenshots/v5-wide-runway-start.jpg)

## 3. MAGLEAP 磁跃飞坡：可选的凌空近道

四条旧近道改造成四个可选磁力跃升台，仍然连接原来的两处道路锚点，但中间不再有桥：从高处/低处的踢台起飞，沿直线弦跨过天空落到另一段宽路面。

| id / 全息名称 | 中文 | 起飞点 → 落点（世界 x,z） | 落差（停机坪高度） | 飞行弧线参数 `arc` | 空中帧数 @60fps | 飞行 HUD |
|---|---|---|---:|---:|---:|---:|
| `aurora` AURORA LEAP | 极光飞跃 | (559.3, 643.0) → (1257.4, 1136.9) | 约 −258（高空俯冲） | 140 | 158（2.63s） | 541 |
| `titan` TITAN ASCENT | 泰坦跃升 | (−1181.2, 751.3) → (−1073.6, 1693.5) | 约 +428（喷射爬升） | 125 | 176（2.93s） | 539 |
| `polar` POLAR LEAP | 极地飞跃 | (−1062.1, −527.6) → (−567.5, −1525.0) | 约 −377（切弯下落） | 160 | 205（3.42s） | 543 |
| `zenith` ZENITH SOAR | 天顶跃升 | (899.5, −1135.2) → (543.9, −2182.9) | 约 +308（爬升登顶） | 100 | 205（3.42s） | 540 |

### 3.1 斜坡与落点

- 每座踢台：长 **64**、宽 **30**（半宽15）、唇口较当地甲板抬高 **12** 世界单位，直线坡度约 10.6°。实物是带厚度侧裙的楔形磁力踢台，表面为青色/橙色/紫色/绿色四套自发光导向箭头纹理，前缘有冰瓷护栏、发光唇口条与两枚固定夹块——分别呼应旧近道的强调色。
- 位置自适应：脚本从旧 leave 点沿“leave→merge”直线弦扫描**加宽后**的 R255 地图，找到新宽度下的外缘作为唇口；台脚=唇口后退64单位。落点=旧 merge 点向路内再进 **28** 单位。飞行弦长约为 855 / 948 / 1113 / 1106 世界单位。
- 起飞台局部覆盖写入高度图（线性上升+抬升），并在其附近为碰撞像素留 1.4 世界单位栅格余量，保证贴边驶过也不会被像素取整误判撞墙；这只添加可选台面，不铺任何空中桥。
- 落点画有随强调色呼吸的圆形全息靶（外环/主环/六边晶心），位于真实 R255 普通路面上；落地后就是正常驾驶，无需任何后续特殊路面。

### 3.2 自动触发与飞行

- 当战机以 ≥ **115 km/h**（内部速度1.15）驶过台唇后方12.5单位捕获窗，且横向在台面范围内，自动发射；错过或未上斜坡就正常沿宽路行驶，完全不强制。
- 起跳时清除地面漂移/氮气状态；飞行中速度由弦长/飞行帧数决定（HUD 539–543），不受路面高度吸附或碰墙逻辑干扰。地面加速/油门/刹车不再改变轨迹，转向只产生轻微视觉侧倾；俯仰沿高度抛物线导数变化。
- 轨迹：水平 XZ 从唇口到落点线性插值；垂向 `y(u)=lerp(y0,y1,u)+4·arc·u(1-u)`，u=0→1。这是确定性的喷射-抛物线弧（上升段允许向高处落点“动力爬升”），不模拟任意自由落体/失败坠毁。
- u≥1 精确贴合落点甲板高度+悬浮偏置，恢复战机速度为 `min(maxSpeed, 飞行水平速度)`，进入26帧冷却并回到 `ShipControls.update` 的原始地面物理。`stats.jumps` 记录成功次数，帧步进测试确认每次落地后继续前进仍无碰撞、不触发 GAME OVER。

![AURORA LEAP 全息牌、三角导向踢台与加宽肩道](screenshots/v5-magleap-aurora-ramp.jpg)

| 苔原橙 TITAN ASCENT 踢台侧视 | 极地紫 POLAR LEAP 落地靶 |
|---|---|
| ![Titan 飞坡](screenshots/v5-magleap-titan-ramp.jpg) | ![Polar 落点](screenshots/v5-magleap-polar-landing.jpg) |

### 3.3 实机空中画面

| AURORA LEAP：从高空路俯冲向远端下层回环 | POLAR LEAP：紫色强调，越过内圈直落对面车道 |
|---|---|
| ![极光飞跃](screenshots/v5-magleap-flight-aurora.jpg) | ![极地飞跃](screenshots/v5-magleap-flight-polar.jpg) |

以上为实际 Three.js 渲染帧，HUD 显示飞行速度；第四张表内可见落点高度与目标误差。

## 4. 速度与操控：600 上限

HUD 速度 = `(speed + boost) × 100` 四舍五入。v5 引入内部绝对硬上限 `hardSpeedCap = 6.0`，并把油门速度与所有增益总和一起钳制：

1. 地面油门 `speed` 上限 `maxSpeed` 本身就低于6。
2. `boosterCheck` 中先正常衰减/取得漂移或氮气带奖励，再计算 `boostHeadroom = max(0, 6.0 - speed)`；`boost = min(boost, boostHeadroom)`。
3. `stats.topSpeed` 记录 `speed+boost`，因此同样永远 ≤6.0 → 上报/结算的 `topSpeedKph ≤ 600`。
4. 碰撞掉速、漂移充能/释放、氮气带加速与转向灵敏度公式保持原结构；重启 `reset()` 额外清空残留排斥力/累计偏航，避免撞墙后重开被旧冲量带偏。

| 难度 | 用途 | 巡航 `maxSpeed` / HUD | 奖励 `boosterSpeed` | 巡航实测 | 注入最大增益实测 | 加速 `thrust` | 备注 |
|---|---|---|---:|---:|---:|---:|---|
| 0 新秀 | sprint / circuit | 5.3 → **530** | 1.6，受余量钳制 | 530 km/h，live=5.300 | **600 km/h**，boost被限到0.700，live=6.000 | 0.023 | 转向保持0.0125；漂移更易保持线路 |
| 1 专业 | grandprix | 5.4 → **540** | 1.5，受余量钳制 | 540 km/h，live=5.400 | **600 km/h**，boost被限到0.600，live=6.000 | 0.033 | 加速更猛、转向0.0135更强，护盾损伤更低；极速不再高于新秀 |

旧版新秀巡航700、专业960且再加真空速增益会显示900+；v5 两档最高都封顶600。表内为无碰撞确定性长直线油门/增益注入结果，`stats.topSpeed` 实测分别封顶6.0。

### 漂移验证（宽路 + 限速后）

在起点长弯使用实际碰撞开启的确定性物理：先全油门，再同时 throttle=1、drift=1 与向弯内转向。修复 reset 残留排斥后：

- 入弯约 **414 km/h**、steer −0.25：连续漂移90帧，零碰撞，充能0.922，松开释放 driftBoost，HUD瞬时到 **583**。
- 入弯约 **483 km/h**、steer −0.4：连续漂移90帧满充能1.000，零碰撞，松开后 boost=0.665、HUD **597**。
- 入弯约 **529 km/h**、steer −0.55：同样90帧满充能、零碰撞，松开 HUD **597**。
- 旧低速基线与高速可控工况均能保持 `isDrifting=true`、正侧倾、充能并释放 `driftBoosts=1`；错误的反向/过大转向仍会撞墙/掉速，保留漂移作为需要练习的技巧而非自动过弯。

## 5. 更清晰的游戏画面（仅 HexGL，不改其他场景）

![中央圣所与加宽后的环道](screenshots/v5-wide-circuit-nexus.jpg)

所有改动都在 vendored HexGL 的帧缓冲/纹理层，不触碰主页面登录/大厅/HUD DOM、手机手柄页面、后端模板或任何其他场景的样式与逻辑。

| 项目 | v4及以前 | v5 默认 `quality=2` |
|---|---|---|
| WebGL 缓冲 | 浏览器视口 1440×900（CSS像素即缓冲像素） | **2160×1350**（1440×900 ×1.5 超采样）；高 DPI 屏按 `clamp(devicePixelRatio,1.5,2.0)` |
| MSAA | `antialias:false` | `antialias:true`（与超采样叠加） |
| 后处理缓冲 | 1440×900 RenderTarget | 与绘制缓冲同为 **2160×1350**，避免最终屏幕复制把清晰度降回原样 |
| 游戏 HUD 画布 | 1440×900 背衬，高 DPI 下发虚 | **2160×1350** 背衬，绘制坐标保持逻辑像素，CSS 仍铺满 iframe |
| 极光六边形着色器 | 按视口宽高 uniform | size/rx/ry 按超采样后尺寸同比放大，图案密度/位置不变 |
| 游戏纹理过滤 | anisotropy=1 | **anisotropy=8**（上限受 GPU 限制；低画质2），高速掠射角下甲板/机身/HUD 环更清楚 |
| 其他场景 | — | `quality=1` 仍为1×、无MSAA、2×aniso、低清贴图；`quality=0` 仍半分辨率；不修改任何 host/controller/backend UI |

`quality=3`（可选极高）使用2×超采样+MSAA+原有泛光/阴影，画面更亮更重；默认仍为2，强调清楚且不靠滤镜。Chrome 136 实测高质量 back buffer/render target/HUD 全部为2160×1350、MSAA=true、aniso=8；低质量为1440×900/1×/aniso2仍可正常发车。真实高 DPI 显示器与独显/集显帧率需要实机复核；软件 SwiftShader 的截图只用于功能/视觉验证，不作为GPU基准。

## 6. 文件与重建

| 文件 | v5 角色 |
|---|---|
| `design/sculta/*`, `design/exports/glb/*`, `sculpt-kit.test` | v4 原创建筑不变 |
| `tools/build-wide-circuit.py` | 原地图 → 加宽碰撞/高度图（需 Python、numpy、Pillow、scipy；仅构建期） |
| `client/public/hexgl/textures[.full]/tracks/cityscape/collision-wide.png`, `height-wide.png` | 加宽派生地图（两目录相同） |
| `client/public/hexgl/data/aurora-jumps.js` | 四座 MAGLEAP 名称/色相/锚点/弧高等参数 |
| `client/public/hexgl/hexrush-jumps.js` | 抬升台面/落点准备、程序踢台/靶纹/全息牌几何 |
| `client/public/hexgl/hexrush-runway.js` | 加宽可见肩道、护栏、侧裙 |
| `client/public/hexgl/bkcore/hexgl/ShipControls.js` | 硬上限、jumpSystem 状态机、干净 reset |
| `client/public/hexgl/bkcore/hexgl/HexGL.js`, `HUD.js` | 超采样/MSAA/各向异性/HUD缓冲；速度调校 |
| `client/public/hexgl/hexrush-arena.js`, `hexrush-arch.js`, `race.html`, `race-bridge.js` | 移除旧近道渲染/针冠，接入新模块；snapshot 增加 `stats.jumps`、`jumping` |
| `client/tests/v5-circuit.test.mjs` | 宽图哈希/尺寸、飞坡参数、接线、限速、清晰度静态回归5项 |

```powershell
# 宽地图（仓库根目录，系统 Python 有 scipy 时）
python tools/build-wide-circuit.py
# 前端构建、同步静态、测试（示例用本机 Node 绝对路径）
cd client; npm test; npm run build; cd ..
node tools/sync-static.mjs
```

## 7. 验证摘要

- **Sculta 套件** 4模型 / 25,852三角面仍有5项完整性测试通过；v4 的星穹圣所/霜卫/主门全部保留，移除的只是近道针冠和窄桥。
- **自动测试**：客户端 **18 / 18**（原8 + v4kit5 + v5新增5），手柄 **54 / 54**，后端 Maven **30 / 30**。
- **宽路**：浏览器读回宽碰撞图在起点横截面 drivable 左61+右64.75≈125.75；v5地图生成新增176,321像素，原图哈希不变。
- **四飞坡确定性实测**（dt=1，直接驱动真实 ShipControls + 宽图 + 新坡）：均在台脚对正出发后第11帧触发；空中帧数分别为158/176/205/205，与设计一致；落点误差≤0.001世界单位；落地/飞行碰撞数0；落地像素(255,255,255)；落地后再更新一帧仍 active、非 falling/destroyed、碰撞0。
- **速度**：两档900帧全油门实测见上表；注入 boosterSpeed 后均为HUD600、live6.000、stats.topSpeed6.000；飞行HUD539–543。
- **漂移**：414/483/529 km/h三种可控入弯均零碰撞产生 mini-boost，最高HUD597；重置后轨迹可重复（修复旧排斥残留）。
- **画质**：Chrome 136 headless/SwiftShader 1440×900下 quality1/2/3 均无JS异常完成boot/start；q2与q3截图显著更清晰（q3泛光更亮）；q1保持低清路径；未改任何其他页面。
- **生产构建**：Vite build 成功并同步到后端静态；对4174生产preview重新执行同一套确定性物理回归，限速（530/540→600）、四飞坡空中158/176/205/205帧、落点误差≤0.0005、零碰撞及落地后普通行驶全部与开发源一致；同步后的前端/后端静态文件SHA-256逐项一致。
