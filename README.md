# ELP PWA 独立版

这是从桌面版复制出的独立 PWA 版本，目录为 `E:\CET6\ELP-PWA`。它与 `E:\CET6\ELP` 和 `E:\CET6\PortableVer` 分开维护，本目录中的修改不会影响原有成果。

## 手机使用

PWA 需要通过 `https://` 或 `localhost` 打开，不能直接双击 `index.html`。

1. 将整个 `ELP-PWA` 文件夹部署到一个支持 HTTPS 的静态网站空间，或放到自己的 HTTPS 服务器。
2. 用 Android Chrome、Edge 或 iPhone Safari 打开网址。
3. 浏览器选择“添加到主屏幕”或“安装应用”。部分浏览器会在页面顶部显示“安装到主屏幕”。
4. 首次打开并等待词库加载完成后，页面资源和词库会缓存到本机，之后可离线背词。

## 电脑本地预览

双击 `tools/start.bat`（或运行 `npm run dev`），会用系统 Python 启动本地 HTTP 服务。它只绑定 `127.0.0.1`，适合在电脑上预览 PWA；手机不能访问电脑的 `127.0.0.1`。

如果 8765 端口被占用，脚本会自动选择后续空闲端口。

## 数据迁移

学习记录仍保存在浏览器本地。桌面版、PWA、不同浏览器之间不会自动共享记录。请在页面侧栏使用“导出学习数据”生成 JSON，再在 PWA 中使用“导入学习数据”恢复。

PWA 的统一备份 schema 现为 v3，包含星图快照与完整变更历史，并继续读取 v1/v2 学习备份；旧备份没有星图时明确保留本机星图。本地数据会在原有浏览器存储键内升级，避免复制整份历史导致存储空间骤增。旧进度在迁移初期保留原有汇总；单词首次在某个词库中评分时，该汇总会归到对应词库。之后的新进度按“词库 + 单词”分别保存。新学习事件包含唯一 ID、设备 ID、本地日期和时区；备份包含自己的 ID、父备份 ID、导出设备 ID 和自建词条，用于恢复与合并。

侧栏“合并学习数据”会保留本机与导入文件中的学习事件，按事件 ID 去重，再从合并后的事件重建进度和测验错题统计。相同 ID 但内容不同的事件都会保留；导入方事件会获得稳定的冲突 ID，并在预览中提示。不同事件若针对同一词且时间相同，按设备 ID、事件 ID 排出固定顺序以重建当前状态，但这不代表能还原真实先后。无法由事件解释的旧汇总按每词较大值保留，不相加；因此旧汇总无法拆分的分支新增量不保证无损。设置保留当前设备值。确认合并前会自动触发当前统一安全备份下载。星图自动查找可验证的共同版本，按共同历史处理增删改；删除与修改、群移除与新增关联、类型名称或关系身份重复等冲突必须在预览中选择。缺少可靠历史时明确选择保留本机、采用文件或只追加，不猜测删除。自建词使用新版历史检查点，改名与另一边编辑会关联为同一组冲突。

导入或合并前请另外保存可用备份，并关闭该站点的其他标签页；星图和自建词编辑已有写锁与版本检查，但学习评分和整份学习记录的跨标签页并发仍未全面保护。操作会先保存本地恢复记录，需要额外存储空间；写入失败会尝试恢复，若提示恢复未完成，停止操作，释放存储空间后重新打开页面。恢复记录不能替代独立备份。

## 目录内容

