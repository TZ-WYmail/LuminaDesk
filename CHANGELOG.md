# 更新记录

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
