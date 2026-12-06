# 澄镜专注 · LuminaDesk

> **MVP 1.1 · Tauri 原生迁移版**  
> 真实键鼠遥测 · 本地 SQLite · 崩溃恢复 · 1.4× 字号 · Linux deb **5.09MB**

![正式版首屏（空库）](design/screenshots/dashboard-prod.webp)

---

## 现在有两个可运行版本

| 版本 | 形态 | 说明 |
| --- | --- | --- |
| **Tauri 1.1（推荐）** | `.deb` 5.09MB / 安装后 12.9MB | Rust + 系统 WebKitGTK；满足 < 15MB 目标 |
| **Electron 1.1（回退）** | AppImage 112MB | 功能最完整；窗口状态记忆已验证 |

Tauri 版已安装到本机，应用菜单显示 **「澄镜专注」**。迁移细节见 [`docs/TAURI_MIGRATION.md`](docs/TAURI_MIGRATION.md)。

---

## 主界面：桌面右侧透明玻璃双组件

启动 `luminadesk` 后，不会直接弹出大框，而是在桌面工作区**右侧**以透明玻璃质感呈现两个协调组件：

- **置顶计时器（右上角）**：始终置顶，支持直接调节时长/场景、开始/暂停/结束/放弃专注、`Alt+Shift+G` 鼠标穿透与自由拖拽
- **置底数据卡片（右侧计时器下方）**：置底显示在桌面上，展示今日专注时长、本周累计、有效输入、平均 KPM/CPM、今日轨迹、近 22 周热力图及专注实时数据曲线
- **按需弹出完整界面**：只有点击数据卡片时，才弹出透明玻璃样式的完整 App 主界面；点击标题栏「收起桌面」可回到桌面小组件
- **彻底退出**：点击计时器 `×`、主界面关闭 `×` 或托盘「退出澄镜专注」会保存状态并彻底退出程序，不再驻留后台

| 右上角玻璃主界面 | 置顶计时条 |
| --- | --- |
| ![主界面](design/screenshots/dashboard-prod.webp) | ![计时条](design/screenshots/focus-collapsed.webp) |

| 展开实时数据 | 真实复盘 |
| --- | --- |
| ![数据面板](design/screenshots/focus.webp) | ![复盘](design/screenshots/recap-prod.webp) |

---

## 真实能力

| 能力 | Tauri | Electron | 说明 |
| --- | --- | --- | --- |
| 桌面右侧透明玻璃双组件 | ✅ | 回退单窗 | 右上角置顶计时器（420×200 / 展开 272）+ 右侧置底数据卡（420×500） |
| 按需弹出完整界面 | ✅ | ✅ | 点击置底数据卡才弹出完整 App（1240×800 透明玻璃）；可一键「收起桌面」 |
| 全局键鼠计数 | ✅ `rdev` | ✅ `uiohook` | 只读 keycode，不读字符 |
| KPM / CPM | ✅ | ✅ | 最近 60 秒滑动窗口；结束时按有效时长计算真实均值 |
| 有效输入估算 | ✅ | ✅ | 2.5 键/字，扣除删除 |
| 本地 SQLite | ✅ `rusqlite` | ✅ `sql.js` | 同一环境内共用数据库 |
| 32 周热力图 / 日详情 | ✅ | ✅ | 真实会话 |
| 本地规则复盘 | ✅ | ✅ | 不联网；基于真实输入曲线切片分析 |
| 崩溃恢复（30 秒快照） | ✅ | ✅ | 重启合并/丢弃 |
| 真实掉频提醒 | ✅ | ✅ | 前 5 分钟基线 / 近 3 分钟窗口 |
| 托盘 / 单实例 / 彻底退出 | ✅ | ✅ | 关闭即保存快照/位置并 `exit(0)`，不再后台驻留 |
| 窗口位置记忆 | ✅ | ✅ | 重启恢复计时器、数据卡与主窗口位置（可在设置或托盘重置） |
| 点击穿透 | ✅ 全穿透 / 紧凑窗口默认可交互 | ✅ 自动命中 | `Alt+Shift+G` |
| 延时摄影 / 坐姿 | ⛔ | ⛔ | V1.5 |
| 云端 AI / 同步 | ⛔ | ⛔ | V2.0 |