- 根目录入口与 PWA 配置：`index.html`、`star-map.html`、`three-preview.html`、`manifest.webmanifest`、`service-worker.js`、`icon.svg`、`icon-192.png`、`icon-512.png`
- `src/`：应用与星图全部 JS/ESM 运行时模块（`app.js`、`pwa.js`、搜索、Worker 索引、IndexedDB 存储、SRS 调度、语音朗读、时间线、日期选择、拼写、自建词库、备份合并、二维/三维星图等）
- `styles/`：样式文件（`styles.css`、`star-network.css`）
- `data/`：完整词库、词源与例句数据，必须保留；`*-core.json` 是启动时使用的去重轻量词库索引
- `vendor/`：本地 Three.js 浏览器运行时与许可证
- `docs/`：设计文档、阶段验收记录与环境说明（`docs/STAR_MAP_*.md`、`docs/THREE_SETUP.md`、`docs/DESIGN_TOOLS.md`、`docs/PERFORMANCE_OPTIMIZATION_PLAN.md`）
- `tools/`：本地启动脚本（`start.bat`、`start.ps1`）、词库导入脚本与工程检查工具
- `tests/`：纯模块单元测试、集成回归测试与 Playwright 浏览器测试

## 当前版本


- 学习后导出时间线会实时包含刚刚完成的词汇；手动设置结束时间后会保留该筛选范围。
- 学习队列完成后可点击“继续学习”生成下一批词汇，无需刷新页面。
- 快速测验答错的词会记录到页面中的“错题本”，支持点击回看、JSON 备份和清空。
- Service Worker 应用缓存版本为 `v65`；主屏幕启动地址使用站点根路径，避免 `/index.html` 重定向导致启动失败。应用更新会保留运行时词库缓存，应用壳优先从缓存显示，四个词库的去重核心索引并行加载，短语、例句、音标和词源等详细补充数据随后并行补齐，词库合并、搜索索引与查询均通过模块 Web Worker（`src/data-worker.mjs`）在后台线程执行，并将版本化派生索引缓存到 IndexedDB（`src/learning-store.mjs`）。“入门词汇”可在词库范围中单独启用。首次访问时，页面会将 Service Worker 接管前下载的词库响应写入同一运行时缓存，避免只在内存中可用而不能离线重开；缓存空间不足时不阻止在线学习，并在浏览器控制台报告缓存失败。
- 动态间隔复习（`srs.mjs`）：根据连续掌握情况动态增长复习间隔（3 天 → 7 天 → 19 天 → 上限 180 天），按钮实时预览下次复习时间，并兼容旧记录与备份合并重算。
- 语音朗读（`speech.mjs`）：基于浏览器 Web Speech API，支持美音/英音切换、自动朗读开关、快捷键 `R`、拼写听写朗读与例句逐句朗读；偏好纳入统一备份。
- 跨词库词源共享与卡片星图回显（`star-card-links.mjs`）：CET6 词源与音标自动共享给考研/TOEFL/SAT/入门/自建词库；背词卡片在揭晓答案后回显已建立的星图关联词，支持一键查阅词条或跳转 `star-map.html?group=...` 在星图中自动定位。
- 增量学习存储与跨标签页同步：每次评分增量写入 IndexedDB（`elp-learning-store-v1`），在 `localStorage` 达到容量上限时自动无缝回退至 IndexedDB 持久保存；多开标签页通过 `BroadcastChannel` 实时同步评分与备份快照变更。

- 快速查词支持空格分隔的多个关键字，可切换交集（全部关键词命中）和并集（任一关键词命中），也可启用全字匹配；结果显示命中来源并分页，每页 10 个词。
- 拼写练习的未学词汇按所选词库和词库频率抽取；已学词汇可按学习时间筛选。练习支持全拼和部分拼，部分拼可直接在缺字横线上逐字填写；Enter 校正或进入下一词、Alt 揭示答案、数字键 1 切换模糊标记、Shift+S 切换拼写方式、Shift+E 切换练习范围。
- 背诵方向新增随机模式，可设置“中→英”比例；每轮按比例生成两种方向并随机打散顺序，设置保存在本机和学习数据备份中。
- “自建词库”支持单词编辑和批量导入。批量文件使用 CSV/TSV（列为单词、中文释义、词性、美式音标、英式音标、短语、例句）或 JSON；表格字段内多项用分号分隔，短语和例句用 `英文 | 中文` 配对。提交前会预览，并跳过内置词库重名和重复词。
- CET6 词源：`data/etymology-cet6.json` 独立保存 OpenEtymology 的 2219 个 CET6 学习型词源条目，词源和词根词缀分字段存储；数据按 CC BY-SA 4.0 使用并保留来源信息。

