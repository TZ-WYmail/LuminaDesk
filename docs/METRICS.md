# 指标口径与算法说明

> 版本：0.1  
> 适用：产品、设计、前端原型、Rust 采集层、AI Prompt  
> 原则：**只统计行为，不收集内容**；所有「字符数」均为估算值，UI 必须标注「约」。

---

## 1. 术语

| 术语 | 含义 |
| --- | --- |
| 有效字符估算值 `charEstimate` | 过滤后、按 IME 规则折算的字符产出估算 |
| 删除次数 `deleteCount` | 有效 Backspace/Delete 触发次数，不含长按连发 |
| 有效产出净值 `netInput` | `max(0, charEstimate - deleteCount)` |
| 修正率 `correctionRate` | 删除次数占「输入 + 删除」总量的比例，0–1 |
| KPM | Keys Per Minute，最近 60 秒有效按键数 |
| CPM | Clicks Per Minute，最近 60 秒点击 + 滚轮加权 |
| 基准频率 `baselineKpm` | 用于掉频判断的个人参考值 |
| 在座率 | 摄像头检测到人体的时间占比（不识别身份） |
| 有效专注 | 计时时长 × 活跃度 / 在座率修正后的展示口径，不替代原始时长 |

---

## 2. 有效文字输入

### 2.1 原始事件过滤

计入 `charEstimate` 的按键：

- 字母、数字、符号、空格、中文标点（按 1 个字符计）。
- Enter / Tab：权重 0.3，仅计入节奏，不计入字符。
- IME 上屏事件：按提交的 grapheme 数计 1:1（首选）。

不计入：

- 纯修饰键：Shift / Ctrl / Alt / Cmd / Win / CapsLock / Fn。
- 导航键：方向键 / Home / End / PageUp / PageDown / Esc。
- 功能键：F1–F24、PrintScreen、Insert。
- 自动连发（keydown repeat=true）。
- 带 Ctrl/Cmd/Alt 的组合键（计入活跃度，不计入字符）。
- 鼠标事件（单独计入 CPM）。

### 2.2 IME 折算

优先级：

1. **上屏事件**：macOS `NSTextInputClient.insertText` / Windows TSF composition commit。拿到多少 grapheme 就计多少。
2. **候选词确认事件**：只能拿到「上屏了」但拿不到字数时，中文按 2.5 物理键/汉字估算。
3. **纯物理键回退**：无法区分中英文时，`charEstimate = physicalKeyCount / 1.8`；用户可在设置中校准「中文为主 / 英文为主」。
4. **密码/安全输入**：检测到安全输入模式时，`charEstimate = 0`，仅保留匿名活跃度；不弹窗、不记录。

示例：

```text
用户输入「深度学习」：
  拼音键：shen du xue xi = 13 次物理键
  IME 上屏：4 个汉字
  → charEstimate = 4（首选），不是 13

若拿不到上屏事件：
  → charEstimate = 13 / 2.5 ≈ 5.2，四舍五入 5，误差 ±1
```

### 2.3 净值与修正率

```text
netInput       = max(0, round(charEstimate) - deleteCount)
correctionRate = deleteCount / max(1, round(charEstimate) + deleteCount)
```

- 分母使用「输入 + 删除」，保证 0 ≤ rate < 1，避免删除多于输入时出现 >100%。
- 该口径与 PRD 的「删除键次数 ÷ 总有效输入次数」一致，其中「总有效输入次数」定义为输入与删除的总操作量。
- `netInput` 为 0 但 `correctionRate` 高，说明在重构/润色，不是没干活；AI 必须区分。
- 删除一个选区/一个词仍按 1 次删除键计，因此 `netInput` 是保守估计。

### 2.4 展示规则

- 总览显示 `约 12,480 字`，不显示小数点。
- 分钟级图表可显示 0；不要用 `max(1, ...)` 伪造产出。
- 中文/英文混排时，估算误差可能 ±20%，复盘文案避免精确到个位。

---

## 3. KPM / CPM

### 3.1 定义

