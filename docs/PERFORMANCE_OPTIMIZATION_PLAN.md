# ELP-PWA 分阶段性能优化方案

_适用范围：ELP-PWA；目标是解决初始化时“页面像卡住”和词库复选框勾选有延迟的问题。本文区分已测事实、代码推断和需要浏览器实测的结论。_

---

## 🎯 目标和判断

当前项目还没有到必须更换 PWA 交付方式的程度。主要问题是应用把较大的数据解析、合并、索引和界面刷新集中在主线程上，用户在这段时间里无法获得及时反馈。

| 目标 | 期望结果 | 验收方式 |
| --- | --- | --- |
| 首屏可操作 | 页面先显示可用外壳、词库状态和加载进度，初始化计算不再造成整页假死 | 冷启动录制 Chrome Performance trace，检查首个可交互时间 |
| 复选框即时反馈 | 勾选后立即更新选中状态，词库队列和搜索结果异步跟进 | 记录 input 到下一次画面呈现的延迟；目标 p75 < 200 ms |
| 搜索输入流畅 | 输入框保持即时响应，搜索结果在短暂停顿后更新，不因全库扫描阻塞键盘输入 | 录制逐字输入、中文输入法组合输入和宽泛查询的 input-to-paint 延迟 |
| 数据准备可恢复 | 失败、刷新、离线和缓存升级不会让用户停在不明确的状态 | 模拟网络失败、刷新和旧缓存升级 |
| 规模可扩展 | 增加词库和补充字段时，不重复复制整份词条对象 | 记录内存、索引体积和重建时间 |

<200 ms 是交互响应的产品目标，不是当前项目已经达到的结果。INP 将输入延迟、事件处理和呈现延迟一起考虑；Chrome DevTools Performance trace 适合定位实际主线程任务和调用栈。[^inp][^devtools]

## 🔎 当前证据

### 已测事实

- 当前 data 目录共 14 个数据文件，合计约 50.7 MB。
- 正常核心词库和补充数据的相关文件约 32.8 MB。
- 四个核心词库合并后约 23,870 个词条。
- 按当前代码使用的 core 和 dict 数据路径，在 Node.js 本地复现时：
  - 四个核心 JSON 的解析和合并约 72–119 ms；
  - 四个 dict 补充文件的解析和合并约 383–429 ms；
  - 四个核心词库的搜索字段和索引构建约 432 ms；
  - 补充合并后的完整搜索字段和索引构建约 2.02 秒；
  - 之前对已缓存索引的切换重组测得约 9–12 ms。
- 按当前搜索评分、命中来源提取和命中排序路径，在 23,870 条索引上做 5 次预热本地计时：

  | 查询 | 命中数 | 单次完整搜索中位数 |
  | --- | ---: | ---: |
  | `a` | 23,220 | 126.8 ms |
  | `ap` | 3,758 | 88.4 ms |
  | `apple` | 62 | 72.9 ms |
  | `速` | 794 | 74.2 ms |
  | `速 快` | 218 | 116.1 ms |

  这是 Node.js 本地算法基准，不是浏览器端到端结果。当前搜索框有两个 `input` 监听器，两个监听器都调用 `renderResults()`，所以一次按键会重复执行同步搜索和排序。单次中位数不能简单等同于真实双次开销，但足以说明重复调用会叠加已可感知的工作。

这些数字是本地 Node.js 阶段基准，不等同于浏览器端的 input-to-paint 延迟，也不代表浏览器完整的精确启动时间。当前流程先加载 CET6 core，随后后台准备其他 core；补充字典到达后又重建完整搜索索引。因此最重的约 2 秒索引阶段会在补充数据处理时出现，可能造成后续卡顿。浏览器还要承担 DOM 更新、布局、绘制、设备性能差异和 Service Worker 行为。搜索框是另一条独立路径：每个字符都会同步重扫索引，重复监听会让同一查询再跑一次。

### 代码路径

1. loadData() 在 app.js 中先等待 CET6，再进入 initialiseLoadedData()；这使首个词库加载和初始化准备位于关键路径。
2. loadLibrary() 对响应执行 JSON 解析和 mergeLibraryEntries()，数据对象会在主线程构造。
3. initialiseLoadedData() 调用 rebuildSelectedWordIndex()、refreshQueue()、updateStats()、renderResults() 等多个同步步骤。
4. loadSupplementData() 在字典、词源和音标补充完成后多次调用 rebuildLoadedWordIndex() 并刷新多个面板。
5. 词库复选框的 change 处理器同步执行 rebuildSelectedWordIndex()、refreshQueue()、updateStats()、renderResults() 和错题渲染。
6. searchFields() 会遍历释义、短语、例句和真题字段，为搜索构造多个规范化文本。
7. 当前已加入按词库缓存搜索索引，避免反复重新生成字段；这解决了主要的重复计算，但没有消除初始化时的首次构建。
8. 搜索框的输入事件重复绑定：一个监听器更新查询并渲染，另一个再重置页码并重复渲染。
9. matchedSearchEntries() 对每个索引项评分、提取命中来源，再对所有命中项排序；结果区最后只显示 10 条，但搜索阶段处理了整组命中。

