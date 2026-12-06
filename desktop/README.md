# LuminaDesk 桌面端

`desktop/` 是 **Electron 1.1 回退版**的主进程。正式候选已迁移到 `src-tauri/`（Tauri 1.1，deb 5.08MB/安装后 12.9MB）；Electron 版保留窗口状态记忆等完整能力。

## 启动正式版

```bash
./launch-prod.sh
```

`launch-prod.sh` 优先执行：

```text
release/LuminaDesk-1.1.0-x86_64.AppImage
```

本机未安装 FUSE，使用 `--appimage-extract-and-run --no-sandbox`。  
系统应用菜单中的「澄镜专注」也指向该脚本。

开发态生产 UI：

```bash
pnpm --dir ../app build:dev
pnpm start:prod
```

## 构建 AppImage

```bash
pnpm --dir ../app install --frozen-lockfile
pnpm install --frozen-lockfile
pnpm dist:linux
pnpm dist:staging
```

## 评审模式

```bash
./launch.sh
```

- 标题栏显示「桌面评审版 · DEV」。
- `F2` / 「QA 审核」打开 Q1–Q8 清单。
- 使用演示数据，便于 UI 评审。

## 正式模式

- 标题栏「LUMINA DESK 1.1.0 · MVP」，无 QA / 示例入口。
- 真实全局键鼠计数（Linux X11/XWayland），60 秒 KPM/CPM。
- 会话写入 `~/.config/LuminaDesk/luminadesk.sqlite`。
- 本地规则复盘，不联网。
- 透明胶囊、托盘、单实例、窗口位置记忆。Staging 和本地开发各有独立的数据目录，详见[发布手册](../docs/RELEASE_MANUAL.md)。

## 文件

```text
desktop/
├── main.cjs          # 窗口、托盘、IPC、数据/遥测编排
├── preload.cjs       # contextBridge
├── telemetry.cjs     # uiohook 全局键鼠计数
├── store.cjs         # sql.js SQLite 会话库
├── launch.sh         # 评审模式
├── launch-prod.sh    # 正式模式 / AppImage
├── LuminaDesk.desktop
├── assets/
└── release/          # AppImage（gitignored）
```

## 已知限制

- Electron 运行包约 112MB；Tauri 目标 < 15MB。
- 透明胶囊无法采样桌面做原生模糊。
- 全局钩子对原生 Wayland 应用可能不完整。
- 延时摄影、坐姿、云端 AI 尚未接入。
- 托盘显示依赖 Linux AppIndicator 扩展。