```text
KPM(t) = count(keydown_effective in [t-60s, t]) 
CPM(t) = count(mouse_click in window) + 0.5 × count(scroll_step in window)
```

- 仅统计「有效按键」：过滤修饰键、连发；方向键计入活跃度但不计入 KPM？  
  **决策**：KPM 统计所有非修饰、非连发的按键（含方向键），因为它衡量操作活跃度；字符产出另由 `charEstimate` 衡量。UI 文案写「按键频率」而非「打字速度」。
- CPM 的滚轮步数按 0.5 权重，避免阅读时滚轮刷高。
- 窗口 60 秒，步长 1 秒；前端 1 秒刷新一次。
- 悬停展开：本轮均值、今日峰值、最近 5 分钟趋势。

### 3.2 暂停与空闲

- 暂停时冻结窗口，不新增样本。
- 连续 5 分钟无任何键鼠事件，KPM/CPM 归零，但不触发「掉频」；由「在座/离座」逻辑处理。
- 切换场景时重置滑动窗口，避免写作 → 阅读的基准污染。

---

## 4. 掉频提醒算法

### 4.1 目标

识别「输入密集型场景下的持续低活跃」，而不是瞬时停顿。读论文、看网课、思考架构时低频是正常的，因此必须场景门控。

### 4.2 输入

- `scene`：writing / reading / paper。
- `kpmSeries`：最近 3 分钟每秒的 KPM。
- `activity`：最近 2 分钟的鼠标点击、滚轮、窗口切换次数。
- `baselineKpm`：基准值。
- `elapsed`：本轮已进行时长。
- `snoozeUntil`：免扰截止时间。
- `alertCount`：本轮已提醒次数。

### 4.3 基准值

优先级：

1. 本轮前 10 分钟的中位数（样本 ≥ 5 分钟）。
2. 个人近 30 天同场景、同时段的中位数（样本 ≥ 5 轮）。
3. 场景默认值：writing 120 KPM / reading 30 / paper 0。

使用中位数而非均值，避免一次爆发拉高基准。

### 4.4 判定

```text
every 60s, if scene == writing
  and elapsed >= 5min
  and now > snoozeUntil
  and alertCount < 2
  and kpm3minAvg < baselineKpm * 0.25
  and activity2min < 3
  and posture != away
  and not paused
for 2 consecutive minutes
→ trigger alert
```

补充：

- 如果检测到「持续滚动 + 页面切换」→ 视为阅读/浏览，不提醒。
- 如果坐姿检测显示「离座」→ 不提醒，转为休息建议。
- 如果用户刚结束一次提醒 → 15 分钟免扰。
- 每轮最多 2 次，避免骚扰。
- 提醒不抢焦点；胶囊边框暖橙呼吸 + 气泡，10 秒无操作自动收起。

### 4.5 误报与漏报的权衡

| 选择 | 结果 |
| --- | --- |
| 阈值 25% + 2 分钟 | 误报低，漏报略高 |
| 阈值 40% + 1 分钟 | 误报高，容易打断心流 |
| 只在 writing 开启 | 阅读/纸笔不误伤 |
| 15 分钟免扰 | 用户可主动关闭打扰 |

产品优先级：**宁可漏报，不可误报**。

---

## 5. 学习热力图

### 5.1 分档

| 档位 | 分钟数 | 语义 |
| --- | --- | --- |
| 0 | 0 | 无记录 |
| 1 | 1–30 | 轻量 |
| 2 | 31–90 | 常规 |
| 3 | 91–180 | 深度 |
| 4 | >180 | 高强度 |

- 按本地时区切日（00:00–24:00）。
- 跨午夜会话按实际分钟拆分到两天：23:40–00:20 → 20 分钟归前一天，20 分钟归后一天。
- 未来日期不显示色块（或显示为空）。
- 色阶只表达时长，不表达质量；质量通过输入/坐姿/修正率下钻呈现。

### 5.2 日详情

每个会话切片展示：

- 起止时间、计划/实际时长、场景。
- 有效输入净值、删除次数、修正率。
- 平均 KPM / CPM、峰值/低谷时刻。
- 坐姿达标率、提醒次数。
- 延时摄影入口（若存在）。
- 用户目标标签（可选）。