```mermaid
flowchart LR
    accTitle: 当前启动和切换路径
    accDescr: 该流程展示词库数据从网络或缓存进入主线程后，如何经过解析、合并、索引和多面板渲染，并指出用户感知卡顿的同步路径。

    shell[🖥️ 应用壳] --> load[📦 loadData]
    load --> core[📦 核心 JSON]
    core --> merge[⚙️ 解析与合并]
    merge --> index[⚙️ 搜索字段和映射]
    index --> queue[⚙️ 队列与统计]
    queue --> render[🖥️ 多面板渲染]
    checkbox[⚡ 词库复选框] --> index
    render --> user[👤 用户看到反馈]
```

### 仍需实测的部分

- 首次冷启动中，网络下载、响应 JSON 解析、合并、索引、布局和绘制各占多少时间。
- 复选框点击的实际 input delay、事件处理时间和 presentation delay。
- 搜索输入每个 key 的 input delay、handler 执行和结果绘制时间，以及中文组合输入行为。
- 不同查询选择性对索引扫描、命中来源提取和全量排序时间的影响。
- 设备上的内存峰值，以及结构化复制词条对象的额外成本。
- Service Worker 命中率、缓存升级时长和缓存空间使用量。

这些内容不能只用 Node.js 脚本推断。先加测量，再决定哪些阶段值得移到 Worker。Performance.mark()/Performance.measure() 可用于页面和 Worker 的阶段计时；长任务检测可用 PerformanceObserver 作为补充，但其跨浏览器可用性有限。[^marks][^longtask]

## 🧭 总体架构

优化后的数据流应当把用户界面状态和数据准备工作分开：

```mermaid
sequenceDiagram
    accTitle: 优化后的数据准备
    accDescr: 页面先显示应用壳并立即响应用户输入，后台数据管线逐步完成解析和索引；页面只接收当前查询所需的紧凑结果。

    participant UI as 🖥️ 主线程 UI
    participant SW as 🌐 Service Worker
    participant W as ⚙️ Data Worker
    participant DB as 💾 IndexedDB

    UI->>SW: 请求应用壳和数据
    SW-->>UI: 返回缓存或网络响应
    UI->>UI: 显示可操作外壳和加载状态
    UI->>W: 发送词库数据或索引任务
    W->>W: 解析、规范化、构建索引
    W->>DB: 保存版本化派生索引
    W-->>UI: 返回进度和紧凑结果
    UI->>UI: 更新队列、搜索和统计
```

Worker 适合执行不需要直接访问 DOM 的数据处理；页面与 Worker 之间通过消息通信，普通对象会发生结构化复制，因此不应在每次搜索或切换时把完整词条集合来回传递。[^workers][^postmessage]

## 🪜 分阶段实施

### 阶段 0：建立浏览器反馈回路

**目的：** 先确认用户感知的卡顿由哪一段造成，避免只优化 Node.js 中已经缓存过的部分。

实施内容：

1. 在 loadData()、loadLibrary()、mergeLibraryEntries()、rebuildSelectedWordIndex()、refreshQueue()、renderResults() 前后加入 performance.mark()。
2. 为每次词库复选框切换生成唯一操作 ID，记录 input、索引、队列、统计、搜索渲染和下一次画面呈现的时间。
3. 记录 navigator.storage.estimate() 的估算结果，观察数据和派生索引的空间压力。该 API 返回估算值，不应被当成精确磁盘用量。[^storage]
4. 在 Chrome DevTools 中录制冷启动、热启动和连续勾选/取消同一个词库。

交付物：

- 一份阶段日志；
- 一张启动阶段耗时表；
- 一张复选框 input-to-paint 延迟表；
- 一张搜索输入 input-to-paint 延迟表，覆盖宽泛与具体查询；
- 至少一个能稳定复现用户“卡住感”的 trace。

进入下一阶段的条件：能够说明卡顿主要来自解析/合并、索引、渲染，还是数据请求等待。

