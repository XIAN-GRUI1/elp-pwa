# ELP PWA 独立版

这是从桌面版复制出的独立 PWA 版本，目录为 `E:\CET6\ELP-PWA`。它与 `E:\CET6\ELP` 和 `E:\CET6\PortableVer` 分开维护，本目录中的修改不会影响原有成果。

## 手机使用

PWA 需要通过 `https://` 或 `localhost` 打开，不能直接双击 `index.html`。

1. 将整个 `ELP-PWA` 文件夹部署到一个支持 HTTPS 的静态网站空间，或放到自己的 HTTPS 服务器。
2. 用 Android Chrome、Edge 或 iPhone Safari 打开网址。
3. 浏览器选择“添加到主屏幕”或“安装应用”。部分浏览器会在页面顶部显示“安装到主屏幕”。
4. 首次打开并等待词库加载完成后，页面资源和词库会缓存到本机，之后可离线背词。

## 电脑本地预览

双击 `start.bat`，会用系统 Python 启动本地 HTTP 服务。它只绑定 `127.0.0.1`，适合在电脑上预览 PWA；手机不能访问电脑的 `127.0.0.1`。

如果 8765 端口被占用，脚本会自动选择后续空闲端口。

## 数据迁移

学习记录仍保存在浏览器本地。桌面版、PWA、不同浏览器之间不会自动共享记录。请在页面侧栏使用“导出学习数据”生成 JSON，再在 PWA 中使用“导入学习数据”恢复。

## 目录内容

- `index.html`、`app.js`、`styles.css`：学习应用
- `data/`：完整词库数据，必须保留
- `manifest.webmanifest`：PWA 安装清单
- `service-worker.js`：离线缓存脚本
- `pwa.js`：注册离线缓存和安装提示
- `icon.svg`：应用图标

## 当前版本

- Service Worker 缓存版本为 `v8`，更新部署后会自动替换旧缓存；词库数据采用运行时缓存，首次打开先加载 CET6，其他词库和补充数据后台加载。
- 快速测验答错的词会记录到页面中的“错题本”，支持点击回看、JSON 备份和清空。
- CET6 词源：`data/etymology-cet6.json` 独立保存 OpenEtymology 的 2219 个 CET6 学习型词源条目，词源和词根词缀分字段存储；数据按 CC BY-SA 4.0 使用并保留来源信息。