---

## 6. 坐姿指标

### 6.1 校准

保持标准坐姿 3 秒，采样 5 帧取中位数，记录：

- `eyeDist`：双眼像素距离。
- `shoulderWidth`：双肩像素距离。
- `noseShoulderAngle`：鼻尖-双肩中点连线与垂直方向夹角。
- `shoulderTilt`：双肩连线与水平线夹角。

校准值仅存本地，关联匿名 profile；不存画面。

### 6.2 判定

| 指标 | 异常条件（相对基线） | 持续 |
| --- | --- | --- |
| 离屏过近 | `eyeDist / shoulderWidth` 高于基线 20% | 15s |
| 低头/驼背 | `noseShoulderAngle` 大于基线 +12° | 15s |
| 歪斜 | `shoulderTilt` 大于 8° | 15s |
| 离座 | 连续 10s 未检测到人体 | 10s |

- 去抖：状态需连续 15 秒（离座 10 秒）才切换。
- 提醒后 60 秒冷静期；坐直后 5 秒恢复绿色。
- 坐姿达标率 = 良好时长 / 检测总时长；检测关闭时为「—」，不按 0 计。

---

## 7. AI 输入 JSON

只发送以下字段；字段缺失用 `null`，不发送空字符串占位。

```json
{
  "schema_version": 1,
  "locale": "zh-CN",
  "session": {
    "goal": "写毕业论文第三章",
    "scene": "writing",
    "planned_min": 25,
    "actual_min": 24,
    "pauses": 1,
    "time_of_day": "evening"
  },
  "input": {
    "net_chars": 1284,
    "correction_rate": 0.082,
    "kpm_avg": 168,
    "cpm_avg": 22,
    "kpm_peak": { "minute": 9, "value": 214 },
    "kpm_trough": { "minute": 18, "value": 41 },
    "curve_5min": [0.4, 0.62, 0.71, 0.68, 0.83],
    "drift_alerts": 1
  },
  "posture": {
    "score": 94,
    "alerts": 2,
    "main_issue": "forward_head"
  },
  "apps": [
    { "category": "editor", "share": 0.7 },
    { "category": "browser", "share": 0.25 },
    { "category": "other", "share": 0.05 }
  ]
}
```

禁止字段：`text`、`keys`、`window_title`、`url`、`screenshot`、`camera_frame`、`file_path`、`clipboard`。

### 7.1 输出 schema

```json
{
  "tag": "渐入佳境型",
  "tag_note": "后半程输出抬升，注意力逐渐收束",
  "diagnosis": "……150 字以内……",
  "posture_tip": "……",
  "next_suggestion": "……"
}
```

校验：`tag` 必须来自枚举；`diagnosis` ≤ 150 个汉字；失败重试一次，再失败用规则引擎。

---

## 8. 规则引擎兜底

无网/无 Key/超时：

- 标签：按修正率与曲线斜率套用 4 类标签。
- 诊断：模板 + 关键数字（首个低谷分钟、修正率、后段提升）。
- 体态：按提醒次数给 1 条建议。
- 下一轮：按场景给固定建议。

规则引擎输出必须标注「本地简报」，不得伪装成 AI。

---

## 9. 数据保留

| 数据 | 默认保留 | 用户可调 |
| --- | --- | --- |
| 会话与分钟聚合 | 永久（本地） | 是 |
| 延时视频 | 30 天 / 2GB 上限 | 是 |
| 原始截屏帧 | 合成后立即删除 | 否（隐私红线） |
| 摄像头帧 | 不落盘 | 否 |
| AI 请求缓存 | 24 小时 | 是 |
| 日志 | 7 天，脱敏 | 是 |

---

## 10. 版本与兼容

- `schema_version` 随字段变更递增；旧客户端忽略未知字段。
- 指标口径变更需在发版说明中标注，避免历史热力图不可比。
- 任何涉及隐私的字段新增，必须经过隐私评审与用户同意。
