# LuminaDesk 技术架构

> 状态：目标架构（正式桌面端）  
> 当前仓库：`app/` 为 React 交互原型，`desktop/` 为 Electron 桌面评审壳；两者都不申请任何系统权限。本文描述把原型落地为 Tauri 2.0 正式桌面应用的工程方案。

---

## 1. 设计目标

| 目标 | 约束 |
| --- | --- |
| 常驻轻量 | 空闲内存 < 100MB，CPU < 1%，安装包尽量 < 15MB |
| 隐私优先 | 无键盘明文、无摄像头落盘、无原始截屏外发 |
| 采集可靠 | 计时不受休眠/卡顿影响；遥测分钟级落盘 |
| 优雅降级 | 任一权限缺失不影响计时、记录、热力图与手动复盘 |
| 跨平台 | Windows 10/11、macOS 13+；Linux 作为开发环境可选 |
| 可审计 | 关键模块开源；网络请求可枚举；零网络模式 |

非目标：跨设备实时协作、云端原始数据存储、企业集中管控。

---

## 2. 进程与模块拓扑

```text
┌─────────────────────────────────────────────────────────────┐
│ Tauri Shell (Rust)                                          │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │ window/      │  │ input/       │  │ capture/         │  │
│  │ vibrancy     │  │ global hook  │  │ xcap + WebP      │  │
│  │ click-through│  │ aggregation  │  │ blacklist gate   │  │
│  └──────┬───────┘  └──────┬───────┘  └────────┬─────────┘  │
│         │                 │                   │            │
│  ┌──────┴─────────────────┴───────────────────┴─────────┐  │
│  │              Session Orchestrator (state machine)     │  │
│  │  dashboard → focus → recap → rest → dashboard         │  │
│  └──────┬─────────────────┬───────────────────┬─────────┘  │
│         │                 │                   │            │
│  ┌──────┴───────┐  ┌──────┴───────┐  ┌────────┴─────────┐  │
│  │ storage/     │  │ posture/     │  │ ai/              │  │
│  │ SQLite + WAL │  │ ONNX 1–2 FPS │  │ BYOK/Ollama/rule │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
│                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │ tray/autostart│ │ permissions/ │  │ backup/export    │  │
│  └──────────────┘  └──────────────┘  └──────────────────┘  │
└──────────────────────────┬──────────────────────────────────┘
                           │ Tauri IPC (typed commands + events)
┌──────────────────────────┴──────────────────────────────────┐
│ WebView (React + TypeScript)                                │
│  Dashboard / FocusCapsule / Recap / Rest / Settings         │
│  local view state, charts, design system, i18n              │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 为什么是 Tauri 而不是 Electron

- 包体与内存更契合「常驻桌面小组件」；WebView 复用系统运行时。
- Rust 侧更适合全局钩子、截屏、摄像头、SQLite、系统权限。
- 需要自己处理的坑：WebView 差异（WKWebView / WebView2）、透明窗口合成、亚克力在 Windows 10 的降级、macOS 权限引导。

### 2.2 关键依赖（建议）

| 能力 | 建议 crate / 方案 | 备注 |
| --- | --- | --- |
| 窗口 | `tauri` 2.x + `window-vibrancy` | macOS Vibrancy / Windows Acrylic/Mica |
| 全局输入 | `rdev` 或平台原生钩子封装 | 只回调键码与时间，不取字符 |
| 截屏 | `xcap` | 多显示器、窗口/屏幕枚举 |
| 图像编码 | `image` + `webp` | 30s 一帧，异步线程池 |
| 视频 | 系统 AVFoundation / Media Foundation，或可选 FFmpeg | 避免默认捆绑大体积 |
| 存储 | `rusqlite`（bundled） | WAL、迁移、批量写入 |
| 摄像头 | `nokhwa` | 仅内存帧，不落盘 |
| 端侧模型 | `ort`（ONNX Runtime） | MoveNet/MediaPipe Pose 量化模型 |
| HTTP | `reqwest` | 仅 AI 请求，可完全关闭 |
| 密钥 | `keyring` | 系统钥匙串 |
| 日志 | `tracing` + 本地滚动文件 | 默认不含路径/标题/字符 |

---

## 3. 会话编排

### 3.1 状态机

```rust
enum SessionState {
    Idle,
    Preparing,
    Focusing { started_at, planned, scene, paused_at: Option<Instant> },
    Paused { remaining, paused_at },
    Finishing,
    RecapReady { id },
    Resting { ends_at },
}
```

规则：

- 以 `Instant` / 单调时钟计时，系统时间变更不影响。
- 暂停时冻结输入、截屏、坐姿；恢复后重新建立滑动窗口。
- 每 30 秒写一次 `session_snapshots`；崩溃恢复时读取最后快照。
- 自然结束与手动结束都走同一 `finalize_session` 流程，保证数据一致。
- 休息阶段是独立 state，但关联 `session_id`，用于计算「本轮闭环时长」。

### 3.2 事件流

```text
start_focus(config)
  ├─ create session row (status=running)
  ├─ start timer
  ├─ start input aggregator (scene-gated)
  ├─ start screen capture worker (if enabled)
  ├─ start posture worker (if enabled)
  └─ emit focus:started

