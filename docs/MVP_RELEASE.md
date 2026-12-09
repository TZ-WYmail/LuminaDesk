# LuminaDesk MVP 1.1 · 发布说明

> 历史记录。当前 Tauri 1.5.0 的构建、安装包与验收流程见[发布手册](RELEASE_MANUAL.md)。
> 版本：`1.1.0-mvp`  
> 形态：Tauri 1.1 迁移版（推荐）+ Electron 1.1 回退版  
> 产物：`src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb`（5.09MB）  
> 回退产物：`desktop/release/LuminaDesk-1.1.0-x86_64.AppImage`（约 112MB）  
> 日期：2026-12-05

---

## 1. 这版真正可用的能力

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 独立桌面窗口 | ✅ | 1500×900 右上角玻璃主界面；可拖动、位置记忆 |
| 透明悬浮胶囊 | ✅ | 收起 520×240；同一张玻璃卡片内展开 520×560 实时数据；可拖拽/贴边 |
| 全局键鼠计数 | ✅（Linux X11） | `uiohook-napi` 全局钩子，只计数，不取字符 |
| KPM / CPM | ✅ | 最近 60 秒滑动窗口，1 秒刷新 |
| 有效输入估算 | ✅ | 过滤修饰键/导航键/连发；`typingKeys ÷ 2.5` 估算字符，删减得到净值；UI 标注“约” |
| 本地 SQLite | ✅ | sql.js（SQLite WASM）写入 `~/.config/LuminaDesk/luminadesk.sqlite` |
| 学习热力图 | ✅ | 32 周真实会话数据；日详情按会话切片 |
| 单段复盘 | ✅（本地规则） | 真实输入曲线/KPM/修正率；本地规则生成标签与建议，不联网 |
| 崩溃恢复 | ✅ | 每 30 秒写入 `session-recovery.json`；重启提示合并保存或丢弃 |
| 真实掉频 | ✅ | 前 5 分钟基准 vs 近 3 分钟均值；低于 25% 且鼠标低活跃时提示 |
| 托盘 / 单实例 | ✅ | 显示/隐藏/退出；重复启动聚焦已有窗口 |
| AI / BYOK | ⛔ | 本版不联网，只输出本地简报 |
| 延时摄影 | ⛔ | V1.5 |
| 坐姿检测 | ⛔ | V1.5 |
| 云同步 / 小程序 | ⛔ | V2.0 |

---

## 2. 启动

### 应用菜单

搜索 **「澄镜专注」**，使用已注册的桌面入口。  
入口执行 `desktop/launch-prod.sh`，优先启动 AppImage。

### 命令行

```bash
cd luminadesk/desktop
./launch-prod.sh
```

或直接运行 AppImage：

```bash
./release/LuminaDesk-1.1.0-x86_64.AppImage \
  --appimage-extract-and-run --no-sandbox
```

> 本机未安装 FUSE 时使用 `--appimage-extract-and-run`；这也是桌面入口的方式。  
> Linux 开发环境使用 `--no-sandbox`；正式签名包会配置 Electron sandbox。

### 开发模式（生产 UI）

```bash
cd luminadesk/desktop
LUMINA_MODE=production pnpm exec electron --no-sandbox .
```

需要先构建 UI：

```bash
cd luminadesk/app
pnpm install
pnpm build
```

---

## 3. 数据与隐私

- 数据库：`~/.config/LuminaDesk/luminadesk.sqlite`（SQLite，本机）。
- 设置/窗口状态：同目录；不上传。
- 键盘：只用 `uiohook-napi` 取 keycode 与时间；**不读取字符、输入法候选、剪贴板、窗口标题**。
- 网络：正式版本版不发起任何网络请求；复盘由本地规则生成。
- 字符数是估算：中文默认 2.5 键/字，英文会低估；UI 使用“字”但语义为“约”。
- Linux Wayland：Electron 通过 XWayland 运行；全局钩子对原生 Wayland 应用可能不完整。当前已验证 X11/XWayland 下的计数。

---

## 4. 与 PRD 的差异

| PRD | MVP 1.1 | 原因 |
| --- | --- | --- |
| Tauri 2.0 + Rust | Tauri 1.1 + Electron 回退 | Tauri 核已落地：5.09MB deb、12.9MB 安装后；窗口状态与恢复已接 |
| 安装包 < 15MB | deb 5.09MB / 安装后 12.9MB | 满足目标；Electron AppImage 112MB 仅作回退 |
| 原生毛玻璃 | CSS 透明 + backdrop-filter | 透明胶囊无法采样桌面做原生模糊；Tauri Vibrancy/Acrylic 解决 |
| AI 单段复盘 | 本地规则简报 | 未接 BYOK/内置额度；UI 已区分“本地规则 · 不联网” |
| 延时摄影/坐姿 | 未实现 | V1.5，需要屏幕录制/摄像头权限 |
| 365 天全年热力图 | 32 周视口 | 原型沿用 32 周；全年可横向滚动在后续版本 |
| AI 复盘 | 本地规则 | BYOK/云端 AI 仍待接入 |

---

## 5. 构建

### Tauri（推荐）

```bash
cd luminadesk/app
pnpm install
pnpm build

cd ../src-tauri
cargo tauri build --bundles deb
```

### Electron（回退）

```bash
cd luminadesk/app
pnpm build

cd ../desktop
pnpm install
pnpm dist:linux
```

产物：

```text
desktop/release/
├── LuminaDesk-1.1.0-x86_64.AppImage
└── linux-unpacked/
```

`desktop/release` 与 `dist` 已在 `.gitignore` 中，不进入源码仓库。

---

## 6. 验收结果

- 正式模式：无 QA 按钮、无演示数据、无“查看示例”入口。
- 真实输入：`xdotool` 注入 10 个按键 + 1 次点击 → KPM 10、CPM 1。
- 会话保存：结束一轮 → SQLite 写入 → 重启后今日统计仍为 `1m / 3字 / 7键/分`。
- 悬浮胶囊：520×240、右下角、置顶、拖拽、贴边；展开数据面板 520×560；结束恢复主窗口。
- AppImage：启动、真实遥测、SQLite 持久化、托盘均验证通过。
- 恢复流程：注入 20 分钟快照 → 启动提示 → 合并保存 → 复盘与热力图同步。
- 无控制台错误。

---

## 7. 下一步

1. **AI BYOK**：脱敏 JSON + 本地规则兜底。
2. **权限引导与跨平台打包**：macOS 辅助功能、Windows 钩子兼容。
3. **V1.5**：延时摄影 + 黑名单、端侧坐姿。
4. **Tauri 收尾**：窗口位置记忆、点击穿透/真实鼠标回归、托盘交互；详见 `docs/TAURI_MIGRATION.md`。
