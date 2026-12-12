# LuminaDesk 远程发布与环境隔离手册

适用于 LuminaDesk 1.5 起的 Tauri 桌面版。源码保存在 Git；安装包和校验和通过 GitHub Actions 与 Releases 分发。

## 分支与远程设置

现有 SSH 远程是 `git@github.com:TZ-WYmail/LuminaDesk.git`。从 `main` 创建 `feat/<topic>` 或 `fix/<topic>`，推送短分支后创建 PR。合并前检查 `TypeScript and Rust` 和 `Staging AppImages`。

GitHub 仓库设置使用以下规则：

- `main` 要求 PR、CI 检查通过，并阻止强推和删除。多人维护时可要求 1 名有写权限的审阅者。GitHub 禁止 PR 作者批准自己的 PR。
- 发布标签规则匹配 `v*`，禁止更新和删除。
- `staging` Environment 无人工审批。 `production` Environment 仅允许 `v*` 标签，可指定发布负责人审批创建 Release 草稿的作业。

## 开发、验收与生产数据

| 环境 | App ID | 本地数据目录 | SQLite | 穿透快捷键 |
| --- | --- | --- | --- | --- |
| 开发 | `com.luminadesk.desktop.dev` | `LuminaDesk-Dev/` | `luminadesk-dev.sqlite` | `Alt+Shift+D` |
| 验收 | `com.luminadesk.desktop.staging` | `LuminaDesk-Staging/` | `luminadesk-staging.sqlite` | `Alt+Shift+S` |
| 生产 | `com.luminadesk.desktop` | `LuminaDesk/` | `luminadesk.sqlite` | `Alt+Shift+G` |

Linux 上，数据目录位于 `XDG_CONFIG_HOME`，默认是 `~/.config`。窗口布局、专注配置和恢复记录按环境保存。WebKit 前端存储及应用单实例锁也按环境隔离。Tauri 从编译进应用的配置选择环境，构建期间提供的 `LUMINA_ENV` 必须和 App ID 一致。

开发、验收和生产可同时运行。验收环境使用匿名或合成数据。首次打开旧库时，应用原地迁移至 SQLite schema 2，保留现有会话。

## 本地构建与验证

需要 Node.js 22、pnpm 12.15.0、稳定版 Rust、Tauri CLI 2.13.0 和 Linux 系统依赖。GitHub Actions 使用 Ubuntu 24.04，依赖列表见 `.github/actions/setup-linux/action.yml`。以下命令从项目根目录执行。

```bash
pnpm --dir app install --frozen-lockfile
cargo install tauri-cli --version 2.13.0 --locked

# 浏览器开发，或另选下方的 Tauri 开发命令
pnpm --dir app dev

# Tauri 开发会启动自己的 Vite 服务
cargo tauri dev --config src-tauri/tauri.dev.conf.json

version="$(node scripts/set-version.mjs --check)"

# 验收版，收集后再构建正式版。校验输出目录须为新目录
cargo tauri build --ci --config src-tauri/tauri.staging.conf.json --bundles appimage -- --locked
bash scripts/collect-release-assets.sh staging "$version" src-tauri/target/release/bundle /tmp/lumina-staging

# 正式包的本地验证构建
cargo tauri build --ci --bundles deb,appimage -- --locked
bash scripts/collect-release-assets.sh production "$version" src-tauri/target/release/bundle /tmp/lumina-production
```

Staging 使用 AppImage。GitHub Actions 在 PR、`main` 或短分支推送及手动触发时上传 `lumina-staging` artifact。其文件包括 Tauri AppImage 和 `SHA256SUMS`。也可推送 `v1.6.0-beta.1` 这类预发布标签生成 Staging artifact。AppImage 在缺少 FUSE 的机器上可以用 `--appimage-extract-and-run` 启动。

## 正式发布

