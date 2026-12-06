# LuminaDesk 远程发布与环境隔离手册

> 适用版本：1.1.0  
> 适用项目：Tauri 主版本 + Electron 回退版  
> 目标：一个人也能安全地管理远程仓库、发布包、测试环境和生产环境

---

## 0. 先记住这五条

1. **Git 只存源码，不存安装包。** `.deb`、`.AppImage`、`.dmg` 一律上传到 GitHub Releases。
2. **版本号只认 SemVer。** `1.1.0` 是版本，`v1.1.0` 是 Git 标签；标签一旦发布不再移动。
3. **测试环境和生产环境必须使用不同的 App ID、数据目录和数据库。**
4. **生产包只能从打了 tag 的 commit 构建。** 不从工作区直接发布。
5. **发布包必须带 SHA256 校验文件；坏包用新补丁版本替换，不覆盖旧包。**

---

## 1. 当前项目基线

| 项目 | 当前值 |
| --- | --- |
| 产品名 | 澄镜专注 / LuminaDesk |
| 仓库目录 | `luminadesk/` |
| Tauri 版本 | 1.1.0 |
| Electron 版本 | 1.1.0 |
| Tauri identifier | `com.luminadesk.desktop` |
| Electron appId | `com.luminadesk.desktop` |
| 数据目录 | `~/.config/LuminaDesk` |
| 数据库 | `luminadesk.sqlite` |
| Tauri 产物 | `src-tauri/target/release/bundle/{deb,appimage}` |
| Electron 产物 | `desktop/release/LuminaDesk-1.1.0-x86_64.AppImage` |
| CI | 暂无 |
| Git remote | 暂无 |

当前已经有几个需要先解决的问题：

- 版本号在 4 个文件里重复：`app/package.json`、`desktop/package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`
- 数据目录写死为 `LuminaDesk`，测试版会污染生产数据
- Tauri 和 Electron 共用同一个 appId，两个环境不能同时安装/运行
- 没有 staging 配置、没有 CI、`.gitignore` 还不完整
- `app/package.json` 仍叫 `luminadesk-prototype`，正式仓库建议改成正式包名

---

## 2. 远程仓库初始化

在 GitHub（或 Gitee）新建空仓库，建议：

```text
Repository name: luminadesk
Description: 澄镜专注 · LuminaDesk — local-first desktop focus companion
Visibility: Private（稳定后再 Public）
Initialize: 不要勾选 README / .gitignore / License
```

本地首次推送：

```bash
cd /home/tz-legion/桌面/project/luminadesk

git branch -M main
git remote add origin git@github.com:<你的用户名>/luminadesk.git
git push -u origin main
```

建议开启：

- `main` 分支保护：禁止 force push，禁止直接删除
- 至少要求 1 个 PR review（个人项目可以用自己 review 自己，但保留记录）
- Tag 保护：禁止移动/删除已发布 tag
- GitHub Environments：`staging`、`production`

### `.gitignore` 建议补齐

当前 `.gitignore` 只有基础项，建议增加：

```gitignore
# dependencies / build
node_modules/
dist/
src-tauri/target/
src-tauri/gen/
desktop/release/

# local env / secrets
.env
.env.*
!.env.example
*.key
*.pem
*.p12
*.sig

# release artifacts
*.deb
*.AppImage
*.rpm
*.dmg
*.exe
*.msi
*.zip
SHA256SUMS

# local data
*.sqlite
*.sqlite-journal
*.log
```

---

## 3. 分支模型：Trunk + 短分支

个人项目不需要复杂的 Git Flow，使用：

```text
main                稳定分支，只接受 PR
feat/<topic>        功能分支
fix/<topic>         修复分支
release/x.y.z       可选，发布前冻结用
```

规则：

- `main` 始终可构建
- 功能分支不超过 3~5 天，避免长期分叉
- 合并前跑：TypeScript 检查、前端构建、Rust `cargo check`
- 发布只从 `main` 上的 tag 构建

提交信息建议使用 Conventional Commits：

```text
feat: add staging data directory
fix: restore tray after close
chore(release): 1.2.0
docs: update release manual
```

这样以后可以自动生成 changelog。

---

## 4. 版本号规范

### 4.1 SemVer

```text
MAJOR.MINOR.PATCH
1.1.0
```

- **MAJOR**：不兼容的数据格式/配置/接口变化
- **MINOR**：新增功能，兼容旧数据
- **PATCH**：修复 bug，不改变行为
- 预发布：`1.2.0-beta.1`
- 构建元数据：`1.2.0+20261206`（只用于内部标识，不参与排序）

