# WebKitWebProcess 崩溃分析

> 时间：2026-12-06 13:31  
> 组件：`WebKitWebProcess`（WebKitGTK 2.52.6）  
> 结论：**调试包被强制结束/重建时的 GPU 资源拆除崩溃，不是计时或 SQLite 逻辑崩溃。**

## 现象

Ubuntu Apport 弹出：

```text
WebKitWebProcess 意外停止
Package: libwebkit2gtk-4.1-0 2.52.6-0ubuntu0.26.04.2
CrashCounter: 1
```

同时 `/tmp` 生成 4.9GB core，占满 7.5GB tmpfs 的 80%，导致后续命令写入失败。

## 证据

Apport 报告：

```text
Date: Sun Dec 6 13:31:16 2026
Signal: 6 (SIGABRT)
ProcCmdline: .../WebKitWebProcess 4 32
ProcCwd: .../luminadesk/src-tauri
```

- `ProcCwd` 是 **debug 构建目录**，不是安装后的 `/usr/bin/luminadesk`。
- 崩溃时间与调试进程被 `kill`、重新 `cargo build` 的同一秒重合。
- core 的映射中包含 `anon_inode:i915.gem`，属于 Intel i915 GPU 缓冲。
- core 被 tmpfs 截断，gdb 无法恢复有效栈，但 SIGABRT 发生在 WebKit 子进程退出阶段。

## 处理

1. 删除 4.9GB core 和 99MB Apport 报告，恢复 `/tmp` 空间。
2. 将调试重启改为正常关闭；不再在 WebKit 渲染期间直接 `kill -9`。
3. UI 从 2× 调整为 **1.4×**，主窗口缩到 **1500×950**，降低一次合成的像素量。
4. 重启 Apport 服务，保留系统崩溃报告能力。
5. 1.4 版重新安装后启动、开始专注、展开面板、结束复盘均未再复现。

## 没有采用的方案

曾加入：

```text
WEBKIT_DISABLE_DMABUF_RENDERER=1
```

它通常会规避 Intel DMA-BUF 崩溃，但本机实测会让 **WebKit 无障碍树变空**（`screen_observe` 无法读取按钮），影响可用性，因此已移除。

如果后续再次复现，可在启动脚本中临时加：

```bash
export WEBKIT_DISABLE_DMABUF_RENDERER=1
```

并接受无障碍树不可用的代价；或改用 `WEBKIT_DISABLE_COMPOSITING_MODE=1` 做对照。

## 当前状态

- 1.4 版 Tauri 正式包运行稳定。
- 正常关闭走 `window.close` / 托盘退出，不使用强制结束。
- 崩溃转储已清理，Apport 服务已恢复。
