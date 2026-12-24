# HexRush 飞船素材署名（v7.3）

本目录随游戏分发五艘可选飞船的缩略图与派生几何/贴图。除原船 Feisar 来自上游 HexGL 外，其余四艘由用户提供的素材包转换而来，源包原样保存在仓库 `design/ship-packs/`。

| 飞船 | 来源 | 署名 / 许可 |
| --- | --- | --- |
| Feisar | 上游 HexGL（`BKcore/HexGL`）原始建模与涂装，未修改 | 见 `docs/third-party-notices.md` 的 HexGL 章节 |
| Overtone | `overtone_sources.zip`（`Overtone.blend` + `Overtone_Default_Diffuse.png`） | 原包未附作者/许可文件，仅用于本项目非商业课程演示 |
| X-Star（`xstarfighter`） | `xStarFighter.zip`（`xStarFighter.fbx` + `Texture.png`） | 原包未附作者/许可文件，仅用于本项目非商业课程演示 |
| Fighter（v7.3 换装） | `spaceship_3.zip`（`spaceship.obj` / `spaceship.mtl` / `spaceship.blend` / `spaceship.fbx`，原样保存于 `design/ship-packs/spaceship_3/`；旧 `fighter.blend` 已退役删除） | 原包未附作者/许可文件，仅用于本项目非商业课程演示 |
| Ship03 | `ship03_blend.7z`（`ship03.blend`） | **K.L.Jonasson, Winnipeg, Canada · Triki Minut Interactive (www.trikiminut.com)**，为游戏原型 *Space Pioneer* 制作；包内附 `credit.txt` 与 CC Attribution 3.0 Unported / Attribution-ShareAlike 3.0 文本，原始文件保留在 `design/ship-packs/ship03/ship03/` |

转换脚本：`tools/export-ship-packs.py`（Blender 4.2；`-- fighter` 可只重导指定飞船并合并进 `design/ship-packs/export-summary.json`）。改动仅限网格合并/三角化、r53 格式导出、尺度归一化、按材质槽调色板与光照顶点色烘焙；未改写源文件。Fighter 的材质槽映射为 `hull_metal` 银蓝装甲 `(0.74,0.82,0.93)`、`hull_blue` 皇家蓝 `(0.07,0.24,0.78)`、`cockpit_glass` 青蓝座舱 `(0.20,0.60,0.95)`、`reactor` 橙红反应堆 `(1.00,0.58,0.16)`。

选船缩略图（`thumbs/*.png`，768×768）不是直接截图：先由 `tools/render-ship-previews.py` 从导出的 r53 几何/顶点色用 Blender Cycles 重渲 1024×1024 透明底模型图（`design/ship-previews/raw/`），再由 `tools/build-ship-thumbs.py` 与程序化深空/全息 HUD 背景合成。五艘均用同一套灯光、取景与合成参数，模型本身的外观（几何、配色、材质槽）与游戏内一致。完整说明见 `docs/third-party-notices.md` 与 `docs/v7.3-ship-previews-checkpoints.md`。
