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

开发、验收和生产可同时运行。验收环境使用匿名或合成数据。首次打开兼容的旧库时，应用将 SQLite 原地迁移至 schema 3，保留现有会话。

## Dropbox 目标与更新渠道隔离

| 环境 | Dropbox API 文件 | Dropbox 本地同步目录默认值 | 应用内更新 |
| --- | --- | --- | --- |
| 开发 | `/luminadesk-sync-dev.json` | `~/Dropbox/LuminaDesk-Dev` | 不请求更新源，不安装 |
| 验收 | `/luminadesk-sync-staging.json` | `~/Dropbox/LuminaDesk-Staging` | 默认关闭；可选本机元数据测试，不安装 |
| 生产 | `/luminadesk-sync.json` | `~/Dropbox/LuminaDesk` | 仍使用正式 GitHub Releases，校验 SHA256 后按原流程安装 |

- 开发和验收的 API 路径固定。文件夹模式可换根目录，但须保持对应专用目录名；校验实际解析后的目录，不能用符号链接或上级路径绕到正式目录，也不能直接读取指向其他文件的同步文件链接。
- 非生产若曾绑定正式目标，同步会暂停，旧配置不会自动迁移、导入或删除。打开同步向导，点击「使用当前环境默认目标」，检查目标后再主动启用；不会替你执行同步。非生产同步包带环境标记，遇到旧的无标记包（视为正式数据）或不相符的标记时停止合并和写入。正式包保持原格式；不要让旧版本指向开发/验收专用路径。
- 验收版需测试更新界面时，用回环地址提供合成的 Release JSON，并在验收进程设置 `LUMINA_STAGING_UPDATE_URL=http://127.0.0.1:4176/release.json`，再手动点击「检查更新」。最小样例：`{"tag_name":"v9.9.9","html_url":"","assets":[]}`。不使用代理、不跟随重定向、不返回安装链接。正式 `LUMINA_UPDATE_URL` 不影响开发/验收。验收 AppImage 仍从 CI 的独立 artifact 获取。
- 这项隔离不撤回旧版本已写出的数据，也不替换 Dropbox 授权密钥。

### 同一环境的多设备并发