every 1s: emit telemetry:tick { kpm, cpm, elapsed, posture }
every 30s: snapshot(session)
every 60s: flush minute aggregates to SQLite

finish(reason)
  ├─ stop workers
  ├─ flush aggregates
  ├─ finalize video (async, optional)
  ├─ build recap input JSON
  ├─ AI call or rule engine
  ├─ update session status=completed
  └─ emit recap:ready
```

### 3.3 IPC 契约（示例）

Tauri commands 保持窄接口，避免把原始事件抛给前端：

```ts
type Scene = "writing" | "reading" | "paper";

interface StartFocusArgs {
  durationSec: number;
  breakSec: number;
  scene: Scene;
  timelapse: boolean;
  posture: boolean;
  countUp: boolean;
  goal?: string;
}

interface TelemetryTick {
  kpm: number;
  cpm: number;
  elapsedSec: number;
  posture: "good" | "watch" | "unknown" | "off";
  lapseFrames: number;
}

interface RecapPayload {
  sessionId: string;
  minutes: number;
  planned: number;
  netInput: number;
  correctionRate: number;
  postureScore: number;
  kpmAvg: number;
  cpmAvg: number;
  curve: number[];
  aiText: string;
  aiSource: "cloud" | "local" | "rule";
}
```

事件用 `emit_to` 定向发送到主窗口；悬浮胶囊是同一 WebView 内的独立窗口还是同一窗口的形态切换，需要按平台验证。推荐 MVP 使用**同一窗口尺寸/位置动画**，V1.5 再拆独立 always-on-top 窗口，减少多 WebView 内存。

---

## 4. 输入遥测

### 4.1 采集原则

- 只注册全局 `keydown` / `mouse click` / `scroll` 事件，不申请文本输入上下文。
- 不调用 `GetAsyncKeyState` 轮询；用事件驱动，降低 CPU。
- 事件先进入无锁环形缓冲，由后台线程每 250ms 聚合，避免阻塞 UI。
- 只保留：时间戳、键码分类、是否删除键、是否组合键、鼠标点击/滚轮计数。
- 明确丢弃：字符、输入法候选、剪贴板、窗口标题、URL。

### 4.2 过滤与聚合

```text
raw event
  ├─ 自动连发？ (repeat) ──▶ 丢弃
  ├─ 纯修饰键？ ───────────▶ 只更新 modifier 状态，不计数
  ├─ 组合键？ ─────────────▶ 计入 activity，不计入 char
  ├─ 删除键？ ─────────────▶ deleteCount++
  ├─ 方向/功能键？ ────────▶ 计入 activity，不计入 char
  └─ 普通键 ───────────────▶ charEstimate += weight
```

中文输入法：

1. 首选平台 IME 上屏事件（macOS `NSTextInputClient` / Windows TSF）统计提交的 grapheme。
2. 若拿不到上屏事件，用“物理键数 ÷ 2.5”估算汉字数；英文按 1 键 ≈ 1 字符。
3. 无法区分中英文时，默认按 1.8 键/字符，并在设置中允许用户校准。
4. 估算值只用于趋势与复盘，不展示为精确字数；UI 标注「约」。

### 4.3 滑动窗口

- KPM：最近 60 秒有效按键数。
- CPM：最近 60 秒鼠标点击 + 滚轮步数（滚轮按 0.5 权重）。
- 每 1 秒计算一次，前端节流到 1 秒刷新。
- 分钟聚合写库，原始事件不落盘。
- 具体公式、掉频算法与坐姿阈值见 `docs/METRICS.md`。

---

## 5. 截屏与延时摄影

### 5.1 采集

- `xcap` 枚举显示器与窗口；默认只截主屏。
- 每 30 秒触发一次，异步编码 WebP（质量 70，最长边 1280）。
- 帧写入 `cache/lapse/<session_id>/`，文件名含单调时间戳。
- 使用独立低优先级线程池，限制并发 1，避免影响前台。
- 失败重试 1 次；连续失败则停止并提示，不阻塞专注。

### 5.2 隐私门控

每次截屏前执行：

1. 当前前台应用是否在黑名单？是 → 写入纯色占位帧（不含桌面内容）或跳过。
2. 是否处于系统安全输入/密码框？是 → 跳过。
3. 是否在用户设置的「暂停时段」？是 → 跳过。
4. 是否处于全屏视频/会议？按用户设置跳过。
5. 记录 `frame_skipped` 原因分类，供用户审计（不记录窗口标题）。

黑名单匹配使用 bundle id / 可执行文件名，不读取窗口标题做内容分析。

### 5.3 合成

- 结束会话后异步合成；UI 不阻塞。
- 优先使用系统编码器：
  - macOS：AVFoundation / VideoToolbox。
  - Windows：Media Foundation。
- 若系统编码不可用，提示安装可选 FFmpeg 组件，而不是默认捆绑。
- 成片 720p、24fps、H.264、无音轨；默认 2GB 配额，LRU 清理。
- 合成成功立即删除散帧；失败保留 24 小时后清理。

---

## 6. 端侧坐姿

### 6.1 管线

```text
camera (nokhwa) → 1–2 FPS sample → resize 256×256 → ONNX MoveNet
  → keypoints (17) → 3 个几何指标 → 15s 去抖 → posture state
