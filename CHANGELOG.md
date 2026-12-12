# 更新记录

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
