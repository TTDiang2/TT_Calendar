import type { Update } from '@tauri-apps/plugin-updater'

/** 下载进度回调。`null` = 服务端没给 content-length，只能显示「正在下载」。 */
export type ProgressFn = (pct: number | null) => void

export interface InstallHooks {
  onProgress?: ProgressFn
  /** 下载完成、即将交给安装器。调用后进程随时可能被安装器结束。 */
  onInstalling?: () => void
}

/**
 * 更新安装的唯一正确顺序：**下载完 → 收掉后端 → 交给安装器**。
 *
 * 三处顺序都有理由，别随手改成 `downloadAndInstall`：
 *
 * 1. 先 `download()` 再 `install()`，不用一步到位的 `downloadAndInstall`：
 *    我们要在这两步之间插一个「杀后端」，而 `downloadAndInstall` 是黑盒。
 * 2. 杀后端必须在下载**之后**：下载要几十秒，期间用户还要看日历；万一下载失败，
 *    应用得能继续用。反过来先杀后下，一旦网络断了就只剩一个连不上后端的空壳。
 * 3. 杀后端必须在安装**之前**：NSIS 的 PREINSTALL 钩子要 `RMDir /r
 *    "$INSTDIR\backend"`，而 onedir 后端的 `current_dir` 就是这个目录。
 *    进程活着 → 目录被锁 → 删不干净 → 旧版独有文件残留 → 下一次启动
 *    把 `_internal/websockets` 当成 namespace 包 → 后端秒退。
 *    这就是 2.5.8 那次「更新完重启打不开」的完整成因。
 */
export async function downloadThenInstall(update: Update, hooks: InstallHooks = {}): Promise<void> {
  const { onProgress, onInstalling } = hooks
  let total = 0
  let got = 0

  await update.download((event) => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? 0
      onProgress?.(total ? 0 : null)
    } else if (event.event === 'Progress') {
      got += event.data.chunkLength
      onProgress?.(total ? Math.min(100, Math.round((got / total) * 100)) : null)
    } else {
      onProgress?.(100)
    }
  })

  onInstalling?.()
  await releaseBackend()
  // Windows 上安装器会接管进程并重启应用，这行之后通常走不到
  await update.install()
}

/**
 * 通知 Rust 侧结束后端进程。
 *
 * 失败不阻断：安装器自己还有一次机会（它会先结束应用进程，Job Object 随之
 * 带走后端）。这里只是把「删不掉目录」的概率提前摁掉。
 */
async function releaseBackend(): Promise<void> {
  try {
    const core = await import('@tauri-apps/api/core')
    await core.invoke('prepare_for_update')
  } catch {
    /* 非桌面环境 / 命令未注册：跳过 */
  }
}