## 星图开发状态

- 需求与分阶段计划见 [docs/STAR_MAP_DESIGN.md](docs/STAR_MAP_DESIGN.md)，前置验收见 [docs/STAR_MAP_READINESS.md](docs/STAR_MAP_READINESS.md)。
- 2026-11-13 第一阶段已新增 `src/star-map.mjs` 纯数据模块及 25 项星图测试：词群和具体来源身份、无向链接去重、多类型、改名、筛选聚合、孤立判定、成员更新、历史端点快照，以及自建词改拼写时保留链接 ID 的迁移与冲突预览。第一阶段设计及存储/备份接入约定见 [docs/STAR_MAP_PHASE1.md](docs/STAR_MAP_PHASE1.md)。
- 第二阶段已接入单词卡片“建立链接”、全部词库具体目标选择、默认/自定义类型、缺词自建后返回，以及自建词改拼写时的链接迁移。星图事实和变更历史保存在 IndexedDB；侧栏“链接星图 · 数据”可独立导出/恢复。第二阶段实现与验收见 [docs/STAR_MAP_PHASE2.md](docs/STAR_MAP_PHASE2.md)。
- 第三阶段已提供独立 `star-map.html` 二维星网：稳定布局、类型筛选、词群/成员展开、多选定位、具体链接管理、孤立群移除与撤销；学习页侧栏“链接星图 · 数据”可打开。支持平移缩放、鼠标与触屏操作、独立页面离线导航。实现及验收见 [docs/STAR_MAP_PHASE3.md](docs/STAR_MAP_PHASE3.md)。
- 第四阶段已完成统一学习备份 v3、可靠共同历史的星图合并预览、自建词改名冲突和跨存储恢复；详见 [docs/STAR_MAP_PHASE4.md](docs/STAR_MAP_PHASE4.md)。一次导出学习数据即可携带学习记录、自建词、偏好与星图，独立星图导出/恢复入口也保留。
- 默认进入真实三维星图，可在顶部切回二维；`star-map.html?view=flat` 可直接打开二维。WebGL2 或模块不可用时回到同页二维管理，已缓存后可离线使用。
- 2026-11-15 按用户体验反馈调整三维：依据实际链接形成关系簇，来源需点加号主动展开且紧贴主词；选中仍触发聚焦，三维取消双击推进，详见 [docs/STAR_MAP_CLUSTER_REVIEW.md](docs/STAR_MAP_CLUSTER_REVIEW.md)。
- 当前应用壳为 v65，IndexedDB 星图数据库仍为版本 2，图事实模型为 v1，独立星图备份为 v2（兼容 v1）。三维视图（`src/star-universe.mjs`）已加入标签宽度缓存（消除动画帧内布局回流）、连线材质池、深空背景星场与柔光晕视觉层次；真机体验仍待实测。星图保存需要 IndexedDB 与 Web Locks，Windows Chrome/Edge 已验证。

## 开发测试