### 4.2 当前版本源

必须同时更新：

```text
app/package.json          "version"
desktop/package.json      "version"
src-tauri/Cargo.toml      version
src-tauri/tauri.conf.json version
```

### 4.3 建议：一个命令同步版本

在项目根目录创建 `scripts/set-version.mjs`：

```js
import fs from "node:fs";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version ?? "")) {
  console.error("usage: node scripts/set-version.mjs 1.2.0");
  process.exit(1);
}

function updateJson(path) {
  const data = JSON.parse(fs.readFileSync(path, "utf8"));
  data.version = version;
  fs.writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
}

updateJson("app/package.json");
updateJson("desktop/package.json");

const tauriPath = "src-tauri/tauri.conf.json";
const tauri = JSON.parse(fs.readFileSync(tauriPath, "utf8"));
tauri.version = version;
fs.writeFileSync(tauriPath, JSON.stringify(tauri, null, 2) + "\n");

const cargoPath = "src-tauri/Cargo.toml";
const cargo = fs
  .readFileSync(cargoPath, "utf8")
  .replace(/^version = ".*"$/m, `version = "${version}"`);
fs.writeFileSync(cargoPath, cargo);
```

使用：

```bash
node scripts/set-version.mjs 1.2.0
cargo check --manifest-path src-tauri/Cargo.toml
git add -A
git commit -m "chore(release): 1.2.0"
```

> 注意：`Cargo.lock` 也会随之变化，必须一起提交。

### 4.4 Tag 规范

```bash
git tag -a v1.2.0 -m "LuminaDesk 1.2.0"
git push origin main v1.2.0
```

- 正式版：`v1.2.0`
- 测试版：`v1.2.0-beta.1`
- **不要**使用 `v1.2`、`release-1.2`、`latest` 作为版本 tag
- **不要**移动已经上传发布包的 tag
- 发布包名字必须包含版本号：`LuminaDesk_1.2.0_amd64.deb`

### 4.5 预发布版本的 Debian 细节

Debian 版本排序中 `~` 表示“早于”。如果 CI 同时产出 deb 和 AppImage，建议：

```text
产品版本：1.2.0-beta.1
deb 版本：1.2.0~beta.1
Git tag：v1.2.0-beta.1
```

如果不想处理这个差异，测试阶段可以只发 AppImage；正式版再发 deb。

---

## 5. 环境隔离：dev / staging / production

### 5.1 三个环境必须不同

| 维度 | development | staging | production |
| --- | --- | --- | --- |
| 用途 | 本地开发/评审 | 发布前验收 | 真实用户 |
| 启动方式 | `pnpm dev` / `electron .` | 独立 AppImage（推荐） | 正式安装包 |
| 产品名 | LuminaDesk Dev | LuminaDesk Staging | LuminaDesk |
| Tauri identifier | `com.luminadesk.desktop.dev` | `com.luminadesk.desktop.staging` | `com.luminadesk.desktop` |
| Electron appId | `com.luminadesk.desktop.dev` | `com.luminadesk.desktop.staging` | `com.luminadesk.desktop` |
| 数据目录 | `~/.config/LuminaDesk-Dev` | `~/.config/LuminaDesk-Staging` | `~/.config/LuminaDesk` |
| 数据库 | `luminadesk-dev.sqlite` | `luminadesk-staging.sqlite` | `luminadesk.sqlite` |
| 默认数据 | 可 mock | 匿名测试数据 | 真实数据 |
| 发布通道 | 无 | beta / internal | stable |
| 升级策略 | 手动 | 手动/自动内测 | 正式 |

**关键原则：staging 和 production 必须能同时运行、互不读写对方数据。**

> Tauri 的 deb 包默认都安装 `/usr/bin/luminadesk`，staging 和 production 两个 deb 会互相覆盖，不能同时安装。  
> 因此 **staging 推荐只发 AppImage**；如果必须发 deb，需要给 staging 单独编译一个 binary 名（例如 `luminadesk-staging`），成本更高，本项目暂不采用。

### 5.2 当前代码需要补的第一件事：环境变量

目前 `src-tauri/src/main.rs` 的 `lumina_data_dir()` 写死：

```rust
PathBuf::from(home).join(".config").join("LuminaDesk")
```

建议改为：

