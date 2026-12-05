# LuminaDesk 桌面评审壳

这是把 `app/` 的 React 原型装进正常桌面窗口的 **Electron 评审壳**。  
它不是最终发行版；正式产品按 `docs/ARCHITECTURE.md` 使用 Tauri 2.0 + Rust 采集层。

## 启动

第一次需要先构建 UI：

```bash
cd ../app
pnpm install
pnpm build
```

然后启动桌面窗口：

```bash
cd ../desktop
pnpm install
pnpm exec electron --no-sandbox .
```

或使用脚本 / 应用菜单：

```bash
./launch.sh
```

Linux 下需要 `--no-sandbox`，因为本机没有把 Electron 的 `chrome-sandbox` 配置为 setuid。  
macOS / Windows 的开发环境可直接 `pnpm start`，不需要该参数。

## 窗口

- 1120×860，无浏览器地址栏；自定义 36px 标题栏。
- 标题栏：品牌 / “桌面评审版 · QA BUILD 0.1” / QA、置顶、最小化、最大化、关闭。
- 窗口可拖动、可置顶、可最大化；尺寸/位置会记住。
- 点「开始学习」后，窗口收成 430×172 的透明置顶胶囊；可拖动、贴边，透明区域鼠标穿透。
- 主窗口按 `F2` 或点标题栏「QA 审核」打开 8 项审核清单；专注胶囊态按 `F2` 不响应。
- 托盘菜单：显示 / 隐藏 / 退出；重复启动会聚焦已有窗口。

## 文件

```text
desktop/
├── main.cjs          # BrowserWindow + IPC
├── preload.cjs       # contextBridge：窗口控制、剪贴板
├── launch.sh         # Linux 启动脚本
├── LuminaDesk.desktop
├── assets/icon.png   # 应用图标
├── assets/tray.png   # 托盘图标
└── package.json
```

## 已知限制

- 仍是 UI 原型：无真实键鼠/截屏/摄像头采集。
- 窗口背景是应用内壁纸，不是真正的桌面透明悬浮；正式版用 Tauri 原生窗口实现。
- 延时摄影、AI 复盘为占位/模板。
- 开机自启、多显示器吸附、贴边细条形态尚未实现。
- 透明胶囊无法采样桌面做原生模糊（Electron 限制）。
- 托盘是否显示取决于 Linux 桌面是否安装 AppIndicator 扩展。