- 运行模块测试：`node --test tests/*.test.mjs`。
- 学习流程浏览器测试：安装 Playwright 及其 Chromium 后运行 `node --test tests/learning-flow.integration.cjs`。也可通过 `NODE_PATH` 指向已有 Playwright，设置 `PLAYWRIGHT_CHROME_PATH` 使用本机 Chrome；测试使用临时端口、隔离浏览器和模拟词库，不读取或修改日常学习数据。
- 备份写入安全浏览器测试：`node --test tests/backup-safety.integration.cjs`，使用相同的 Playwright 配置和隔离存储。
- 全部浏览器回归：`node --test tests/*.integration.cjs`，包含桌面/手机视口的学习、查词返回、测验、复习、拼写，自建词与批量导入，以及备份安全测试。`tests/pwa-upgrade.integration.cjs` 使用实际词库，固定从本地旧提交 `73c3a74`（2026-11-12 核对的线上 v38）在临时本地地址模拟升级到工作区版本，并验证离线与缺失词库缓存后的重试；另以延迟 Worker 的独立场景验证首次访问缓存，不向线上发布，也不代替真实设备验收。
- 星图专用浏览器测试：`node --test tests/star-link.integration.cjs`，覆盖桌面/手机尺寸、建链及自建返回、防泄题、索引失败重试、离线、事务失败、中断恢复、旧备份兼容与多标签页。第二阶段检查记录保留于对应文档。
- 二维星网测试：`node --test tests/star-network.integration.cjs`；稳定布局纯函数测试见 `tests/star-network-layout.test.mjs`。第三阶段历史验收见对应文档。
- 第四阶段测试：`node --test tests/star-map-merge.test.mjs tests/unified-backup.integration.cjs`。第四阶段完整检查历史见对应文档。
- 第五阶段三维测试：`node --test tests/star-universe-layout.test.mjs tests/star-universe.integration.cjs`；2026-11-15 完整模块及集成检查共 98 项通过，Edge 二维/三维专项共 22 项通过；`npm run test:e2e` 共 24 项通过。
- `vocabulary.mjs` 的 `queryVocabulary(data, statuses, spelling)` 按忽略首尾空格和大小写的完整拼写查询，返回匹配词条、失败词库、待完成词库和 `complete`；`app.js` 导出 `queryAllVocabulary(spelling)`，对当前页面已加载的数据调用该接口。`complete` 只表示全部基础词库已加载，不保证可选补充词典、词源和音标已经加载；不同页面需建立自己的数据加载/共享方式，不应直接导入会初始化学习页面的 `app.js`。

## 浏览器调试与 Playwright 环境

项目开发依赖已由 `package-lock.json` 锁定；换电脑后，在本目录执行 `npm ci`，默认复用本机 Chrome 和 Edge；执行 `npx playwright install ffmpeg` 安装失败录像组件。独立 Chromium 可按需通过 `npx playwright install chromium` 安装。需要 Node.js 22 或更高版本及可运行的 `python`。Chrome/Edge 的开发者工具由浏览器自带，无需另外安装。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 在本机 8765 端口启动 PWA，访问 http://127.0.0.1:8765/ |
| `npm run devtools` | 启动独立临时服务和 Edge，打开星图及开发者工具 |
| `npm run devtools:chrome` | 使用本机 Chrome 打开相同调试环境 |
| `node tools/devtools.cjs chromium` | 使用 Playwright 下载的 Chromium 调试 |
| `npm run check` | 全量脚本语法检查、Service Worker `APP_SHELL` 完整性校验与备份键一致性检查 |
| `npm test` | 运行现有纯模块测试 |
| `npm run test:integration` | 运行现有学习、备份、升级和星图浏览器回归 |
| `npm run test:e2e` | 运行新增的 Chrome、Edge 和手机视口检查，生成 HTML 报告 |
| `npm run test:ui` | 启动可视化测试界面，访问 http://127.0.0.1:9324/ 选择、运行和查看测试 |
| `npm run test:debug` | 打开 Playwright Inspector，逐步执行 Chrome 测试 |
| `npm run test:report` | 查看上一次新增浏览器检查的 HTML 报告 |
| `npm run test:all` | 依次运行模块、现有浏览器回归和新增浏览器检查 |

在 PowerShell 中如果 `npm.ps1` 被执行策略拦截，请使用 `npm.cmd` 和 `npx.cmd`，无需修改全局执行策略。新增浏览器检查会自动启动独立的本地 8766 端口服务，不复用日常预览的 8765 端口；结束后自动停止。可视化测试与命令行测试共用测试端口，请分开运行。Windows 上本地 Python 服务在多浏览器并发加载模块时曾出现连接拒绝，因此浏览器检查默认逐项运行。新增检查需要本机 Chrome 和 Edge；只检查 Chrome 可执行 `npm run test:e2e -- --project=desktop-chrome`。现有回归的 npm 入口优先使用已下载的 Chromium，其次查找 Windows Edge/Chrome；仍可用 `PLAYWRIGHT_CHROME_PATH` 指定路径。