1. 用 `node scripts/set-version.mjs 1.6.0` 更新前端 package.json、Tauri 配置、Cargo.toml 和 Cargo.lock。运行 `node scripts/set-version.mjs --check` 确认版本一致。
2. 补充 `CHANGELOG.md`，提交版本 PR。确认 CI 通过并完成下方 Staging 验收后合并。
3. 从 SSH 同步 `main`，在已合并的版本提交上创建并推送 annotated tag。正式标签使用 `vMAJOR.MINOR.PATCH`。

   ```bash
   git switch main
   git pull --ff-only origin main
   node scripts/set-version.mjs --check 1.6.0
   git tag -a v1.6.0 -m "LuminaDesk 1.6.0"
   git push origin refs/tags/v1.6.0
   ```

4. GitHub Actions 验证版本源一致、标签是 annotated tag 且提交属于 `origin/main`，然后从该提交构建安装包。发布作业通过 `production` Environment 创建草稿。
5. 下载草稿中的全部文件到同一目录，运行 `sha256sum -c SHA256SUMS`。可用 `gpg --armor --detach-sign SHA256SUMS` 签名并附上签名文件。签名私钥保存在本地密钥库或 GitHub Secrets。
6. 在草稿补充构建 commit、版本变化、数据库 schema 和升级说明后发布。保留最近两个旧版本及其校验和，记录上线后 24–48 小时内发现的问题。

正式发布包含以下 Linux x86-64 文件：

- `LuminaDesk_<version>_amd64.deb`
- `LuminaDesk_<version>_amd64.AppImage`
- `SHA256SUMS`

发布标签及同名资产保持不变。问题版本用新的 PATCH 版本修复。如果上传中断并留下不完整的草稿，从同一次 workflow 下载原始 artifact，校验后补齐缺失文件。

## Staging 验收

- [ ] 空库启动正常。开始、暂停、恢复与结束专注正常。
- [ ] 计时器置顶、展开和收起正常。右侧卡片位置正确，可从托盘打开主界面。
- [ ] 专注结束后写入 SQLite，热力图、今日轨迹和复盘显示会话。重启后记录仍在。
- [ ] 同时运行 Staging 和 Production，各自显示对应环境并写入独立数据库。
- [ ] 键鼠遥测仅记录计数和时间。WebKit 无异常退出或新增 core dump。
- [ ] 用合成会话完成旧版升级和备份回滚演练。

## 生产备份与回滚

退出当前环境中运行的应用，再用 SQLite 的备份命令制作快照。

```bash
db="${XDG_CONFIG_HOME:-$HOME/.config}/LuminaDesk/luminadesk.sqlite"
backup="$db.bak-$(date +%F-%H%M%S)"
sqlite3 -bail "$db" ".backup '$backup'"
sqlite3 -bail "$backup" 'PRAGMA integrity_check;'
```

若需回滚，校验旧 Release 的安装包，关闭应用并先备份当前数据库，再恢复与旧版本匹配的备份。应用只执行向前的 schema 迁移。恢复旧快照会把记录恢复至备份时点。

## 自动化构建与免重编更新

1. **前端 UI 改动免重编（HMR 热更新）**：直接运行 `pnpm dev:tauri`（等价于 `cargo tauri dev --config src-tauri/tauri.dev.conf.json`），使用独立 `LuminaDesk-Dev/` 数据目录，改完 React/CSS 即刻刷新。
2. **本机改完代码一键更新 `.deb` 安装版**：运行 `pnpm local:upgrade`（或 `bash scripts/install-local-deb.sh --bump patch`），自动运行 `tsc --noEmit` + `cargo test --locked`、优先启用本机 `sccache`/`mold`/`lld` 编译 `.deb`、安全退出旧进程安装并自动重启。
3. **免本地编译同步云端成品**：普通用户可在「设置 → 自动检查与升级」中从 GitHub Releases 检查并校验 `SHA256SUMS` 一键升级；命令行可执行 `pnpm remote:upgrade`（`scripts/sync-ci-build.sh`）直接拉取并校验安装最新 Release `.deb`。
