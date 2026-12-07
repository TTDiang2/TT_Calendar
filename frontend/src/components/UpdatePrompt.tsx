/* eslint-disable no-restricted-syntax -- 更新提示只在桌面安装版出现，与 UpdateSection 同策略：文案中英并列，不为 8 种语言各写一套 */
import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Sparkles, X } from 'lucide-react'
import type { Update } from '@tauri-apps/plugin-updater'
import { activeLang } from '../i18n'
import { useToday } from '../hooks/useToday'
import { downloadThenInstall } from '../lib/update-flow'

/** 启动后先让首屏稳定下来再检查，别和首屏查询抢带宽 */
const START_DELAY_MS = 5000
/** 与 UpdateSection 一致：国内连 GitHub 时 TCP 会卡到系统默认 ~21s，5 秒一源够用 */
const SOURCE_TIMEOUT_MS = 5000
/** 关掉之后隔多久再提醒。跨天检查 + 24 小时，等于「每天提一次，直到你更新为止」。 */
const SNOOZE_MS = 24 * 60 * 60 * 1000
const SNOOZE_KEY = 'tt_update_snooze'

function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

function copy() {
  return activeLang().startsWith('zh')
    ? {
        title: '发现新版本',
        version: (v: string) => `v${v} 已发布，现在就装上吗？`,
        notes: '更新内容',
        hint: '更新会重启应用；日历、待办和插件都在用户目录，不受影响。',
        install: '立即更新',
        later: '稍后提醒',
        close: '关闭',
        downloading: (pct: number | null) => (pct == null ? '正在下载…' : `正在下载 ${pct}%`),
        installing: '正在安装，应用会自动重启…',
        failed: '更新失败，可以稍后在设置里重试。',
        retry: '重试',
      }
    : {
        title: 'Update available',
        version: (v: string) => `v${v} is out — install it now?`,
        notes: "What's new",
        hint: 'Updating restarts the app. Calendar, todos and plugins live in your user folder and are untouched.',
        install: 'Update now',
        later: 'Remind me later',
        close: 'Close',
        downloading: (pct: number | null) => (pct == null ? 'Downloading…' : `Downloading ${pct}%`),
        installing: 'Installing — the app will restart automatically…',
        failed: 'Update failed. You can retry later in Settings.',
        retry: 'Retry',
      }
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'available'; version: string; notes: string | null }
  | { kind: 'downloading'; version: string; pct: number | null }
  | { kind: 'installing'; version: string }
  | { kind: 'failed'; version: string; message: string }

