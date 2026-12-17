# 澄镜专注 · LuminaDesk

> **LuminaDesk 1.6.11 · Tauri 桌面版**
>
> 专注计时 · 坐姿守护 · 伴学休息 · 心流游伴 · 待办日程 · 自动更新

![桌面右侧透明玻璃双组件（默认启动形态）](design/screenshots/desktop-widgets.webp)

---

## 主界面：桌面右侧透明玻璃双组件

启动 `luminadesk` 后，不会直接弹出大框，而是在桌面工作区**右侧**以透明玻璃质感呈现两个协调组件：

- **置顶计时器（右上角）**：始终置顶，支持直接调节时长/场景、开始/暂停/结束/放弃专注、`Alt+Shift+G` 鼠标穿透与自由拖拽
- **置底数据卡片（右侧计时器下方）**：置底显示在桌面上，展示今日专注时长、本周累计、有效输入、平均 KPM/CPM、今日轨迹、近 22 周热力图及专注实时数据曲线
- **按需弹出完整界面**：只有点击数据卡片时，才弹出透明玻璃样式的完整 App 主界面；点击标题栏「收起桌面」可回到桌面小组件
- **彻底退出**：点击计时器 `×`、主界面关闭 `×` 或托盘「退出澄镜专注」会保存状态并彻底退出程序，不再驻留后台

| 专注实时双组件（置顶计时 + 实时数据） | 浅色壁纸自适应磨砂 |
| --- | --- |
| ![专注实时双组件](design/screenshots/focus.webp) | ![浅色壁纸自适应](design/screenshots/adaptive-light.webp) |

| 按需弹出完整主界面（`1240×800`） | 本地规则复盘 |
| --- | --- |
| ![完整主界面](design/screenshots/dashboard-prod.webp) | ![本地规则复盘](design/screenshots/recap-prod.webp) |

| 置顶计时器四态（展开调节 / 掉频提醒 / 专注 / 休息） | 外观自适应与隐私设置 |
| --- | --- |
| ![置顶计时器四态](design/screenshots/focus-collapsed.webp) | ![外观自适应与隐私设置](design/screenshots/settings.webp) |

> 截图基于正式版界面与完整会话结构渲染；透明玻璃底色与主色调实时采样当前桌面壁纸（深色琉璃 / 浅色磨砂），实际运行背景为你当时的桌面。

---

## 真实能力

| 能力 | 说明 |
| --- | --- |
| 桌面双组件 | 右侧计时器和数据卡片，支持按需打开完整界面 |
| 全局键鼠计数 | 使用 `rdev` 统计输入，通过 60 秒滑动窗口计算 KPM / CPM |
| 复盘和热力图 | 专注会话保存在 SQLite，支持日详情、学习节奏和本地规则复盘 |
| 待办日程 | 支持记录任务、安排时段和标记完成 |
| 延时摄影 | 支持生成、回放和管理本地专注视频 |
| Dropbox 同步 | 可同步专注记录和待办，视频文件留在本机 |
| 崩溃恢复和布局记忆 | 重启后可恢复未完成记录和桌面窗口位置 |
| 坐姿守护 | 纯本地 V4L2 + `ort` 端侧 MoveNet 推理与 15 秒防抖提醒，暂停/休息即释放摄像头 |
| 休息伴学引导 | 眼保健操、肩颈微瑜伽、4-4-6 呼吸与微活动随机剧本，支持跨窗同步与轻提示音 |
| 计时视觉与心流游伴 | 精确读秒 / 柔和模糊 / 微光液面三态；KPM 驱动三世界（星穹航线 / 桌隅苔藓 / 深海微潜）6 阶进化与试打沙盒 |
| 自动检查与升级 | 启动静默核对 GitHub Releases 与 `SHA256SUMS`，支持应用内 `pkexec` 就地升级与自动重启 |

---

## 安装与启动

Linux x86-64 提供 `.deb` 和 AppImage。此分支版本为 `v1.6.11`；当前已发布的安装包可在 [GitHub Releases](https://github.com/TZ-WYmail/LuminaDesk/releases/latest) 下载。

**Debian / Ubuntu**

```bash
sudo dpkg -i LuminaDesk_1.6.11_amd64.deb
luminadesk
```

也可直接免本机编译拉取最新云端 Release 并完成 SHA256 校验升级：

```bash
bash scripts/sync-ci-build.sh
```

或在应用菜单搜索 **「澄镜专注」**。

**AppImage**

```bash
chmod +x LuminaDesk_1.6.11_amd64.AppImage
./LuminaDesk_1.6.11_amd64.AppImage
```

缺少 FUSE 时，可在启动命令后加上 `--appimage-extract-and-run`。

---

## 数据与隐私

- 正式版数据库位于 `~/.config/LuminaDesk/luminadesk.sqlite`。开发版和验收版使用独立目录与 SQLite 文件，详见发布手册。
- 键盘：仅 keycode + 时间；不读取字符、输入法候选、剪贴板、窗口标题。
- 启用 Dropbox API 同步时，应用会连接 Dropbox 并同步专注记录和待办。
- 字符数为估算：中文默认 2.5 键/字，英文会低估。
- Linux：Tauri 启动设置 `GDK_BACKEND=x11`；全局钩子对原生 Wayland 应用可能不完整。

---

## 构建

```bash
pnpm --dir app install --frozen-lockfile
cargo tauri build --bundles deb,appimage
```

产物：

```text
src-tauri/target/release/bundle/deb/LuminaDesk_1.6.11_amd64.deb
src-tauri/target/release/bundle/appimage/LuminaDesk_1.6.11_amd64.AppImage
```

本机一键测试构建并重装 `.deb`：`bash scripts/install-local-deb.sh`（可带 `--bump patch`）；从 `main` 触发云端正式 Release：`bash scripts/release.sh --bump patch --wait`。验收版 AppImage 的构建和校验步骤见[发布手册](docs/RELEASE_MANUAL.md)。

---

## 已知边界

- Tauri 紧凑窗口默认保持可交互；由于 Tauri 的 ignore-cursor-events 不转发鼠标移动，自动命中测试改为 `Alt+Shift+G` 全穿透。
- 鼠标点击的自动化回归通过辅助功能完成；X11 合成鼠标注入在历史 Tauri 验收中未触发，物理鼠标需实机确认（测试环境限制）。
- Tauri 托盘使用已弃用的 libayatana，功能可用但有 warning。
- Linux `.deb` 使用系统 WebKitGTK；AppImage 自带 WebKitGTK。
- 云端 AI 和小程序仍待实现。

---

## 文档

- [Tauri 迁移记录](docs/TAURI_MIGRATION.md)
- [发布管理与环境隔离手册](docs/RELEASE_MANUAL.md)
- [开发环境状态](docs/ENVIRONMENT.md)
- [历史 1.1.0 MVP 发布记录](docs/MVP_RELEASE.md)
- [产品需求 PRD](docs/PRD.md)
- [技术架构](docs/ARCHITECTURE.md)
- [指标与算法](docs/METRICS.md)
- [隐私与数据安全](docs/PRIVACY.md)
- [路线图](docs/ROADMAP.md)
- [设计系统](docs/DESIGN_SYSTEM.md)
- [当前 Staging 验收清单](docs/RELEASE_MANUAL.md#staging-验收)

---

> 本项目遵循 [Apache License 2.0](LICENSE)。评审版截图中的「林深」为演示用户。
