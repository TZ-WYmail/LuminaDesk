# 澄镜专注 · LuminaDesk

> **MVP 1.1 正式候选** · 独立桌面应用 · 真实键鼠遥测 · 本地 SQLite  
> Electron 33 · Linux AppImage · 无浏览器页面 · 无网络请求

![正式版首屏（空库）](design/screenshots/dashboard-prod.webp)

---

## 这一版已经是真的

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 独立桌面窗口 | ✅ | 自定义标题栏、置顶、最小化/最大化/关闭、窗口位置记忆 |
| 透明悬浮胶囊 | ✅ | 开始专注后收为 430×172 透明置顶窗口；可拖拽/贴边；透明区域鼠标穿透 |
| 全局键鼠计数 | ✅ | `uiohook-napi` 全局钩子，仅 keycode 与时间；不读取字符 |
| 实时 KPM / CPM | ✅ | 最近 60 秒滑动窗口，1 秒刷新 |
| 有效输入估算 | ✅ | 过滤修饰/导航/连发；按 2.5 键/字估算，减去删除；UI 标注“约” |
| 本地 SQLite | ✅ | sql.js；会话/热力图数据写入本机数据库 |
| 学习热力图 | ✅ | 32 周真实会话；点击日期查看每段专注 |
| 单段复盘 | ✅ | 真实输入曲线、KPM/修正率；**本地规则**生成标签与建议 |
| 崩溃恢复 | ✅ | 每 30 秒写入本机会话快照；重启提示合并/丢弃 |
| 真实掉频 | ✅ | 前 5 分钟基准 vs 近 3 分钟均值，低于 25% 且鼠标低活跃时轻提醒 |
| 托盘 / 单实例 | ✅ | 显示/隐藏/退出；重复启动聚焦已有窗口 |
| AppImage | ✅ | `desktop/release/LuminaDesk-1.1.0-x86_64.AppImage`（约 112MB） |
| 延时摄影 / 坐姿 | ⛔ | V1.5 |
| 云端 AI / 同步 / 小程序 | ⛔ | V2.0 |

完整发布说明见 [`docs/MVP_RELEASE.md`](docs/MVP_RELEASE.md)。

---

## 启动

### 应用菜单

系统应用菜单搜索 **「澄镜专注」**。  
入口执行 [`desktop/launch-prod.sh`](desktop/launch-prod.sh)，优先启动 AppImage。

### 命令行

```bash
cd luminadesk/desktop
./launch-prod.sh
```

或直接运行：

```bash
./release/LuminaDesk-1.1.0-x86_64.AppImage \
  --appimage-extract-and-run --no-sandbox
```

> Linux 环境需要 `--no-sandbox`；本机未安装 FUSE，所以使用 `--appimage-extract-and-run`。  
> macOS / Windows 需要另行打包；`uiohook` 在 macOS 需要辅助功能授权。

### 开发模式（生产 UI）

```bash
cd luminadesk/app && pnpm build
cd ../desktop
LUMINA_MODE=production pnpm exec electron --no-sandbox .
```

---

## 界面

| 首次启动 | 悬浮胶囊 |
| --- | --- |
| ![首屏](design/screenshots/dashboard-prod.webp) | ![胶囊](design/screenshots/focus.webp) |

| 真实单段复盘 | 崩溃恢复 |
| --- | --- |
| ![复盘](design/screenshots/recap-prod.webp) | ![恢复](design/screenshots/recovery.webp) |

> 胶囊截图为悬浮态合成示意：实际窗口是透明置顶窗口，背景为你当时的桌面。  
> 恢复截图使用 20 分钟测试快照，正式版数据来自本机 30 秒快照。

---

## 真实 / 仍未实现

### 真实

- 全局键鼠**次数**与 60 秒 KPM/CPM。
- 会话开始/暂停/结束、实际时长、SQLite 写入。
- 有效输入与修正率的估算。
- 32 周热力图、日详情、真实时段轨迹。
- 单段复盘的输入曲线与本地规则文案。
- 每 30 秒会话快照与重启恢复。
- 真实掉频判定（KPM 基准 + 3 分钟窗口）。
- 透明胶囊、托盘、单实例、窗口状态。

### 仍未实现

- 延时摄影、截屏黑名单、FFmpeg 合成。
- 摄像头坐姿、端侧模型。
- BYOK / 云端 AI（当前为“本地规则 · 不联网”）。
- 更精细的「免打扰 / 离座」判定（当前为 KPM + 鼠标活跃度）。
- WebDAV/云同步、移动只读端、开机自启。
- Tauri 原生壳与 < 15MB 安装包（当前 Electron 约 112MB；Rust/Tauri CLI 已安装，WebKitGTK 开发头文件仍需 root 安装，见 [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md)）。

---

## 数据与隐私

- 数据库：`~/.config/LuminaDesk/luminadesk.sqlite`
- 设置/窗口状态：同目录
- 键盘：仅 keycode + 时间；不读取字符、输入法候选、剪贴板、窗口标题。
- 网络：本版不发起任何网络请求。
- 字符数为估算：中文默认 2.5 键/字，英文会低估。
- Linux Wayland：Electron 经 XWayland 运行，全局钩子对原生 Wayland 应用可能不完整；X11/XWayland 已验证。

---

## 构建

```bash
cd app
pnpm install
pnpm build

cd ../desktop
pnpm install
pnpm dist:linux
```

输出：

```text
desktop/release/LuminaDesk-1.1.0-x86_64.AppImage
desktop/release/linux-unpacked/
```

`release/` 与 `dist/` 已在 `.gitignore` 中，不进入源码仓库。

---

## 审核记录

评审阶段的 Q1–Q8 已全部通过。评审构建仍保留：

```bash
cd desktop
./launch.sh
# 主窗口按 F2 / 标题栏「QA 审核」
```

评审说明：[`docs/QA_REVIEW.md`](docs/QA_REVIEW.md)。

---

## 文档

- [MVP 发布说明](docs/MVP_RELEASE.md)
- [产品需求 PRD](docs/PRD.md)
- [技术架构（Tauri 目标）](docs/ARCHITECTURE.md)
- [指标与算法](docs/METRICS.md)
- [隐私与数据安全](docs/PRIVACY.md)
- [路线图](docs/ROADMAP.md)
- [设计系统](docs/DESIGN_SYSTEM.md)
- [工程 QA 清单](docs/QA.md)
- [开发环境与 Tauri 状态](docs/ENVIRONMENT.md)

---

> 内部发布候选，暂未指定开源许可证。截图中的「林深」为评审版演示用户。