`npm run devtools` 默认打开 `star-map.html`，使用随机本地端口和临时浏览器上下文，关闭调试浏览器或按 Ctrl+C 后停止服务。调试中产生的数据是临时数据，不会读取日常浏览器的学习记录，关闭后不保留。调试环境本身不包含演示关系，可手工建链或导入副本。浏览器没有显示开发者工具时按 F12 或 Ctrl+Shift+I。

检查星图时，使用以下面板：

- Elements：检查布局、字体、颜色和响应式样式；Ctrl+Shift+M 切换设备尺寸。
- Console：检查脚本报错与警告。
- Network：检查资源加载和请求耗时；观察离线行为时同时查看 Application 中的 Service Worker 与 Cache Storage。
- Performance：录制拖动、缩放和后续三维视图的交互，查看帧耗时；可从开发者工具菜单打开 Rendering 面板显示帧统计。
- Application：检查本调试环境的 IndexedDB、Service Worker 和缓存；开发时需要跳过旧缓存，可启用 Service Worker 的 Bypass for network，离线验收时恢复正常配置。

新增测试配置为 `playwright.config.cjs`，测试文件为 `tests/browser/smoke.spec.cjs`。每项测试使用独立上下文，实际加载本地词库，检查页面初始化、横向溢出及星图关系筛选；通过的检查也会在报告中附上整页截图，方便查看桌面和手机布局。失败时保留截图、视频和 trace。报告在 `playwright-report/`，附件在 `test-results/`；可执行 `npx playwright show-trace <trace.zip的实际路径>` 回看失败过程。现有 `node:test` 浏览器回归继续保留原有行为，其失败不会自动产生 Playwright Test 报告。

手机项目是 Chrome 的设备模拟，不能代替 Android/iPhone 真机或 Safari 验收；当前检查覆盖二维、真实三维及技术预览；真实手机体验、硬件 GPU 与大规模图性能仍需实测。

## Three.js 本地接入

已从提供的源码压缩包接入 Three.js 0.187.0，浏览器资源位于 `vendor/three/`，Service Worker 会缓存核心和相机控制模块，以及真实三维视图。学习页顶部栏的“星图”入口直接进入 `star-map.html`，星图页内可切换二维星网和三维星图；`three-preview.html` 仅保留为开发验证页，不作为产品导航入口。执行 `npm.cmd run devtools:three` 可直接打开三维验证页与开发者工具；验证页使用演示关系，不写入学习或星图数据。

使用方式、资源来源与复现安装见 [docs/THREE_SETUP.md](docs/THREE_SETUP.md)。技术预览继续使用固定样例。真实三维视图现已接入 `star-map.html`，支持展开、多选和一层聚拢；功能原型、主观验收边界见 [docs/STAR_MAP_PHASE5.md](docs/STAR_MAP_PHASE5.md)。关于 Figma 是否必要和替代工具，见 [docs/DESIGN_TOOLS.md](docs/DESIGN_TOOLS.md)。

## 数据来源、隐私与免责声明

- **本地数据隐私**：本应用为纯前端静态 PWA，所有学习记录、自建词库与单词星图数据均仅存储在用户当前设备的浏览器本地（`localStorage` 与 `IndexedDB`），不会上传到任何服务器。
- **第三方开源组件**：`vendor/three/` 包含 Three.js 浏览器运行时，遵循 MIT 许可证（详见 [vendor/three/LICENSE](vendor/three/LICENSE)）。
- **词源数据**：`data/etymology-cet6.json` 来源于 [OpenEtymology](https://github.com/openetymology/OpenEtymology)，遵循 **CC BY-SA 4.0** 协议使用与分发。
- **词库与例句数据**：`data/` 目录下其余词库、补充词典及例句数据（部分通过 `tools/import_dict.py` 整理自公开词书仓库）仅用于个人英语学习与技术研究，版权归原内容权利人所有，请勿用于商业用途或二次商业分发；如涉及版权问题，请联系仓库维护者移除相关数据文件。