### 阶段 1：先交付可操作首屏

**目的：** 初始化期间页面可见、可解释、可响应。

实施内容：

1. 立即渲染应用壳、词库复选框、模式按钮和“正在准备词库”状态。
2. 将初始化拆成 shell-ready、core-loading、core-ready、supplement-loading、ready、error。
3. 核心词库只准备当前默认学习所需的最小字段。
4. 字典、例句、音标和词源补充继续后台加载；补充完成后只更新需要变化的卡片和搜索数据。
5. 初始化任务每个阶段让出事件循环，避免一个长同步任务覆盖整个页面。
6. 数据未就绪时给出明确的禁用或排队状态。

验收：

- 冷启动时首屏先出现可点击的外壳；
- 词库状态持续显示；
- 核心词库就绪后可以开始学习，不必等待所有补充字段；
- 后台补充完成不会重置当前词、当前输入或练习模式。

风险：过早开放功能会让某些卡片缺少释义或例句，需要在 UI 中明确区分“词库可学习”和“补充资料加载中”。

### 阶段 2：把派生索引从原始词条中拆出来

**目的：** 减少每次切换和每次更新时的对象遍历、规范化和复制。

建议的数据层：

| 数据 | 内容 | 生命周期 | 推荐存储 |
| --- | --- | --- | --- |
| 词条主数据 | 单词、释义、短语、例句等展示内容 | 按词库版本更新 | Cache Storage 或 IndexedDB |
| 轻量搜索记录 | source、词条键、规范化词、可命中字段和展示引用 | 由主数据派生 | IndexedDB |
| 当前选择集合 | 选中的库 ID 和词条键 | 用户设置 | localStorage 或 IndexedDB |
| 学习状态 | progress、events、错题和自建词条 | 用户数据 | 当前备份机制，必要时迁移 IndexedDB |

搜索记录不应复制完整短语和例句对象。搜索结果只返回词条键、命中来源和必要的展示字段，再由主线程通过键取得当前词条。

实施内容：

1. 给每个数据文件定义内容版本或构建版本。
2. 对 searchFields() 的输出生成版本化派生索引。
3. 只在主数据版本变化时重建对应索引。
4. 词库勾选只改变选中库 ID 和轻量键集合，复用已经准备好的词库索引。
5. 将 state.selectedWords 从完整对象数组逐步改为当前键集合加按键读取。

IndexedDB 适合异步保存可按键读取的结构化派生数据；Cache API 更适合 Request/Response 对。两者用途不同，不能把 Cache Storage 当作任意对象数据库。[^indexeddb][^cache]

验收：

- 热切换不触发 searchFields()；
- 派生索引版本不匹配时只重建对应词库；
- 旧索引损坏或空间不足时可以删除并重建；
- 搜索结果和学习卡片仍能从同一词条键解析到正确来源。

### 阶段 3：将解析和索引构建移到 Data Worker

**目的：** 消除首次构建对主线程交互的阻塞。

Worker 的边界应保持狭窄：

- Worker 负责 JSON 解析后的规范化、合并、搜索字段构建、轻量索引和查询；
- 主线程负责 DOM、当前学习状态、输入框、队列展示和动画；
- Worker 不直接改变页面，也不持有学习流程的最终状态；
- 页面只向 Worker 发送“准备哪个库、查询什么、返回哪些键”的消息。

消息设计示例：

| 消息 | 请求 | 响应 |
| --- | --- | --- |
| prepare-library | libraryId、数据版本、原始数据或缓存键 | progress、ready、error |
| select-libraries | 选中库 ID 列表 | 词条键集合和计数 |
| search | 查询文本、匹配模式、库 ID | 当前页结果和命中来源 |
| dispose-library | libraryId、版本 | 释放 Worker 内存 |

实施顺序：

1. 先把 searchFields() 和轻量索引构建做成纯函数。
2. 用同一组输入在主线程和 Worker 中比较结果。
3. Worker 先只处理一个词库，确认消息、错误和取消机制。
4. 再处理多词库并行准备。
5. 为过时任务加入 requestId；用户快速切换词库时，旧结果不能覆盖新选择。
6. 仅传输 Worker 真正需要的数据；不要每次把完整对象图来回 postMessage()。

Worker 脚本需要作为同源部署资源，并纳入离线应用壳或明确的缓存策略；模块 Worker 还需要处理其 imports 的部署和缓存。[^worker_constructor]

验收：

- 首次索引期间复选框、模式按钮和页面滚动仍响应；
- 取消或快速切换不会出现旧词库覆盖新词库；
- Worker 失败时回退到主线程分块处理或显示可重试状态；
- Worker 往返的数据量可记录。

