# 澄镜专注 · LuminaDesk

> **桌面评审版 0.1** · 独立桌面窗口（Electron 评审壳）· 无需浏览器  
> 三态伪小组件 + AI 复盘 + 内置 8 项 QA 审核清单

![四视角速览：总览、复盘、QA 审核、设置](design/screenshots/overview.webp)

---

## 这轮交付了什么

- **不再通过网页打开**：应用以独立窗口启动，有自定义标题栏、置顶、最小化、最大化、关闭。
- **真正的悬浮胶囊**：点「开始学习」后，窗口收成 430×172 的透明置顶胶囊；透明区域鼠标穿透，可拖动、可贴边，结束自动恢复主窗口。
- **完整三态闭环**：总览 → 悬浮胶囊 → AI 复盘 → 休息。
- **内置 QA 审核面板**：点标题栏「QA 审核」或按 `F2`，按 Q1–Q8 逐项标记通过/需调整，复制审核单即可反馈。
- **可微调的外观**：透明度、模糊、圆角、冰川白/午夜蓝/暖金微光，实时生效。
- **桌面交互**：胶囊拖拽、边缘吸附、`Alt + Shift + G` 鼠标穿透。
- **可运行的产品文档**：PRD、Tauri 目标架构、指标算法、隐私红线、路线图、QA 指引。

当前窗口已启动。如果关闭了，用下面的方式重新打开。

---

## 马上开始审核

### 方式 A：应用菜单

在系统应用菜单搜索 **「澄镜专注」**，点击图标即可。  
（已在 `~/.local/share/applications/luminadesk.desktop` 注册。）

### 方式 B：命令行

```bash
cd luminadesk/desktop
./launch.sh
```

或：

```bash
cd luminadesk/desktop
pnpm exec electron --no-sandbox .
```

> Linux 开发环境需要 `--no-sandbox`（Electron 的 setuid sandbox 未配置）。  
> macOS / Windows 可直接 `pnpm start`。

### 审核流程

1. 点击标题栏右侧 **「QA 审核」**，或按 **`F2`**。
2. 按 Q1 → Q8 顺序体验，每项点 **「通过」** 或 **「需调整」**。
3. 在底部「微调意见」写具体希望怎么改，建议带编号，例如：
   - `Q2：总览次级文字偏小，希望 +1~2px`
   - `Q4：胶囊贴边后离边缘 8px，希望更贴近`
   - `Q8：动效再慢一点`
4. 点 **「复制审核单」**，把内容直接粘回对话。

完整审核说明见 [`docs/QA_REVIEW.md`](docs/QA_REVIEW.md)。

---

## 八项检查

| 编号 | 检查项 | 你会看到什么 |
| --- | --- | --- |
| **Q1** | 桌面窗口与标题栏 | 拖动标题栏、置顶、最小化、最大化、关闭；内容不越界 |
| **Q2** | 总览信息层级 | 问候、3 项统计、专注日历、开始专注区；1120×860 下是否清晰 |
| **Q3** | 热力图与日详情 | 32 周色块、点击日期下钻、键位/时段双视图 |
| **Q4** | 专注计时与胶囊 | 开始/暂停/继续/结束、悬停按钮、拖拽与边缘吸附 |
| **Q5** | 提醒语气与打扰感 | 坐姿提醒、掉频气泡、15 分钟免扰；是否打断心流 |
| **Q6** | AI 复盘卡 | 分析态、输入曲线、延时占位、体态与下一轮建议 |
| **Q7** | 设置与外观 | 透明度/模糊/圆角/主色实时生效；内容不裁切 |
| **Q8** | 整体视觉与动效 | 字号、对比度、留白、动画节奏是否符合「安静、克制」 |

---

## 界面

| 总览 | 专注胶囊（示意） |
| --- | --- |
| ![总览](design/screenshots/dashboard.webp) | ![专注](design/screenshots/focus.webp) |

| AI 复盘 | QA 审核 |
| --- | --- |
| ![复盘](design/screenshots/recap.webp) | ![QA](design/screenshots/qa.webp) |

| 设置 | 键位热力 |
| --- | --- |
| ![设置](design/screenshots/settings.webp) | ![键盘](design/screenshots/keyboard.webp) |

| 日详情 | 休息 |
| --- | --- |
| ![日详情](design/screenshots/day-detail.webp) | ![休息](design/screenshots/rest.webp) |

> 专注胶囊截图为悬浮态示意：实际窗口为透明置顶窗口，背景是你当时的桌面；截图使用了模糊的编辑器/文档底图便于展示。
>
> 掉频提醒的悬浮态见 [focus-drift.webp](design/screenshots/focus-drift.webp)。

---

## 现在能体验什么

