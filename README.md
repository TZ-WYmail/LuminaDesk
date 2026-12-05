# 澄镜专注 · LuminaDesk

> 桌面端轻量学习记录与专注助手  
> **交互原型 v0.1** · React + TypeScript + Vite · 无系统权限、无网络请求

![澄镜专注总览](design/screenshots/dashboard.webp)

---

## 这是什么

一个以「透明毛玻璃伪小组件」形态存在的无干扰伴学工具。它把枯燥的时长计时，升级成三件更具体的事：

- **看得见的投入**：有效输入净值、KPM/CPM、GitHub 风格热力图、键位/时段热力。
- **有温度的干预**：坐姿微提醒、掉频气泡、15 分钟免扰，而不是强制锁机。
- **可读完的复盘**：单段专注结束后，用 150 字以内的 AI 简报指出节奏转折与下一轮建议。

产品形态与边界、完整需求见 [`docs/PRD.md`](docs/PRD.md)。  
当前仓库是 **设计评审用的高保真交互原型**，不是可直接上架的桌面安装包；系统级采集方案见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

---

## 现在能体验什么

| 模块 | 原型状态 | 说明 |
| --- | --- | --- |
| 三态窗口 | ✅ | 总览 → 悬浮胶囊 → AI 复盘；另有休息态 |
| 专注计时 | ✅ | 25/50/90/正计时、暂停、提前结束、自动复盘 |
| 场景模式 | ✅ | 写作编程 / 阅读网课 / 纸笔伴学，掉频策略随场景变化 |
| 实时遥测 | ✅（模拟） | KPM/CPM 随机游走、sparkline、坐姿状态点 |
| 双热力图 | ✅ | 32 周每日时长、日详情下钻、键位/时段双视图 |
| AI 复盘 | ✅（模板） | 分析态、输入曲线、延时摄影占位、体态与下一轮建议 |
| 设置 | ✅ | 透明度/模糊/圆角/三套主色，实时预览并持久化 |
| 桌面交互 | ✅ | 胶囊拖拽、边缘吸附、`Alt+Shift+G` 鼠标穿透 |
| 休息 | ✅ | 呼吸球、倒计时、远眺/起身/补水提示 |
| 系统采集 | ⛔ | 不申请辅助功能/截屏/摄像头；正式版再接 |

---

## 快速开始

要求：Node.js ≥ 20，pnpm ≥ 10。

```bash
cd app
pnpm install
pnpm dev
# 打开 http://127.0.0.1:5174
```

生产构建：

```bash
pnpm build
pnpm preview
```

> 首次安装若遇到 `ERR_PNPM_IGNORED_BUILDS`（pnpm 12 的构建脚本策略），执行：
>
> ```bash
> pnpm approve-builds --all
> pnpm install
> ```

### 演示 / 截图参数

| 参数 | 作用 |
| --- | --- |
| `?still=1` | 关闭动画，方便截图与视觉回归 |
| `?view=focus` | 直接进入专注胶囊 |
| `?view=recap` | 直接打开示例 AI 复盘 |
| `?view=rest` | 直接进入休息页 |
| `?settings=1` | 直接打开设置抽屉 |

示例：`http://127.0.0.1:5174/?still=1&view=recap`

---

## 推荐体验动线

1. 在总览查看今日专注、有效输入、坐姿达标与热力图。
2. 点击日期方块，下钻查看当天每段专注的起止时间与输入净值。
3. 切换到「键盘」，在键位热力与黄金时段之间切换。
4. 选择 25 分钟 + 写作编程，点击「开始学习」。
5. 悬停胶囊，暂停/继续；拖动到屏幕边缘，体验吸附。
6. 按 `Alt + Shift + G` 开启鼠标穿透；再按一次关闭。
7. 等待 36 秒，体验「节奏慢下来了」气泡与 15 分钟免扰。
8. 点击结束，查看 AI 复盘；进入 5 分钟休息，再回到总览。
9. 打开设置，调整玻璃参数与主色，刷新页面验证持久化。

---

## 界面

![四态速览：总览、专注、复盘、设置](design/screenshots/overview.webp)

| 总览 | 专注胶囊 |
| --- | --- |
| ![总览](design/screenshots/dashboard.webp) | ![专注](design/screenshots/focus.webp) |

| AI 复盘 | 键位热力 |
| --- | --- |
| ![复盘](design/screenshots/recap.webp) | ![键盘](design/screenshots/keyboard.webp) |

| 设置 | 日详情 |
| --- | --- |
| ![设置](design/screenshots/settings.webp) | ![日详情](design/screenshots/day-detail.webp) |

| 休息 | 掉频提醒 |
| --- | --- |
| ![休息](design/screenshots/rest.webp) | ![掉频](design/screenshots/focus-drift.webp) |

---