### 阶段 4：分块任务和增量渲染

**目的：** 即使 Worker 不可用、设备较弱或数据需要更新，页面也不再出现长时间无反馈。

实施内容：

1. 主线程回退路径使用固定批次处理，例如每批 200–500 个词条。
2. 每批结束后用 setTimeout(0)、scheduler.postTask()（可用时）或下一帧让出控制权。
3. 搜索结果只渲染当前页，不在每次选择变化时重建所有结果 DOM。
4. 统计只计算当前所需数字；低优先级导出预览、错题列表和补充面板延后更新。
5. 对同一帧内的连续复选框变化合并为一次更新。

验收：

- 连续快速勾选多个词库时，只处理最终选择；
- 用户点击后立即看到复选框状态；
- 长任务数量和最长持续时间下降；
- 页面滚动、输入和按钮操作不被后台任务吞掉。

### 阶段 5：让主搜索框按需计算和呈现

**目的：** 不让每个字符都同步完成全库扫描、命中来源分析、全量排序和两次结果渲染。

实施内容：

1. 合并 `search-input` 的两个 `input` 监听器，保证一次 DOM 输入事件只触发一次查询调度。
2. 拆开匹配评分和命中来源提取。先为全库计算轻量分数，仅对最终候选或当前页结果生成显示来源。
3. 保持现有的词典序稳定 tie-break 和空格 AND/OR、全字匹配语义。
4. 使用有界 top-K 选择，避免为了显示 10 条结果而排序数万条命中项；若 UI 需要总命中数，扫描仍需完成，但排序范围应保持受限。
5. 使用短防抖或 requestAnimationFrame 合并同一输入周期的查询；中文 IME composition 期间不发中间查询，compositionend 后再刷新。
6. 对宽泛、低选择性查询（如 `a`）采用明确策略：显示命中总数、提示细化查询；若仍要求精确全量排序，再将扫描和 top-K 放入 Data Worker。
7. 搜索结果只重绘结果列表和分页控件，不更新无关的学习卡、统计或备份面板。
8. 为旧查询加入 requestId；Worker 或分块查询完成时，忽略已经过期的响应。

验收：

- 一个输入事件只对应一次查询；
- 单词、多关键词 AND/OR、全字匹配和中文 IME 均保持现有语义；
- 高命中查询不再排序全量命中对象；
- 搜索输入不丢字符、不出现旧结果覆盖新查询；
- 浏览器实测搜索 input-to-paint 达到 p75 < 200 ms，结果在可预期的短延迟内更新。

### 阶段 6：持久化、版本和缓存治理

**目的：** 让重复访问避免重复解析，同时控制存储增长和升级风险。

实施内容：

1. 为源数据、派生索引和 Worker 协议定义独立版本。
2. IndexedDB 记录 libraryId、sourceVersion、derivedIndexVersion、createdAt、byteEstimate 和 schemaVersion。
3. 先读取版本匹配的派生索引，再后台校验源数据是否变化。
4. 版本不匹配时删除或重建，不能静默混用。
5. 在写入前后记录存储估算和失败原因。
6. 继续使用 Service Worker 缓存网络资源，但不要把所有派生对象重复存入多个缓存层。

浏览器配额、持久化权限和淘汰策略会随浏览器和设备变化；navigator.storage.persist() 只能作为增强选项，不能作为容量保证。[^storage]

验收：

- 热启动直接复用版本匹配索引；
- Service Worker 更新不会误删仍可用的词库数据；
- 存储不足时能回退到重新构建；
- 删除站点数据后应用仍能完整恢复。

## 📏 建议的性能预算

| 阶段 | 目标 |
| --- | --- |
| 应用壳出现 | < 300 ms（本地热缓存设备） |
| 首次可操作 | < 1 s；弱设备单独记录 |
| 复选框状态视觉反馈 | p75 < 100 ms |
| 输入到最终画面反馈 | p75 < 200 ms |
| 单次主线程长任务 | 尽量 < 50 ms |
| 词库切换后的队列更新 | < 300 ms；允许后台搜索继续 |
| Worker 首次建索引 | 页面保持可交互，记录绝对耗时而非阻塞用户 |

50 ms 长任务阈值适合作为诊断信号，但 PerformanceLongTaskTiming 的浏览器支持有限，不能替代 Chrome trace 和实际用户设备测量。[^longtask][^devtools]

## ⚖️ 方案选择