```rust
fn lumina_env() -> &'static str {
    option_env!("LUMINA_ENV").unwrap_or(if cfg!(debug_assertions) {
        "development"
    } else {
        "production"
    })
}

fn lumina_data_dir() -> PathBuf {
    let folder = match lumina_env() {
        "development" => "LuminaDesk-Dev",
        "staging" => "LuminaDesk-Staging",
        _ => "LuminaDesk",
    };
    if let Some(config) = std::env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(config).join(folder);
    }
    if let Some(home) = std::env::var_os("HOME") {
        return PathBuf::from(home).join(".config").join(folder);
    }
    PathBuf::from(folder)
}
```

数据库文件名也应按环境变化：

```rust
let db_name = match lumina_env() {
    "development" => "luminadesk-dev.sqlite",
    "staging" => "luminadesk-staging.sqlite",
    _ => "luminadesk.sqlite",
};
```

构建 staging 时：

```bash
cd src-tauri
LUMINA_ENV=staging cargo tauri build --config tauri.staging.conf.json --bundles appimage
```

> 注意：`option_env!` 是编译期变量，必须在 `cargo build` 时传入；运行期设置无效。

### 5.3 Tauri staging 配置

在 `src-tauri/` 下新增 `tauri.staging.conf.json`：

```json
{
  "productName": "LuminaDesk Staging",
  "identifier": "com.luminadesk.desktop.staging",
  "bundle": {
    "shortDescription": "LuminaDesk staging build",
    "longDescription": "LuminaDesk staging build for QA only."
  }
}
```

构建：

```bash
cd src-tauri
LUMINA_ENV=staging cargo tauri build \
  --config tauri.staging.conf.json \
  --bundles appimage
```

产物会带 `Staging` 名称，以 AppImage 形式能和正式版同时运行。

### 5.4 前端环境

在 `app/` 下增加：

```text
.env.development
.env.staging
.env.production
```

`.env.staging`：

```dotenv
VITE_APP_ENV=staging
VITE_APP_LABEL=Staging
```

`.env.production`：

```dotenv
VITE_APP_ENV=production
VITE_APP_LABEL=
```

`app/package.json` 增加脚本：

```json
{
  "scripts": {
    "build": "tsc --noEmit && vite build",
    "build:staging": "tsc --noEmit && vite build --mode staging",
    "build:prod": "tsc --noEmit && vite build --mode production"
  }
}
```

App 里可以读取：

```ts
const appEnv = import.meta.env.VITE_APP_ENV ?? "development";
```

staging 界面建议显示一个明显的 `STAGING` 徽标，避免误把测试包当正式包。

### 5.5 Electron staging

Electron 需要在 `desktop/main.cjs` 里设置独立 userData：

```js
const env =
  process.env.LUMINA_ENV ||
  (app.isPackaged ? "production" : "development");

const folder =
  env === "staging"
    ? "LuminaDesk-Staging"
    : env === "development"
      ? "LuminaDesk-Dev"
      : "LuminaDesk";

app.setPath(
  "userData",
  path.join(app.getPath("appData"), folder),
);
```

在 `desktop/package.json` 里增加 staging 构建：

```json
{
  "scripts": {
    "dist:staging": "LUMINA_ENV=staging electron-builder --linux AppImage --config electron-builder.staging.yml --publish never"
  }
}
```

`desktop/electron-builder.staging.yml`：

```yaml
appId: com.luminadesk.desktop.staging
productName: LuminaDesk Staging
artifactName: LuminaDesk-Staging-${version}-${arch}.${ext}
```

### 5.6 测试数据规则

- staging 只能使用**匿名/合成数据**
- 不允许把 `~/.config/LuminaDesk/luminadesk.sqlite` 直接复制到 staging 后对外演示
- 需要复现真实数据时：先复制，再删除可识别内容，并只在本机使用
- 每次 staging 验收前可以清空：

```bash
rm -rf ~/.config/LuminaDesk-Staging
```

- 生产环境升级前必须备份：

```bash
cp ~/.config/LuminaDesk/luminadesk.sqlite \
   ~/.config/LuminaDesk/luminadesk.sqlite.bak-$(date +%F)
```

---

## 6. 构建与产物管理

### 6.1 构建前检查

```bash
node -v        # 22.x
pnpm -v
rustc -V
cargo -V
```

### 6.2 Tauri 正式包

```bash
cd /home/tz-legion/桌面/project/luminadesk

# 1. 构建前端
pnpm --dir app install --frozen-lockfile
pnpm --dir app build

# 2. 构建 Tauri
cd src-tauri
cargo tauri build --bundles deb,appimage
```

产物：

```text
src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb
src-tauri/target/release/bundle/appimage/LuminaDesk_1.1.0_amd64.AppImage
```

### 6.3 Electron 回退包

