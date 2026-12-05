# 开发环境与 Tauri 迁移状态

> 更新：2026-12-05

## 已安装

| 工具 | 版本 | 位置 |
| --- | --- | --- |
| Rust | 1.100.1 | `~/.cargo/bin/rustc` |
| Cargo | 1.100.1 | `~/.cargo/bin/cargo` |
| Tauri CLI | 2.13.0（`cargo-tauri`） | `~/.cargo/bin/cargo-tauri` |
| Node.js | 22.23.5 | 系统 |
| pnpm | 12.15.0 | 系统 |
| Electron | 33.4.11 | `desktop/node_modules` |

验证：

```bash
~/.cargo/bin/cargo tauri --version
# tauri-cli 2.13.0
```

## 仍缺少

`cargo tauri info` 报告：

- `webkit2gtk-4.1` 开发头文件：未安装
- `rsvg2` 开发包：未安装
- 运行 Tauri 构建还需要 `libayatana-appindicator3-dev`、`patchelf` 等

因此 **Tauri 工程还不能在本机直接编译**。Electron MVP 1.1 仍是当前可运行/可打包的正式候选。

## 为什么没有自动装上

- 宿主 `sudo` 需要交互式密码，当前会话无法非交互安装 apt 包。
- 尝试用 Docker 构建 Ubuntu 工具链时，Docker Hub registry 连接超时；改用本地镜像后 apt update 也长时间无响应。
- 已在 `~/.cargo` 安装 Rust/Tauri CLI，这部分不依赖 root。

## 解除阻塞

在有 root 权限的同一台机器上执行：

```bash
sudo apt update
sudo apt install -y \
  libwebkit2gtk-4.1-dev \
  libjavascriptcoregtk-4.1-dev \
  libgtk-3-dev \
  librsvg2-dev \
  libayatana-appindicator3-dev \
  patchelf
```

然后：

```bash
cd luminadesk
~/.cargo/bin/cargo tauri --version
```

即可开始 Tauri 壳迁移。迁移目标：

- 原生毛玻璃 / 无边框窗口
- 包体从 Electron 的约 112MB 降到 < 15MB（依赖系统 WebKit）
- 权限引导与代码签名

## 当前建议

1. 保留 Electron MVP 1.1 作为可用版本。
2. 在具备 root 的构建机安装上述依赖后，创建 `src-tauri`。
3. 用 Rust 重写遥测/SQLite/窗口控制，前端复用 `app/`。