| 方案 | 体验收益 | 实现成本 | 当前建议 |
| --- | --- | --- | --- |
| 只做主线程缓存 | 热切换明显改善 | 低 | 已完成，继续保留 |
| 分阶段初始化 | 首屏和核心学习更快可用 | 中 | 立即做 |
| 预生成轻量索引 | 减少运行时规范化 | 中 | 与阶段 2 一起做 |
| Data Worker | 首次索引不阻塞交互 | 中高 | 阶段 0 测量后做 |
| 搜索输入去重和有界排序 | 减少重复扫描及排序 | 低中 | 先做 |
| 搜索 Data Worker / 倒排索引 | 让宽泛搜索不占主线程 | 中高 | 阶段 0、5 测量后做 |
| IndexedDB 派生索引 | 热启动更快 | 中高 | 阶段 2/6 做 |
| 全部业务迁移到 Worker | 理论隔离最强 | 很高 | 不建议 |
| 更换原生应用或框架 | 可能改善工具链 | 高 | 目前没有证据支持 |

## 🚦 推荐执行顺序

```mermaid
flowchart TD
    accTitle: 分阶段优化路线
    accDescr: 路线从浏览器测量开始，依次改善首屏反馈、数据结构、Worker 隔离和持久化索引；每一步都有可独立验收的结果。

    measure[🔧 阶段 0：浏览器测量] --> shell[⚡ 阶段 1：可操作首屏]
    shell --> derived[📦 阶段 2：派生索引]
    derived --> decision{📊 是否仍有长任务？}
    decision -->|是| worker[⚙️ 阶段 3：Data Worker]
    decision -->|否| chunk[🔄 阶段 4：分块更新]
    worker --> chunk
    chunk --> search[🔎 阶段 5：按需搜索]
    search --> storage[💾 阶段 6：持久化和版本治理]
```

具体执行优先级：

1. 先完成阶段 0，拿到冷启动、复选框和主搜索框的浏览器 trace。
2. 立即做阶段 1，让用户在词库准备期间拥有可见反馈和核心学习能力。
3. 把搜索字段和词条展示数据拆开，避免为搜索复制完整对象。
4. 移除重复输入监听、无效的命中来源扫描和全量命中排序。
5. 如果浏览器 trace 显示搜索扫描仍是长任务，再把查询/top-K 移到窄边界 Data Worker。
6. 最后把稳定的派生索引写入 IndexedDB，加入版本和失效策略。

## ✅ 交付检查表

- [ ] 冷启动、热启动和复选框切换都有可重复的浏览器测量
- [ ] 主搜索框普通输入、宽泛查询和 IME 输入都有可重复的浏览器测量
- [ ] loadData()、JSON 解析、合并、索引和渲染有分段耗时
- [ ] 首屏在后台准备完成前可见且有状态
- [ ] 核心学习不等待所有补充字段
- [ ] 复选框视觉状态先更新，数据刷新可异步完成
- [ ] 搜索索引不会在每次切换时重复构建
- [ ] 每个搜索输入事件只触发一次查询，宽泛查询不排序全部匹配对象
- [ ] Worker 消息带版本和 requestId
- [ ] 旧任务不能覆盖新选择
- [ ] IndexedDB 派生数据有版本和大小记录
- [ ] 存储不足、Worker 失败、离线和缓存升级都有回退路径
- [ ] 在至少一台弱设备上重测 INP 和最长任务

## 📚 参考资料

[^workers]: MDN, “Using web workers,” https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers
[^postmessage]: MDN, “Worker: postMessage() method,” https://developer.mozilla.org/en-US/docs/Web/API/Worker/postMessage
[^indexeddb]: MDN, “IndexedDB API,” https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API
[^cache]: MDN, “Cache,” https://developer.mozilla.org/en-US/docs/Web/API/Cache
[^storage]: MDN, “Storage quotas and eviction criteria,” https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
[^worker_constructor]: MDN, “Worker() constructor,” https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker
[^marks]: MDN, “Performance: mark() method,” https://developer.mozilla.org/en-US/docs/Web/API/Performance/mark；MDN, “Performance: measure() method,” https://developer.mozilla.org/en-US/docs/Web/API/Performance/measure
[^longtask]: MDN, “PerformanceLongTaskTiming,” https://developer.mozilla.org/en-US/docs/Web/API/PerformanceLongTaskTiming
[^devtools]: Chrome for Developers, “Performance panel reference,” https://developer.chrome.com/docs/devtools/performance/reference/
[^inp]: web.dev, “Interaction to Next Paint (INP),” https://web.dev/articles/inp
