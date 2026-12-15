# Three.js 本地接入与使用

2026-11-14：已从用户提供的 `E:\CET6\three.js-master.zip` 提取 Three.js 0.187.0。接入方式是同源静态资源，不需要独立的 Three.js 服务，也不需要为这一步部署 GPU 服务器。浏览器在用户设备上渲染三维画面。

> 第五阶段更新（2026-11-14）：真实三维星图现已接入 `star-map.html`，应用壳 v54；两种视图共用真实图数据。本文下方保留最初的独立技术预览接入记录，不能将演示词当作用户星图；当前实现、交互与验收见 `STAR_MAP_PHASE5.md`。

## 打开已接入的验证页面

在本项目目录执行：

```powershell
npm.cmd run devtools:three
```

这会启动临时本地服务，在 Edge 中打开 `three-preview.html` 和开发者工具。也可以执行 `npm.cmd run dev`，再访问 `http://127.0.0.1:8765/three-preview.html`；学习页侧栏和二维星网导航也有入口。

- 鼠标或单指拖动旋转，滚轮或双指缩放；点击星点或词汇按钮选择，点击“重置视角”恢复相机。
- 页面使用 6 个固定演示词群和 6 条演示关系。演示选择不写入本机学习数据或星图。
- 核心、相机控制和页面均来自本站，未引用 CDN。应用壳更新为 v52；首次在线安装缓存后，可离线重开，包括无扩展名及带查询参数的地址。
- 当前运行时需要 WebGL2；初始化失败或上下文丢失时，页面提供回到二维星网的入口。
- 正式三维星图仍待实现：真实关系的三维布局、词群展开、多选、邻居聚拢、可读性和性能优化。本页只验证库接入与基本交互，不能当作这些功能已完成。

## 资源与复现

`vendor/three/` 中只保留以下内容，未复制整个源码仓库：

| 文件 | 作用 |
| --- | --- |
| `three.module.js`、`three.core.js` | 浏览器 WebGL 渲染核心，内部相对依赖保持不变 |
| `addons/controls/OrbitControls.js` | 鼠标与触摸的旋转、缩放、平移控制 |
| `LICENSE` | 原始 MIT 许可证 |
| `manifest.json` | 版本、来源压缩包及 SHA-256 校验值 |

提取的原始文件合计约 2.18 MB，使用压缩包中的浏览器构建，不需要编译 Three.js 或额外安装 npm 的 three 包。后续需要其他插件时，应从同一版本提取插件及其依赖。

复现安装：

```powershell
npm.cmd run three:setup
# 指定其他来源位置：
npm.cmd run three:setup -- --archive "E:\CET6\three.js-master.zip"
```

安装脚本只读取固定白名单文件，不整包解压；更换版本后还应检查依赖、更新应用壳版本并重新运行浏览器测试。部署线上时，把 `vendor/three/` 连同本项目的 HTML、JS、Service Worker 一起上传到现有静态站点，并保留许可证。本次完成本地接入，没有向线上站点发布。

## 代码如何使用

页面先通过 import map 把模块名映射到本地路径：

```html
<script type="importmap">
{"imports":{"three":"./vendor/three/three.module.js","three/addons/":"./vendor/three/addons/"}}
</script>
```

随后在 JavaScript 模块中导入：

```js
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
```

完整运行代码见 `three-preview.mjs`。它使用动态导入，以便在加载或初始化失败时显示二维入口；核心流程相同：

| 对象 | 在本页中做什么 |
| --- | --- |
| `Scene` | 容纳词群、关系线和背景星点 |
| `PerspectiveCamera` | 决定从哪里、以什么视角观察 |
| `WebGLRenderer` | 将场景和相机转换为画布上的图像 |
| `Mesh` / `LineSegments` | 表示词群星点与关系连线 |
| `OrbitControls` | 更新用户操作后的相机姿态 |
| `Raycaster` | 将点击位置转换为选中的三维星点 |

当前页面只在相机、尺寸或选择变化时重绘；没有持续播放的背景动画。DOM 标签跟随三维投影，便于直接阅读和键盘选择。使用 HTTP/HTTPS 打开，不使用双击 HTML 的 `file://` 方式。

## 验证方式

```powershell
npm.cmd run test:e2e -- tests/browser/three-preview.spec.cjs
npm.cmd run test:all
npm.cmd run test:report
```

Three.js 专用检查在桌面 Chrome、桌面 Edge、手机 Chrome 模拟视口中验证渲染、标签和射线选取、旋转、重置、页面溢出、同源资源、离线重开与无 WebGL2 的降级。手机模拟与浏览器自动化不代替真机体验、硬件 GPU 性能或大规模真实星图的验收。

## 本次验证结果

2026-11-14 执行 `npm.cmd run test:all`：40 项模块检查、26 项现有浏览器回归、15 项 Playwright 检查全部通过，共 81 项。其中 Three.js 专项为 3 种环境各 3 项，共 9 项；另实际验证了专用 Edge 启动器打开三维页面与 DevTools，核对了桌面和手机模拟截图。所有运行时文件与记录的 SHA-256 一致。

回归中修正了两个既有测试的时序假设：补充词库检查等待首次延迟加载结束；布局检查以第一次实际保存返回的位置验证后续稳定性。应用的词库和布局行为未因此改变。

## 来源

- 用户提供的 Three.js 源码包：`three.js-master/package.json`、`manual/pages/installation.html`、`src/renderers/WebGLRenderer.js`、`examples/jsm/controls/OrbitControls.js`。版本与依赖以实际包为准，校验信息见 `vendor/three/manifest.json`。
- 项目阶段范围：`STAR_MAP_DESIGN.md`、`STAR_MAP_PHASE3.md`。