---

## 启动

### Tauri 版（推荐）

```bash
luminadesk
```

或在应用菜单搜索 **「澄镜专注」**。启动后主界面出现在工作区右上角；开始专注会自动收起为置顶计时条。

安装包：

```text
src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb   5.09MB
```

```bash
sudo dpkg -i LuminaDesk_1.1.0_amd64.deb
```

### Electron 回退版

```bash
cd luminadesk/desktop
./launch-prod.sh
```

AppImage：`desktop/release/LuminaDesk-1.1.0-x86_64.AppImage`（112MB）。

---

## 界面

| 首次启动 | 计时条（收起） |
| --- | --- |
| ![首屏](design/screenshots/dashboard-prod.webp) | ![收起](design/screenshots/focus-collapsed.webp) |

| 展开实时数据面板 | 真实复盘 |
| --- | --- |
| ![数据面板](design/screenshots/focus.webp) | ![复盘](design/screenshots/recap-prod.webp) |

> 主界面不再使用「壁纸 + 悬浮卡片」两层结构，改为一张全幅单层表面。  
> 计时条与数据面板同样共用一张玻璃卡片；chevron 展开/收起。面板显示已专注、有效输入、KPM/CPM、进度与输入节奏。  
> 截图使用真实采集数据；实际背景为你当时的桌面。

---

## 数据与隐私

- 正式版数据库位于 `~/.config/LuminaDesk/luminadesk.sqlite`。开发版和验收版使用独立目录与 SQLite 文件，详见发布手册。
- 键盘：仅 keycode + 时间；不读取字符、输入法候选、剪贴板、窗口标题。
- 网络：本版不发起任何网络请求。
- 字符数为估算：中文默认 2.5 键/字，英文会低估。
- Linux：Tauri 启动设置 `GDK_BACKEND=x11`；全局钩子对原生 Wayland 应用可能不完整。

---

## 构建

### Tauri

```bash
pnpm --dir app install --frozen-lockfile
cargo tauri build --bundles deb
```

产物：

```text
src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb
src-tauri/target/release/luminadesk
```

### Electron

```bash
pnpm --dir app install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm --dir desktop dist:linux
```

---

## 已知边界

- Tauri 紧凑窗口默认保持可交互；由于 Tauri 的 ignore-cursor-events 不转发鼠标移动，自动命中测试改为 `Alt+Shift+G` 全穿透。
- 鼠标点击的自动化回归通过辅助功能完成；X11 合成鼠标注入在 Electron/Tauri 均未触发，物理鼠标需实机确认（测试环境限制）。
- Tauri 托盘使用已弃用的 libayatana，功能可用但有 warning。
- Tauri AppImage 为 87MB；Linux 推荐 `.deb`，依赖系统 WebKitGTK。
- 延时摄影、坐姿、云端 AI、同步/小程序仍未实现。

---

## 文档

- [Tauri 迁移记录](docs/TAURI_MIGRATION.md)
- [发布管理与环境隔离手册](docs/RELEASE_MANUAL.md)
- [开发环境状态](docs/ENVIRONMENT.md)
- [MVP 发布说明](docs/MVP_RELEASE.md)
- [产品需求 PRD](docs/PRD.md)
- [技术架构](docs/ARCHITECTURE.md)
- [指标与算法](docs/METRICS.md)
- [隐私与数据安全](docs/PRIVACY.md)
- [路线图](docs/ROADMAP.md)
- [设计系统](docs/DESIGN_SYSTEM.md)
- [工程 QA 清单](docs/QA.md)

---

> 内部发布候选，暂未指定开源许可证。评审版截图中的「林深」为演示用户。
