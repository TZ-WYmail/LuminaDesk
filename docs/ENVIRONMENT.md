# 开发环境与 Tauri 状态

> 更新：2026-12-05  
> 状态：**Tauri 构建环境已就绪**

## 已安装

| 工具/库 | 版本 |
| --- | --- |
| Rust | 1.100.1 |
| Cargo | 1.100.1 |
| Tauri CLI | 2.13.0（`cargo tauri`） |
| Node.js | 22.23.5 |
| pnpm | 12.15.0 |
| WebKitGTK | 2.52.6（运行时 + 开发头文件） |
| JavaScriptCoreGTK | 2.52.6 dev |
| GTK3 | 3.24.52 dev |
| librsvg2 | 2.61.3 dev |
| libayatana-appindicator3 | 0.5.94 dev |
| patchelf | 0.18.0 |
| xdotool / libxdo / libxtst | 已安装 |

验证：

```bash
cd /home/tz-legion/桌面/project/LuminaDesk
~/.cargo/bin/cargo tauri info
```

关键输出：

```text
✔ webkit2gtk-4.1: 2.52.6
✔ rsvg2: 2.61.3
✔ rustc: 1.100.1
tauri-cli 2.13.0
```

## Tauri 构建

```bash
cd app && pnpm build
cd ../src-tauri
cargo tauri build --bundles deb
```

产物：

```text
src-tauri/target/release/bundle/deb/LuminaDesk_1.1.0_amd64.deb  5.08 MiB
src-tauri/target/release/luminadesk                             13 MB
```

安装后约 12.9 MB，满足 < 15MB 目标。详见 `docs/TAURI_MIGRATION.md`。

## 备注

- 宿主仍使用 Wayland；Tauri 启动时设置 `GDK_BACKEND=x11`，与 `rdev` X11 钩子保持一致。
- 系统 WebKitGTK 是 Tauri 运行依赖，不随 `.deb` 打包；AppImage 会打包，体积约 87MB。
- Electron 1.1 保留为回退版本，产物在 `desktop/release/`。