```bash
cd desktop
pnpm install --frozen-lockfile
pnpm dist:linux
```

产物：

```text
desktop/release/LuminaDesk-1.1.0-x86_64.AppImage
```

### 6.4 产物命名

统一规则：

```text
LuminaDesk_<version>_amd64.deb
LuminaDesk_<version>_amd64.AppImage
LuminaDesk-Staging_<version>_amd64.AppImage
```

不要使用：

```text
latest.deb
final.AppImage
new-new.deb
```

### 6.5 校验和

每次发布前生成：

```bash
cd src-tauri/target/release/bundle
sha256sum deb/*.deb appimage/*.AppImage > SHA256SUMS
sha256sum -c SHA256SUMS
```

把 `SHA256SUMS` 和安装包一起上传到 Release。

### 6.6 签名（建议）

- Tauri 自带 updater 签名时，私钥只能放在 GitHub Secrets / 本地密钥库
- 不启用自动更新时，至少给 `SHA256SUMS` 做 GPG 签名：

```bash
gpg --armor --detach-sign SHA256SUMS
```

- 签名私钥绝不提交到仓库
- `.gitignore` 必须包含 `*.key`、`*.pem`、`*.sig`

---

## 7. CI：GitHub Actions

### 7.1 需要准备的 Secrets

| Secret | 用途 |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Tauri updater 私钥（如启用） |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥口令 |
| `GPG_PRIVATE_KEY` | 可选，签校验和 |
| `GPG_PASSPHRASE` | 可选 |

GitHub Environments：

- `staging`：不需要人工审批
- `production`：建议开启 Required reviewers

### 7.2 最小发布 workflow

创建 `.github/workflows/release.yml`：

```yaml
name: release

on:
  push:
    tags:
      - "v*"

permissions:
  contents: write

jobs:
  linux:
    runs-on: ubuntu-24.04
    environment: production

    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v4
        with:
          version: 9

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
          cache-dependency-path: app/pnpm-lock.yaml

      - uses: dtolnay/rust-toolchain@stable
        with:
          toolchain: stable

      - name: Install Linux dependencies
        run: |
          sudo apt-get update
          sudo apt-get install -y \
            libwebkit2gtk-4.1-dev \
            libayatana-appindicator3-dev \
            librsvg2-dev \
            patchelf

      - name: Build frontend
        run: |
          pnpm --dir app install --frozen-lockfile
          pnpm --dir app build

      - name: Build Tauri
        run: |
          cargo install tauri-cli --version "^2" --locked
          cd src-tauri
          cargo tauri build --bundles deb,appimage

      - name: Build Electron fallback
        run: |
          cd desktop
          pnpm install --frozen-lockfile
          pnpm dist:linux

      - name: Checksums and collect artifacts
        run: |
          cd "$GITHUB_WORKSPACE"
          cp src-tauri/target/release/bundle/deb/*.deb .
          cp src-tauri/target/release/bundle/appimage/*.AppImage .
          cp desktop/release/*.AppImage .
          sha256sum *.deb *.AppImage > SHA256SUMS

      - name: Create draft release
        uses: softprops/action-gh-release@v2
        with:
          draft: true
          files: |
            *.deb
            *.AppImage
            SHA256SUMS
```

> 第一次建议先手动跑一次同版本构建，确认路径和依赖无误，再把 workflow 用于正式发布。

### 7.3 staging build

staging 不需要 GitHub Release，上传 workflow artifact 即可：

```yaml
name: staging

on:
  workflow_dispatch:
  push:
    branches: [main]

jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      # checkout / node / rust / deps 同上
      - name: Build staging
        run: |
          pnpm --dir app install --frozen-lockfile
          pnpm --dir app build:staging
          cd src-tauri
          LUMINA_ENV=staging cargo tauri build \
            --config tauri.staging.conf.json \
            --bundles appimage
      - uses: actions/upload-artifact@v4
        with:
          name: lumina-staging
          path: src-tauri/target/release/bundle/**/*
```

---

## 8. 正式发布流程

### 8.1 发布前

- [ ] `main` 是绿的，`cargo check` 通过
- [ ] 版本号已统一
- [ ] `CHANGELOG.md` 已更新
- [ ] staging 包已安装并完成验收
- [ ] 生产数据已备份
- [ ] 没有把 `.env`、密钥、数据库提交进 Git

### 8.2 验收清单

