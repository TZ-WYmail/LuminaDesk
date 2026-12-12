# Tauri 迁移记录（MVP 1.1）

> 历史记录。当前 Tauri 1.5.0 的构建、安装包与验收流程见[发布手册](RELEASE_MANUAL.md)。
> 状态：**可运行迁移版**（2026-12-05）  
> 主产物：`src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb`  
> 包大小：**5.09 MiB**（安装后约 **12.9 MB**）  
> 运行库：系统 WebKitGTK 4.1

---

## 1. 结论

Tauri 2.13 核已经跑通，正式版的核心闭环已从 Electron 主进程迁到 Rust：

- 桌面右侧透明玻璃双组件架构：右上角置顶计时器（420×200，可展开 420×272）+ 右侧置底数据卡（420×500）
- 仅点击桌面数据卡才弹出完整 App 主界面（1240×800 透明玻璃一体化窗口）；支持「收起桌面」回到小组件
- 关闭窗口或点击退出按钮保存状态后彻底退出进程（`exit(0)`），不再隐藏驻留后台
- 计时器、数据卡与主界面状态由 Rust `AppState` 统一驱动并实时同步，退出/完成自动写入 SQLite
- 全局键鼠计数（`rdev`，仅 keycode）
- KPM / CPM、有效输入估算与基于真实曲线的本地复盘
- 本地 SQLite（`rusqlite`）
- 30 秒会话快照与重启恢复
- 托盘、单实例、全局快捷键（`Alt+Shift+G`）
- 与 Electron 版共用 `~/.config/LuminaDesk/luminadesk.sqlite`

安装后应用菜单显示 **「澄镜专注」**。

---

## 2. 产物

```text
src-tauri/target/release/
├── luminadesk                         # 13 MB，已 strip
└── bundle/
    ├── deb/LuminaDesk_1.1.0_amd64.deb # 5.09 MiB，推荐
    └── appimage/LuminaDesk_1.1.0_amd64.AppImage # 87 MiB
```

推荐 `.deb`：依赖系统 WebKitGTK，安装体积小；AppImage 为兼容性打包，体积较大。

安装：

```bash
sudo dpkg -i LuminaDesk_1.1.0_amd64.deb
luminadesk
```

---

## 3. 已验证

| 项目 | 结果 |
| --- | --- |
| `cargo tauri info` | ✅ webkit2gtk 2.52.6 / rsvg2 2.61.3 |
| 启动与正式 UI | ✅ 无 QA / 无演示数据 / 标题栏 1.1 |
| 真实键鼠 | ✅ 注入 6 键 → KPM 6 |
| SQLite | ✅ 会话写入与重启读取；与 Electron 共用 |
| 胶囊 | ✅ 1120×520 物理（520×240 逻辑） |
| 胶囊恢复 | ✅ 结束会话恢复原始窗口尺寸/位置 |
| 窗口状态 | ✅ 移动/缩放后关闭，重启恢复 |
| 崩溃恢复 | ✅ 启动提示 15 分钟快照，可合并/丢弃 |
| 单实例 | ✅ 第二次启动只保留一个进程 |
| 关闭 | ✅ 窗口关闭退出 |
| 鼠标注入 | X11 合成点击未触发（Electron 同样），物理鼠标待实机回归 |

---

## 4. 代码结构

```text
src-tauri/
├── src/main.rs        # 窗口、命令、托盘、快捷键、恢复
├── src/telemetry.rs   # rdev 全局计数与 60s 窗口
├── src/store.rs       # rusqlite 会话表
├── capabilities/      # Tauri 权限
├── icons/
├── LuminaDesk.desktop # 自定义 deb 菜单项
└── tauri.conf.json
```

前端：

- `app/src/lib/tauriBridge.ts` 把 Tauri `invoke/listen` 适配成现有 `window.luminaDesktop` API。
- `app/src/App.tsx` 通过 `@tauri-apps/api` 的 `isTauri()` 识别运行时，复用全部 React 视图。

---

## 5. 与 Electron 版的差异

| 能力 | Electron 1.1 | Tauri 1.1 |
| --- | --- | --- |
| 下载包 | 112 MB AppImage | **5.09 MB deb** |
| 安装后 | 约 112 MB | **约 12.9 MB** |
| 窗口位置记忆 | ✅ | ✅ |
| 托盘 | ✅ | ✅（libayatana） |
| 全局快捷键 | ✅ | ✅（已注册） |
| 点击穿透 | ✅ | 命令已接，待鼠标实机回归 |
| 截图/延时/坐姿 | ⛔ | ⛔ |

Tauri 版仍作为**迁移候选**；Electron 1.1 保留为回退版本。

---

## 6. 构建

```bash
cd luminadesk/app
pnpm install
pnpm build

cd ../src-tauri
cargo tauri build --bundles deb
# 或
cargo tauri build --bundles deb,appimage
```

开发运行：

```bash
cd luminadesk/src-tauri
cargo run
```

应用会在启动时设置 `GDK_BACKEND=x11`，以便 `rdev` 全局钩子与 X11 点击穿透保持一致。

---

## 7. 待补

1. `set_ignore_cursor_events` 与真实鼠标的实机回归。
2. 托盘菜单交互回归（当前 libayatana 可用但有 deprecation warning）。
3. AppImage 依赖打包压缩（当前 87MB）。