function readSnooze(): { version: string; until: number } | null {
  try {
    const raw = localStorage.getItem(SNOOZE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { version?: unknown; until?: unknown }
    if (typeof parsed.version !== 'string' || typeof parsed.until !== 'number') return null
    return { version: parsed.version, until: parsed.until }
  } catch {
    return null
  }
}

/**
 * 启动即检查 + 每天再检查 + 有新版本才弹窗。
 *
 * 为什么要有这个组件：2.5.8 之前更新检查只藏在「设置 → 版本与更新」的按钮后面，
 * 用户不去翻就永远不知道有新版本——自动更新等于形同虚设。
 *
 * 检查的两个时机：
 * 1. 启动 5 秒后（首屏先稳定，不和首屏查询抢带宽）；
 * 2. `useToday()` 跨过零点时。日历本来就常驻不关，只查一次等于永远只查启动那天。
 *
 * 克制原则：没有新版本不弹、连不上不弹、关掉的版本 24 小时内不再弹。
 */
export function UpdatePrompt() {
  // 跨天时 today 变化 → effect 重跑 → 补一次检查（不用自己算定时器）
  const today = useToday()
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  // Update 持有 Rust 侧资源句柄，不能塞进 state（重渲染会丢引用）
  const updateRef = useRef<Update | null>(null)
  // 下载/安装途中跨天，别让新一轮检查把进度冲掉
  const phaseRef = useRef<Phase>(phase)
  phaseRef.current = phase

  useEffect(() => {
    if (!isDesktop()) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const current = phaseRef.current.kind
      if (current === 'downloading' || current === 'installing') return
      try {
        const { check } = await import('@tauri-apps/plugin-updater')
        const found = await check({ timeout: SOURCE_TIMEOUT_MS })
        if (cancelled || !found) return
        updateRef.current = found
        // 24 小时内已经关过这个版本就不再打扰；过了期就再提一次
        const snooze = readSnooze()
        if (snooze && snooze.version === found.version && Date.now() < snooze.until) return
        setPhase({ kind: 'available', version: found.version, notes: found.body?.trim() || null })
      } catch {
        // 静默：国内连 GitHub 不通是常态，启动时不该吓用户
      }
    }, START_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [today])

  if (phase.kind === 'idle') return null

  const c = copy()
  const version = phase.version
  const busy = phase.kind === 'downloading' || phase.kind === 'installing'

  const install = async () => {
    const update = updateRef.current
    if (!update) return
    setPhase({ kind: 'downloading', version, pct: null })
    try {
      await downloadThenInstall(update, {
        onProgress: (pct) => setPhase({ kind: 'downloading', version, pct }),
        onInstalling: () => setPhase({ kind: 'installing', version }),
      })
      // 走得到这里说明安装器没接管（非 Windows / 装完没重启）
      setPhase({ kind: 'installing', version })
    } catch (e) {
      setPhase({ kind: 'failed', version, message: e instanceof Error ? e.message : String(e) })
    }
  }

  const snooze = () => {
    try {
      localStorage.setItem(SNOOZE_KEY, JSON.stringify({ version, until: Date.now() + SNOOZE_MS }))
    } catch {
      /* 隐私模式下 localStorage 不可用：下次启动会再提示，无伤 */
    }
    setPhase({ kind: 'idle' })
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tt-update-title"
    >
      <div className="w-[440px] max-w-full overflow-hidden rounded-2xl border border-amber-100 bg-white shadow-2xl">
        <div className="flex items-start gap-3 px-5 pt-5">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
            <Sparkles size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="tt-update-title" className="text-base font-semibold cal-ink">
              {c.title}
            </h2>
            <p className="mt-0.5 text-xs cal-muted">{c.version(version)}</p>
          </div>
          {!busy && (
            <button
              onClick={snooze}
              aria-label={c.close}
              title={c.close}
              className="-mr-1 -mt-1 rounded-md p-1 text-amber-600/70 transition-colors hover:bg-amber-50 hover:text-amber-700"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {phase.kind === 'available' && phase.notes && (
          <div className="mt-3 px-5">
            <div className="mb-1 text-[11px] font-medium text-amber-700/80">{c.notes}</div>
            <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-gray-50 p-2.5 text-[11px] leading-relaxed cal-muted">
              {phase.notes}
            </div>
          </div>
        )}

        <div className="px-5 pt-3">
          {phase.kind === 'available' && <p className="text-[11px] leading-relaxed cal-muted">{c.hint}</p>}

          {phase.kind === 'downloading' && (
            <div>
              <div className="flex items-center gap-1.5 text-xs text-amber-700">
                <Loader2 size={12} className="animate-spin" />
                {c.downloading(phase.pct)}
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-amber-100">
                <div
                  className="h-full rounded-full bg-amber-500 transition-[width] duration-300"
                  style={{ width: `${phase.pct ?? 8}%` }}
                />
              </div>
            </div>
          )}

          {phase.kind === 'installing' && (
            <div className="flex items-center gap-1.5 text-xs text-amber-700">
              <Loader2 size={12} className="animate-spin" />
              {c.installing}
            </div>
          )}

          {phase.kind === 'failed' && (
            <div className="rounded-lg bg-red-50 px-2.5 py-2 text-[11px] text-red-600">
              <div>{c.failed}</div>
              <div className="mt-0.5 break-all text-[10px] text-red-400">{phase.message}</div>
            </div>
          )}
        </div>

        {!busy && (
          <div className="mt-4 flex justify-end gap-2 border-t border-amber-50 px-5 py-3">
            <button
              onClick={snooze}
              className="rounded-lg px-3 py-1.5 text-sm cal-muted transition-colors hover:bg-gray-100"
            >
              {phase.kind === 'failed' ? c.close : c.later}
            </button>
            <button
              onClick={install}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-amber-600"
            >
              <Download size={13} />
              {phase.kind === 'failed' ? c.retry : c.install}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