- [ ] 空库启动正常
- [ ] 开始/暂停/结束专注正常
- [ ] 计时条置顶、展开面板、收起正常
- [ ] 主界面右上角玻璃卡片位置正确
- [ ] 关闭主窗口后托盘可恢复
- [ ] 结束专注后写入 SQLite
- [ ] 热力图/今日轨迹/复盘有数据
- [ ] 退出重开数据仍在
- [ ] staging 数据目录和生产目录完全分离
- [ ] 键盘/鼠标遥测不读取字符
- [ ] WebKit 无崩溃；无 core dump 增长

### 8.3 发布

```bash
# 1. 更新版本
node scripts/set-version.mjs 1.2.0

# 2. 更新 CHANGELOG
git add -A
git commit -m "chore(release): 1.2.0"

# 3. 打 tag
git tag -a v1.2.0 -m "LuminaDesk 1.2.0"
git push origin main
git push origin v1.2.0

# 4. CI 构建 draft release
# 5. 下载产物，校验
sha256sum -c SHA256SUMS

# 6. 在 GitHub 上发布 Release
```

### 8.4 发布后

- 保留上两个版本的安装包和校验和
- 观察 24~48 小时
- 记录升级/回滚情况
- 需要修复时递增 PATCH，不覆盖旧包

---

## 9. 回滚策略

### 9.1 应用回滚

- 不删除旧 Release
- 不移动旧 tag
- 在 GitHub 上把旧版本标记为 “Latest” 或发布公告
- 新版本有严重问题时，发布 `1.2.1` 修复，而不是重发 `1.2.0`

### 9.2 数据回滚

- 升级前备份 SQLite
- 数据库 schema 使用 `PRAGMA user_version`
- 迁移只前进；如果必须回退，用备份恢复
- 不允许新版本静默删除旧数据

### 9.3 构建回滚

- 旧产物保留在 Release
- 不覆盖同名文件
- 如果 CI 构建环境坏了，用同一 tag 在新环境重建并比对 SHA256；如果不同，说明构建不可复现，需要排查

---

## 10. 发布包版本控制速查

| 事情 | 正确做法 | 错误做法 |
| --- | --- | --- |
| 安装包存放 | GitHub Releases | 提交到 Git |
| 版本标识 | `v1.2.0` annotated tag | `latest`、`new` |
| 版本号 | SemVer，四处同步 | 只改 package.json |
| 预发布 | `1.2.0-beta.1` | 直接覆盖正式包 |
| 校验 | `SHA256SUMS` | 只给网盘链接 |
| 回滚 | 新 PATCH 或旧 Release | 移动 tag |
| 测试/生产 | 不同 appId + 数据目录 | 共用 `~/.config/LuminaDesk` |
| 构建来源 | tag commit | 工作区未提交代码 |
| 密钥 | GitHub Secrets | 提交 `.env` |

---

## 11. 本项目落地顺序

建议按这个顺序做，不要一次全上：

1. **补环境变量与数据目录隔离**（Rust + Electron）
2. **加 `tauri.staging.conf.json` 和 staging 数据目录**
3. **加版本同步脚本**，消灭四处手改
4. **补 `.gitignore`、`CHANGELOG.md`、`LICENSE`**
5. **建远程仓库，保护 main**
6. **加 staging workflow，先只出 artifact**
7. **加 production tag workflow，先手动触发一次**
8. **正式发布 `v1.1.0`，验证升级/回滚**

---

## 12. 发布记录模板

```markdown
# LuminaDesk v1.2.0

发布日期：2026-12-06
Git tag：v1.2.0
构建 commit：<sha>

## 新增
- ...

## 修复
- ...

## 数据/兼容性
- 数据库 schema：v3
- 是否兼容 1.1.x：是/否
- 升级前备份：是

## 产物
- LuminaDesk_1.2.0_amd64.deb
- LuminaDesk_1.2.0_amd64.AppImage
- SHA256SUMS

## 已知问题
- ...
```

---

## 13. 一页命令卡

```bash
# 远程
git remote add origin git@github.com:<you>/luminadesk.git
git push -u origin main

# 版本
node scripts/set-version.mjs 1.2.0

# staging
pnpm --dir app build:staging
cd src-tauri
LUMINA_ENV=staging cargo tauri build \
  --config tauri.staging.conf.json \
  --bundles appimage

# 生产
pnpm --dir app build
cd src-tauri
cargo tauri build --bundles deb,appimage

# 校验
cd src-tauri/target/release/bundle
sha256sum deb/*.deb appimage/*.AppImage > SHA256SUMS
sha256sum -c SHA256SUMS

# 发布
git tag -a v1.2.0 -m "LuminaDesk 1.2.0"
git push origin main v1.2.0
```