- Dropbox **API 模式**保留原同步路径和包格式。下载成功后取 `Dropbox-API-Result` 的 `rev` 条件覆盖；仅结构化的 `path/not_found` 允许不覆盖地创建。`strict_conflict` 打开且不自动改名；若其他设备抢先写入，重新下载、合并并从本地生成新快照，最多共 3 次上传。参见 [Dropbox WriteMode 与 CommitInfo 规范](https://github.com/dropbox/dropbox-api-spec/blob/main/files.stone)。
- 令牌、配额、网络、文件夹占位、格式或元数据异常不会触发冲突重试。如果同步时文件被另一端删除，本轮停止，不自动重新创建；检查目标再手动发起。冲突超限时本地记录仍保留。
- 避免新旧客户端对同一目标长期混用：旧版本仍可无条件覆盖。需要回滚时，先停止所有设备对该目标的 API 同步，备份最新文件及本地 SQLite，再进行回滚；不自动降回无条件覆盖。
- API 模式下，同一记录的修改时间依赖设备时钟，同一时间的待办删除标记优先于未删除版本。

### 文件夹模式升级、回滚和容量

1. 确认所有旧版本已停止写该共享目录，等 Dropbox 把旧文件及冲突副本下载完。备份整份目录与各设备 SQLite。指定 **一台** 新版设备，在 Dropbox 设置中确认目标，勾选确认并点击「启用 V2 并迁移旧文件」。未确认前，不会写旧文件或新命名空间；自动/手动同步若遇待迁移目录会提示。
2. 迁移只读导入 `luminadesk-sync.json` 和形如 `luminadesk-sync (…).json` 的冲突副本。所有旧文件保留原样。新版快照写入 `LuminaDesk-Sync-V2/`，包括带摘要的迁移起点与独立快照。其他新版设备在 Dropbox 下载完迁移起点后，使用同一目录直接「立即同步」，**不要再发起一次迁移**。暂未传来的旧数据应先从其原设备备份核对，不会自动从旧写入导回 V2。
3. V2 无共享可覆写的状态文件：完整快照以 SHA-256 摘要命名，不存在才发布；同名同内容无需再次写入。部署目录所在文件系统须支持硬链接，无安全发布能力时停止而不回退到覆写。检测到旧文件后续变化时仅提示。V2 会保留待办删除标记，同一 ID 一旦删除不会再复活；需要恢复任务时新建一项。
4. 迁移起点未下载、快照破损或两个设备分别迁移产生两个起点时，留存全部文件、停用自动写入，检查 Dropbox 是否已下载完或恢复对应备份，不要直接删冲突文件。单文件上限 32 MiB，最多 512 个快照、128 MiB 总量；超限停止，不会自动删除历史。未实测真实 Dropbox 客户端行为，本阶段只通过合成目录验证。
5. 回滚前先停所有 V2 写入并保存整个 V2 目录与当前 SQLite。旧客户端不会读取 V2，新版迁移后的记录不会自动写回旧路径；回滚只恢复本地旧功能，不把旧共享 JSON 当作最新数据源。若必须恢复旧同步，先人工核对来源和记录一致性。

### API 旧客户端升级门槛

现有正式 API 路径不自动迁移。旧客户端能够忽略新客户端的条件写；新客户端不能阻止它。发布前核对每一个向同一目标写入的设备，先关闭同步并备份云端快照与各设备数据库，再统一升级或撤销旧客户端的写入权限。若无法确认旧写入端已停用，不让新版继续写那个旧目标；生产管理员可安排**显式切换到另一个从未被旧客户端使用的新 JSON 路径**：先在已核对完整记录和待办删除标记的新版设备上建立目标，验证后再改其他新版设备。保留旧路径作备份，不自动导入、不自动回切；需要回滚时保留新快照并停止写入，不能把旧快照当最新数据。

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

无需启动真实桌面即可复验主窗口恢复和计时器错误提示：准备 staging 前端构建输出，再执行
`node scripts/check-focus-restore-headless.mjs app/dist-staging`（需 Chrome；可用 `CHROME_BIN` 指定 Chromium）。
浏览器使用临时配置和模拟桌面桥接；真实 SQLite 故障由 Rust 测试覆盖。验证原生 Tauri/WebKit 时可运行
`bash scripts/check-focus-restore-native.sh`（需 Mutter、dbus-run-session、允许创建网络命名空间的 Linux、已缓存的 Rust 依赖）。它只编译并运行隔离的 staging 测试包，不启动个人桌面窗口，不连接 Dropbox，不启用摄像头。X11 全局输入和真实录制能力仍需专用测试设备。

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

4. GitHub Actions 验证版本源一致、标签是 annotated tag 且提交属于 `origin/main`，然后从该提交构建安装包。发布作业通过仓库的 GitHub Actions 发布正式 Release，因此只对已完成验收的提交推送正式标签。
5. 工作流只在测试、实际安装包构建、校验及版本说明非空后发布；Release 正文使用该版本的 `CHANGELOG.md` 小节。成功后核对 tag 指向、正式状态、四个资产与校验摘要。不完整发布先检查同次 workflow 的构建 artifact，不能用不同构建替代同名文件。
6. 保留最近两个旧版本及其校验和，记录上线后 24–48 小时内发现的问题。可用 `gpg --armor --detach-sign SHA256SUMS` 单独签名；签名私钥应保存在安全密钥库，本文不要求或生成签名私钥。

正式发布包含以下 Linux x86-64 文件：

- `LuminaDesk_<version>_amd64.deb`
- `LuminaDesk_<version>_amd64.AppImage`
- `SHA256SUMS`
- `latest.json`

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