```

- 摄像头句柄仅在专注且开关开启时持有；关闭即释放。
- 帧只在内存环形缓冲中存在 ≤ 2 帧，绝不写磁盘。
- 模型量化到 < 8MB；CPU 推理，限制 1–2 FPS；低电量自动停。
- 首次校准 3 秒，采样 5 帧取中位数；支持重新校准。

### 6.2 指标

| 指标 | 计算 | 触发 |
| --- | --- | --- |
| 屏幕距离 | 双眼像素距离 / 肩宽像素距离 | 低于基线 20% 持续 15s |
| 低头角 | 鼻尖-双肩中点连线与垂直方向夹角 | 大于基线 +12° 持续 15s |
| 肩线倾斜 | 双肩连线与水平线夹角 | 大于 8° 持续 15s |

阈值均相对个人基线，避免不同身高/座椅高度误判。短暂低头（<15s）不提醒；提醒后 60s 冷静期。

---

## 7. 本地存储

### 7.1 SQLite 表

```sql
sessions(
  id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  planned_sec INTEGER,
  actual_sec INTEGER,
  scene TEXT,
  goal TEXT,
  status TEXT,          -- running | completed | interrupted | discarded
  net_input INTEGER,
  delete_count INTEGER,
  kpm_avg REAL,
  cpm_avg REAL,
  posture_score INTEGER,
  ai_source TEXT,
  created_at INTEGER
);

minute_stats(
  session_id TEXT,
  minute_index INTEGER,
  net_input INTEGER,
  delete_count INTEGER,
  kpm REAL,
  cpm REAL,
  scroll_count INTEGER,
  posture_good_sec INTEGER,
  posture_watch_sec INTEGER,
  PRIMARY KEY (session_id, minute_index)
);

lapse_assets(
  session_id TEXT PRIMARY KEY,
  path TEXT,
  frames INTEGER,
  duration_sec REAL,
  bytes INTEGER,
  created_at INTEGER
);

day_summary(
  day TEXT PRIMARY KEY,  -- YYYY-MM-DD, local timezone
  minutes INTEGER,
  net_input INTEGER,
  sessions INTEGER
);

