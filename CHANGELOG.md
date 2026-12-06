# 更新记录

## 1.1.0

- Tauri 桌面端使用右侧计时器和数据卡片，Electron 保留为回退版本。
- 独立的 Dev / Staging / Production 环境分别保存窗口状态、设置和 SQLite 会话。
- 现有 SQLite 会话库沿用原文件和表结构，首次打开时登记 schema 版本 1。
- 新增版本同步命令、GitHub Actions 检查和 Staging AppImage 构建。正式标签触发 Linux 安装包、SHA-256 校验和和 GitHub Release 草稿。