## 目录结构

```text
luminadesk/
├── app/                     # 可运行交互原型
│   ├── src/
│   │   ├── components/      # 总览、胶囊、复盘、设置、热力图…
│   │   ├── lib/data.ts      # 模拟数据、指标计算、复盘生成
│   │   ├── App.tsx          # 四态状态机 + 持久化
│   │   ├── styles.css       # 玻璃拟态设计系统
│   │   └── types.ts
│   ├── package.json
│   └── vite.config.ts
├── docs/
│   ├── PRD.md               # 产品需求（V1.1）
│   ├── ARCHITECTURE.md      # Tauri 2.0 目标架构
│   ├── METRICS.md           # 遥测口径、掉频与坐姿算法
│   ├── PRIVACY.md           # 隐私红线、权限与威胁模型
│   ├── ROADMAP.md           # MVP / V1.5 / V2.0 计划
│   ├── DESIGN_SYSTEM.md     # 视觉 token、组件、动效规范
│   └── QA.md                # 测试矩阵与验收清单
├── design/screenshots/      # 评审截图
└── README.md
```

---

## 几个关键取舍

### 1. 不做「一刀切」的掉频提醒

读论文、看网课、构思代码时，低输入是正常的。原型把场景分成写作/阅读/纸笔三类，只在写作编程模式启用掉频判断，并用 3 分钟滑动均值、2 分钟持续、15 分钟免扰来降低误报。产品优先级是 **宁可漏报，不可误报**。

### 2. 隐私不是设置页，而是功能边界

正式版的红线：不记录明文字符、不保存摄像头帧、不保存原始截屏、不读取窗口标题/URL。原型完全不申请系统权限，KPM/CPM 是模拟数据，延时摄影是 CSS 占位；因此可以零风险演示。详见 [`docs/PRIVACY.md`](docs/PRIVACY.md)。

### 3. 先做 Web 原型，再接 Tauri

本机没有 Rust 工具链，且系统级采集（全局钩子/截屏/摄像头）不适合在设计未定时仓促接入。因此用 React 先把三态、信息层级、提醒语气、复盘结构验证清楚；正式版按 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 的 IPC 契约替换数据源即可。

---

## 技术说明

- **前端**：React 18、TypeScript、Vite 5；无 UI 框架、无图表库、无状态库，保持依赖最小。
- **样式**：原生 CSS 变量 + `backdrop-filter`；图标为内联 SVG。
- **数据**：确定性伪随机生成 365 天演示数据；新增会话写入 `localStorage`。
- **可访问性**：语义化按钮、`role="switch"`、焦点环、`prefers-reduced-motion`。
- **构建体积**：JS ≈ 66KB gzip，CSS ≈ 12.5KB gzip。

### 验证

```bash
cd app
pnpm build   # tsc --noEmit + vite build
```

核心路径已通过 Playwright 冒烟：总览 → 设置 → 热力图下钻 → 专注 → 暂停 → 穿透 → 复盘 → 休息 → 返回总览。测试清单见 [`docs/QA.md`](docs/QA.md)。

---

## 已知边界

- 历史热力图与今日统计为**演示数据**，不是真实采集。
- 胶囊 KPM/CPM 为模拟，刷新后不保留曲线。
- AI 文案为本地模板，不发起网络请求。
- 设置与新增会话存于 `localStorage`，清理浏览器数据即丢失。
- 无 Tauri 壳、托盘、开机自启、系统权限、视频合成、真实坐姿模型。
- 拖拽吸附只支持视口边缘，不支持多显示器。

这些边界不是「未完成」，而是 Phase 0 的刻意范围：先把交互与信任设计验证清楚，再决定采集实现。

---

## 下一步

1. **评审**：确认三态尺寸、掉频阈值、AI 自动弹出时机、延时摄影默认开关。
2. **Tauri MVP**：壳 + 计时 + 输入聚合 + SQLite + 日热力图。
3. **权限引导**：macOS 三项权限的分步卡片与降级路径。
4. **V1.5**：延时摄影、黑名单、坐姿校准、键位热力、鼠标穿透。
5. **用户测试**：10 人访谈 + 7 天日志研究，验证「有效专注」是否真的比时长更有意义。

详细排期见 [`docs/ROADMAP.md`](docs/ROADMAP.md)。

---

## 文档索引

- [产品需求 PRD](docs/PRD.md)
- [技术架构](docs/ARCHITECTURE.md)
- [指标与算法](docs/METRICS.md)
- [隐私与数据安全](docs/PRIVACY.md)
- [迭代路线](docs/ROADMAP.md)
- [设计系统](docs/DESIGN_SYSTEM.md)
- [QA 清单](docs/QA.md)

---

> 内部评审稿，暂未指定开源许可证。截图中的「林深」为演示用虚构用户。