settings(key TEXT PRIMARY KEY, value TEXT);
schema_migrations(version INTEGER PRIMARY KEY);
```

### 7.2 写入策略

- WAL 模式；每 60 秒批量写入分钟聚合。
- 每 30 秒写 session snapshot（JSON 列或独立表），用于崩溃恢复。
- 日汇总在会话结束时增量更新，避免每次启动全表扫描。
- 数据库文件位于 app data 目录，权限 0600；备份导出加密。

### 7.3 备份

- 导出：SQLite 快照 + 设置 + 版本号 → 压缩 → AES-256-GCM（用户口令派生 Argon2id）。
- 导入：校验版本、冲突合并（按 session id 去重，保留较长记录）。
- 原型阶段使用明文 JSON，仅用于演示；正式版必须加密。

---

## 8. AI 层

### 8.1 三通道

| 通道 | 适用 | 备注 |
| --- | --- | --- |
| BYOK | 有 API Key 的用户 | Keychain 存储；OpenAI 兼容 |
| 内置额度 | 免费/订阅用户 | 服务端限流、按会话计费 |
| 本地 Ollama | 离线/隐私极客 | 检测 `localhost:11434`，用户选择模型 |
| 规则引擎 | 无网/失败兜底 | 无需模型，输出基础简报 |

### 8.2 请求策略

- 只发送脱敏聚合 JSON；不发送原始帧、窗口标题、URL、字符。
- 超时 8 秒；重试 1 次；失败立即展示规则简报，并保留「联网后补全」按钮。
- 同一输入 hash 缓存 24 小时，避免重复调用。
- 提示词要求 150 字以内，输出 JSON schema 校验；失败则用规则文案。
- 零网络模式下禁用所有 AI 与更新检查。

---

## 9. 窗口与桌面集成

- 无边框、透明、始终置顶（可选）、跳过任务栏。
- macOS：`NSVisualEffectView` Vibrancy；圆角与阴影由窗口层处理。
- Windows：Acrylic/Mica；Win10 不支持 Mica 时降级为半透明纯色。
- 鼠标穿透：平台 API 设置 `set_ignore_cursor_events(true)`；快捷键全局注册。
- 贴边吸附：监听窗口移动，距边缘 < 24px 时动画到 6px 露出条；鼠标进入展开。
- 全屏检测：macOS `NSWorkspace` / Windows 前台窗口样式；进入全屏自动隐藏。
- 托盘：开始/暂停、今日时长、设置、退出。
- 开机自启：默认关闭，首次引导询问。

---

## 10. 权限与降级

| 权限 | 用途 | 未授权时 |
| --- | --- | --- |
| macOS 辅助功能 | 全局键鼠计数 | 仅计时 + 手动复盘，热力图无输入维度 |
| macOS 屏幕录制 | 延时摄影 | 关闭延时摄影，其他功能正常 |
| 摄像头 | 坐姿 | 关闭坐姿，显示「未开启」而非报错 |
| 通知 | 休息/体态提醒 | 仅窗口内提醒 |
| Windows 无显式授权 | 全局钩子可能触发杀软 | 提供「兼容模式」：仅前台窗口计数 |

引导卡片三步：权限说明 → 系统设置直达 → 实时状态检测。任何一步可跳过。

---

## 11. 性能预算

| 场景 | 目标 |
| --- | --- |
| 空闲（总览隐藏/托盘） | CPU < 0.3%，内存 < 60MB |
| 专注（无摄像头/截屏） | CPU < 0.8%，内存 < 90MB |
| 专注 + 30s 截屏 | 平均 CPU < 1.5%，峰值 < 5% |
| 专注 + 坐姿 1FPS | 平均 CPU < 5%，峰值 < 12% |
| 视频合成 | 低优先级，单并发，可暂停 |
| 冷启动 | < 1.2s 到可交互 |
| 安装包 | 目标 < 15MB（不含可选 FFmpeg/模型） |

低电量策略：< 20% 且未充电 → 暂停坐姿、延长截屏间隔、关闭毛玻璃动画，并提示用户。

---

## 12. 测试策略

- **单元**：时间计算、过滤规则、掉频算法、热力图分档、AI JSON 校验。
- **集成**：SQLite 迁移、崩溃恢复、导出/导入、权限缺失降级。
- **端到端**：三态流转、暂停/恢复、休眠唤醒、黑名单截屏跳过。
- **性能**：1 小时专注的 CPU/内存采样、截屏编码耗时、模型推理耗时。
- **隐私**：抓包验证无原始数据外发；临时目录扫描验证无摄像头帧；日志脱敏检查。
- **兼容**：Windows 10/11、macOS 13/14/15、多显示器、缩放 125%/150%。

---

## 13. 原型到正式版的迁移路径

1. 保持 `app/` 的组件与设计 token 不变，新增 `src/lib/bridge.ts` 抽象数据源。
2. 用 Tauri command 替换 `mock telemetry` 与 `localStorage`；接口形状已在本文定义。
3. 先接计时 + 输入聚合 + SQLite（MVP），再接截屏/坐姿（V1.5）。
4. 每个平台先做权限引导与降级，再开采集，避免「装了但不能用」。
5. 用 feature flag 控制延时摄影、坐姿、AI，方便灰度与回滚。

---

## 14. 关键风险

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 全局钩子被杀软误报 | 无法安装/被卸载 | 代码签名、公证、白名单沟通、开源可审计、兼容模式 |
| macOS 权限拒绝率高 | 核心卖点不可用 | 先给价值再要权限；分步引导；无权限也能用计时 |
| FFmpeg 体积 | 违背 15MB | 系统编码优先，FFmpeg 可选下载 |
| WebView 透明窗口性能 | 风扇/掉帧 | 低性能模式切换纯色；限制模糊层数 |
| IME 上屏事件跨平台差异 | 中文字数不准 | 标注估算；用户校准；以趋势为主 |
| AI 成本 | 毛利为负 | 缓存、限流、BYOK、规则兜底 |
| 数据丢失 | 信任崩塌 | 自动备份、导出、迁移测试 |


---

## 实现状态（2026-12-05）

Tauri 1.1 已落地在 `src-tauri/`：Tauri 2.13 + rdev + rusqlite，deb 5.08MB，安装后约 12.9MB。Electron 1.1 保留为回退版本。未完成项见 `docs/TAURI_MIGRATION.md`。