| 模块 | 状态 | 说明 |
| --- | --- | --- |
| 桌面窗口 | ✅ | 自定义标题栏、置顶、最小化/最大化/关闭、可拖动 |
| 三态窗口 | ✅ | 总览 → 悬浮胶囊 → AI 复盘；另有休息态 |
| 悬浮胶囊窗口 | ✅ | 430×172 透明置顶；可拖动/贴边；透明区域鼠标穿透；结束自动还原 |
| 鼠标穿透 | ✅ | `Alt+Shift+G` 真实 `setIgnoreMouseEvents`；全局快捷键可关闭 |
| 专注计时 | ✅ | 25/50/90/正计时、暂停、提前结束、自动复盘 |
| 场景模式 | ✅ | 写作编程 / 阅读网课 / 纸笔伴学，掉频策略随场景变化 |
| 实时遥测 | ✅（模拟） | KPM/CPM 随机游走、sparkline、坐姿状态点 |
| 双热力图 | ✅ | 32 周每日时长、日详情下钻、键位/时段双视图 |
| AI 复盘 | ✅（模板） | 分析态、输入曲线、延时摄影占位、体态与下一轮建议 |
| 设置 | ✅ | 玻璃参数、三套主色、专注收起开关、持久化 |
| 桌面交互 | ✅ | 胶囊拖拽、边缘吸附、透明置顶、全局快捷键 |
| 休息 | ✅ | 呼吸球、倒计时、远眺/起身/补水提示 |
| QA 审核 | ✅ | 8 项清单、通过/需调整、备注、一键复制审核单 |
| 托盘 / 单实例 | ✅ | 托盘显示/隐藏/退出；重复启动会聚焦已有窗口 |
| 系统采集 | ⛔ | 不申请辅助功能/截屏/摄像头；正式版再接 |

---

## 技术说明

- **评审壳**：Electron 33（仅用于把 React 原型装进正常桌面窗口）；含托盘、单实例锁、窗口尺寸/位置记忆。
- **专注模式**：主窗口通过透明 ARGB 窗口缩为 430×172，置顶并定位到当前屏幕右下角；结束/放弃时恢复原尺寸与位置。
- **正式桌面端**：按 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 使用 Tauri 2.0 + Rust，内存/包体更小，支持原生毛玻璃、全局钩子、截屏、摄像头。
- **前端**：React 18、TypeScript、Vite 5；无 UI 框架、无图表库、无状态库。
- **样式**：原生 CSS 变量 + `backdrop-filter`；图标为内联 SVG。
- **数据**：确定性伪随机生成 365 天演示数据；新增会话与 QA 记录写入 `localStorage`。
- **可访问性**：语义化按钮、`role="switch"`、焦点环、`prefers-reduced-motion`。

> 评审壳不是最终发行包；正式版会替换为 Tauri 原生窗口与真实采集层，设计语言和交互不变。

---

## 目录结构

```text
luminadesk/
├── app/                     # React + TypeScript UI
│   ├── src/
│   │   ├── components/      # 总览、胶囊、复盘、设置、QA、热力图…
│   │   ├── lib/data.ts      # 模拟数据、指标计算、复盘生成
│   │   ├── App.tsx          # 四态状态机 + 持久化
│   │   └── styles.css       # 玻璃拟态 + 桌面壳 + QA 面板
│   └── dist/                # 构建产物（Electron 加载）
├── desktop/                 # Electron 评审壳
│   ├── main.cjs             # BrowserWindow + 托盘 + 窗口 IPC
│   ├── preload.cjs          # contextBridge
│   ├── launch.sh            # Linux 启动脚本
│   ├── LuminaDesk.desktop   # 应用菜单入口
│   └── assets/              # 应用图标 + 托盘图标
├── docs/
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── METRICS.md
│   ├── PRIVACY.md
│   ├── ROADMAP.md
│   ├── DESIGN_SYSTEM.md
│   ├── QA.md
│   └── QA_REVIEW.md         # 本轮桌面评审指引
├── design/screenshots/      # 评审截图
└── README.md
```

---

## 已知边界（本轮故意不做）

- 真实全局键鼠统计、真实截屏、真实摄像头坐姿。
- 透明胶囊没有原生桌面模糊（Electron 的 `backdrop-filter` 采不到窗外桌面）；正式版用 Tauri Vibrancy/Acrylic。
- 多显示器吸附、贴边细条形态、开机自启尚未实现；托盘已提供显示/隐藏/退出。
- 延时视频合成、云同步、小程序、账号与付费。
- 历史数据为演示生成；新增会话与 QA 记录存于 `localStorage`。

这些边界不是「漏做」，而是评审版的刻意范围：先把信息层级、提醒语气、复盘结构与桌面窗口感验证清楚，再决定采集实现。

---

## 下一步

1. 你按 Q1–Q8 审核，复制审核单反馈。
2. 我按编号做微调，再发一版桌面窗口。
3. 确认后进入 Tauri MVP：壳 + 计时 + 输入聚合 + SQLite + 日热力图；透明胶囊与真实鼠标穿透已在本版验证。

详细排期见 [`docs/ROADMAP.md`](docs/ROADMAP.md)。

---

## 文档索引

- [产品需求 PRD](docs/PRD.md)
- [技术架构](docs/ARCHITECTURE.md)
- [指标与算法](docs/METRICS.md)
- [隐私与数据安全](docs/PRIVACY.md)
- [迭代路线](docs/ROADMAP.md)
- [设计系统](docs/DESIGN_SYSTEM.md)
- [工程 QA 清单](docs/QA.md)
- [本轮桌面评审指引](docs/QA_REVIEW.md)

---

> 内部评审稿，暂未指定开源许可证。截图中的「林深」为演示用虚构用户。
