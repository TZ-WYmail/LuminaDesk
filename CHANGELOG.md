# 更新记录

## 1.6.11

- 专注结束或恢复必须先提交 SQLite，再提示保存成功、清除恢复快照；失败可重试，延时视频后台合成。修复 45 分钟以上写作掉频判断逐步失去基准的问题。
- Dropbox 同步与应用更新按开发、验收、正式环境隔离。Dropbox API 使用条件写入与有上限的冲突重试，保留正式路径与同步包格式；旧版仍可无条件写入，升级前应先停用所有旧写入端，或按发布手册显式换到新路径。
- Dropbox 文件夹新增 V2 不可变快照。先停旧版同步与备份；只在一台设备确认迁移，其余设备待迁移起点下载后再同步。旧文件不覆盖或删除，后续旧版写入不会重新导入。达到 512 个快照或 128 MiB 时停止发布，不自动清理。
- SQLite schema 保持 3；保留 v1.6.10 的坐姿校准和延时管道。同步覆盖合成目录、并发和本机 HTTP 测试，未实测真实 Dropbox 账号或客户端。详见 [升级与回滚手册](https://github.com/TZ-WYmail/LuminaDesk/blob/v1.6.11/docs/RELEASE_MANUAL.md)。


## 1.6.10

- 坐姿校准实时预览新增本机内存镜像画面渲染：复用 `timelapse::base64_encode` 新增 `encode_rgb_bmp_data_url`（上限 `320px` 宽、top-down 24 位 BMP，零新增依赖），仅在手动开启「实时预览」的 60 秒窗口内输出 `frameDataUrl`，停止/定标/关闭/超时/退出即刻清空内存。
- `PostureCalibrationModal.tsx` 在骨架 `<svg>` 下方叠加镜像 `<img />` 并动态匹配宽高比，同步更新隐私提示文案与 BMP 单元测试。

## 1.6.9

- 修复 `PostureCalibrationModal.tsx` 与 `App.tsx` 之间因内联 `onChanged` 回调触发 `useEffect` 无限重渲染循环的问题（导致实时预览刚开启即被 cleanup 关闭并拉高 `WebKitWebProcess` CPU 至 35%）；初始化状态读取改为仅挂载时执行一次，并用 `useCallback` 稳定回调引用。

## 1.6.8

- 坐姿测试界面从单帧闪烁升级为可持续「开启实时预览 / 停止预览」模式：复用 `worker_loop` 单摄像头句柄与单线程 `OrtPoseSession`，以约 2.5 fps（`380ms` 间隔）持续推理，强制 60 秒自动超时熄灯。
- 新增 `average_luma` 与 `build_pose_sample`，提供眼鼻置信度、双肩置信度、平均亮度与中文入镜提示；校准弹窗增加头肩虚线引导框、倒计时徽章与置信度进度条，并补充单元测试。

## 1.6.7

- 修复 Wayland 延时摄影管道：移除 `GdkPixbuf` / `GstVideo` 依赖以绕开 Ubuntu `glycin 2.1.5` 不支持 `Rgba8` 编码 JPEG 的问题，改用 GStreamer 原生 `jpegenc quality=82` 与 `async=false`（解决 `valve` 关闭期间卡在 `PAUSED` 的问题）；增加启动依赖检测、`bus` 错误监听、`capture.log` 错误落盘、失效 `restore_token` 清理重试及 `child.try_wait()` 状态检查，并在设置页显示 `statusNote`。
- 伸张主界面右侧专注配置栏：桌面端右列调整为 `clamp(376px, 35%, 440px)`，`.setup` 改为纵向拉伸均匀排布，放大预设、微调条、场景卡片、开关行与开始按钮间距。
- 加固坐姿摄像头与资源控制：扫描 `/dev/video0..9` 全部采集设备，优先 `YUYV` 失败自动回退 `MJPG`，使用 3 个 mmap 缓冲与 `2000ms` 超时；增加 `CalibrationGuard` 与共享 `OrtPoseSession` 互斥，补齐 `with_parallel_execution(false)` 与 `with_inter_threads(1)`，空闲时立即释放模型内存；`calibrate_and_save` 直接返回 `lastSample`，修正主界面与专注页状态文案。

## 1.6.6

- 重构 Wayland 延时摄影抓帧管道（`src-tauri/src/timelapse.rs`）：使用 `valve name=gate drop=true` 与 `appsink max-buffers=1 drop=true` 按需抓单帧，先 `videoscale`（1280 宽、保持 `1:1` 像素纵横比）再 `videoconvert` 输出 RGB，空闲时不再持续软转码全分辨率帧。
- 将 ScreenCast `cursor_mode` 调整为 `1`（Hidden），避免光标移动触发推帧；新增 `PARENT_PID` 父进程存活检测（抓帧、轮询与 1 秒看门狗）及启动时清理旧 `work-*` 目录的 `.stop` 逻辑，防止遗留孤儿进程。
- `TimelapseManager::live_frame_count` 增加 5 秒缓存避免高频目录扫描；专注模式 `start_ticker` 新增 `should_emit_focus_tick`，在保留 500ms `compute_orbit_step` 的同时将 `telemetry:tick`、`sync_timer_height` 与 `focus:state` 广播节流至 1Hz（暂停、漂移与坐姿告警仍即时推送），并补齐单元测试。
- 桌面端 `focus` 视图卸载并隐藏 `.wallpaper` / `.wallpaper-grain`，关闭 `.app.is-desktop.app--focus` 内部嵌套的 `backdrop-filter`，保留外层主框与悬浮卡片响应外观滑块配置。

## 1.6.5

- 修复外观滑块失效问题：移除 `is-low-power` 下强行覆盖 `.desktop-frame`、`.tw-card`、`.dw-card` 的 `backdrop-filter: none` 与不透明背景规则。
- 优化「外观与隐私」设置面板流畅度：移除 `.overlay-scrim` 与 `.settings-panel.glass-strong` 叠加模糊，在 `SettingsPanel.tsx` 中加入 `draftAppearance`、`requestAnimationFrame` 即时预览与 120ms 防抖提交。
- `notify_settings_changed` 改为按窗口标签 `emit_to` 仅通知非发送方窗口，避免设置页自我回弹重渲染。
- 主操作按钮（开始专注 / 主按钮）背景渐变改为跟随 `var(--accent)` 与 `var(--accent-rgb)`，并统一放大设置面板偏小字号。

## 1.6.4

- 修复 CI 环境缺失 `ffmpeg` 以及 `release.yml` 在 `cargo test` 前未先构建 `app/dist` 的问题，并在 `check.yml` 补齐 `cargo test --locked`。
- 完成 `feat/release-environment-isolation` 合入 `main` 并发布首个公开云端正式版 `v1.6.4`（含 `.deb`、`.AppImage`、`SHA256SUMS` 与 `latest.json`）。

## 1.6.3

- 客户端新增启动后台静默查新（每 6 小时最多一次）、主界面更新胶囊与设置角标、设置页「启动时自动检查更新」开关、运行模式/包大小/更新日志展示。
- 加固 Rust 更新器：使用独立进程组延时拉起新进程避免退出误杀，保存新安装包后自动清理旧缓存文件，并补充缺失校验清单提示。
- `release.yml` 移除 `--draft` 实现标签推送即直接公开 Release，新增 `workflow_dispatch` 与一键发版脚本 `scripts/release.sh`。

## 1.6.2

- KPM 伴学小游戏升级为三套差异化世界（星穹航线 / 桌隅苔藓 / 深海微潜）与 6 阶矢量外观进化，全部采用零模糊纯渐变与轻动画。
- 新增后端实时推力速度（`orbitVelocity`）与共振连击秒数（`orbitResonanceSec`），前端加入 6 格节奏推力条、10 秒共振充能条、可点击 6 阶图鉴与预计抵达时间。
- 主界面新增「心流游伴」标签页，展示历史总里程、单轮最远纪录并提供闲置按键节律试打沙盒；同步打通置底数据卡、专注浮层、设置三选切换与复盘勋章展示。

## 1.6.1

- 修复开始休息后整个系统界面卡顿问题：桌面端在 `rest` 视图下卸载底层 `.wallpaper` 并关闭 `.desktop-frame` 大面积 `backdrop-filter`，将 `.rest-aurora` / `.rest-orb__halo` 高斯模糊替换为平滑径向渐变并移除 SVG `drop-shadow` 与连续线性插值过渡。
- 补齐 `settings.lowPower` 全应用低功耗链路并修复 `.timer-ring.is-low-power` 选择器优先级问题。
- 休息模式后端 `start_ticker` 仅在跨秒或暂停状态变更时广播 `focus:state`，桌面置底卡在非专注态跳过无效重渲染。

## 1.6.0

- 新增本地隐私坐姿守护（纯 Rust V4L2 + `ort` ONNX Runtime 端侧 MoveNet 推理）：支持骨架定标、低头/过近/歪斜三项检测、15 秒防抖与跨窗提醒，暂停或休息即释放摄像头句柄且帧不落盘。
- 休息时段升级为随机伴学引导：内置眼保健操+远眺、肩颈微瑜伽、4-4-6 呼吸降噪、起身补水微活动四套 SVG 节拍剧本，并与置顶计时器实时同步步进与柔和提示音。
- 计时器新增三种显示视觉（精确读秒 / 柔和模糊 / 微光液面）、预计完成时刻锚点、三段心流刻度与正计时里程碑；新增 KPM 驱动伴学小游戏（「星穹航线 / 桌隅苔藓」双皮肤，思考停顿不扣分）。
- SQLite schema 升级到 3，新增 `sessions.orbit_distance` 字段与本地 `app_kv` 表；解锁生产环境体态达标复盘与明细展示。
- 新增自动化更新链路：应用内 GitHub Releases SHA256 校验检查与 `.deb` / `.AppImage` 升级入口、本机一键构建重装脚本 `scripts/install-local-deb.sh` 及免编译拉取脚本 `scripts/sync-ci-build.sh`。

## 1.5.0

- 更新总览、桌面组件和日详情，新增专注节奏图及待办日程。
- Tauri 新增专注延时摄影和本地视频管理。
- Tauri 新增 Dropbox 双向同步，可同步专注记录和待办；延时视频保存在本机。
- Tauri 将 SQLite schema 升级到 2，保留已有专注记录。
- Linux 发布统一使用 Tauri，移除 Electron 回退版及其打包流程。

## 1.1.0

- Tauri 桌面端使用右侧计时器和数据卡片，Electron 保留为回退版本。
- 独立的 Dev / Staging / Production 环境分别保存窗口状态、设置和 SQLite 会话。
- 现有 SQLite 会话库沿用原文件和表结构，首次打开时登记 schema 版本 1。
- 新增版本同步命令、GitHub Actions 检查和 Staging AppImage 构建。正式标签触发 Linux 安装包、SHA-256 校验和和 GitHub Release 草稿。
