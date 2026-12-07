/**
 * 启动弹窗提醒更新的行为契约（2.5.9）。
 *
 * 这个弹窗的全部价值在「克制」和「顺序」——所以测试守的不是样式：
 *  1. 没有新版本 → 什么都不渲染；
 *  2. 连不上更新源 → 静默，绝不能在启动时吓人；
 *  3. 24 小时内关过同一个版本 → 不再打扰；过了 24 小时 → 再提一次；
 *  4. 非桌面环境完全不发请求；
 *  5. 点「立即更新」的顺序必须是 下载 → 收后端 → 安装。
 *     第 5 条是 2.5.8「更新完重启打不开」的根：顺序反了或漏了收后端，
 *     NSIS 删不掉 backend 目录，残留文件就把下一次启动带进 ImportError。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdatePrompt } from '../UpdatePrompt'

const checkMock = vi.hoisted(() => vi.fn())
const invokeMock = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/plugin-updater', () => ({ check: checkMock }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }))

const SNOOZE = 'tt_update_snooze'
/** 必须盖过组件的 5 秒启动延迟 */
const PAST_DELAY = 5100
const DAY = 24 * 60 * 60 * 1000

function enterDesktop() {
  ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
}

async function mountAndWait() {
  const utils = render(<UpdatePrompt />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PAST_DELAY)
  })
  return utils
}

describe('UpdatePrompt', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    checkMock.mockReset()
    invokeMock.mockReset()
    invokeMock.mockResolvedValue(true)
    enterDesktop()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('没有新版本时什么都不渲染', async () => {
    checkMock.mockResolvedValue(null)
    const { container } = await mountAndWait()
    expect(checkMock).toHaveBeenCalledTimes(1)
    expect(container.innerHTML).toBe('')
  })

  it('发现新版本时弹出对话框并显示版本号', async () => {
    checkMock.mockResolvedValue({ version: '2.5.9', body: null })
    await mountAndWait()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByText(/2\.5\.9/)).toBeTruthy()
  })

  it('更新说明会展示出来', async () => {
    checkMock.mockResolvedValue({ version: '2.5.9', body: '修复了更新后启动失败的问题' })
    await mountAndWait()
    expect(screen.getByText(/修复了更新后启动失败的问题/)).toBeTruthy()
  })

  it('24 小时内关过这个版本就不再弹', async () => {
    localStorage.setItem(SNOOZE, JSON.stringify({ version: '2.5.9', until: Date.now() + DAY }))
    checkMock.mockResolvedValue({ version: '2.5.9' })
    const { container } = await mountAndWait()
    // 仍然要检查（用户可能想升级），只是不弹
    expect(checkMock).toHaveBeenCalledTimes(1)
    expect(container.innerHTML).toBe('')
  })

  it('超过 24 小时会再提醒一次', async () => {
    localStorage.setItem(SNOOZE, JSON.stringify({ version: '2.5.9', until: Date.now() - 1000 }))
    checkMock.mockResolvedValue({ version: '2.5.9' })
    await mountAndWait()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('点「稍后提醒」后弹窗消失并记下 24 小时', async () => {
    checkMock.mockResolvedValue({ version: '2.5.9' })
    await mountAndWait()
    const later = screen.getByText(/稍后提醒|Remind me later/)
    await act(async () => {
      fireEvent.click(later)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    const saved = JSON.parse(localStorage.getItem(SNOOZE) ?? '{}') as { version?: string; until?: number }
    expect(saved.version).toBe('2.5.9')
    expect(saved.until).toBeGreaterThan(Date.now())
  })

  it('检查失败时静默，不弹任何东西', async () => {
    checkMock.mockRejectedValue(new Error('network unreachable'))
    const { container } = await mountAndWait()
    expect(container.innerHTML).toBe('')
    expect(localStorage.getItem(SNOOZE)).toBeNull()
  })

  it('非桌面环境完全不检查', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    checkMock.mockResolvedValue({ version: '2.5.9' })
    const { container } = await mountAndWait()
    expect(checkMock).not.toHaveBeenCalled()
    expect(container.innerHTML).toBe('')
  })

  it('立即更新：顺序必须是 下载 → 收后端 → 安装', async () => {
    const order: string[] = []
    const download = vi.fn(async (cb?: (e: unknown) => void) => {
      order.push('download')
      cb?.({ event: 'Started', data: { contentLength: 200 } })
      cb?.({ event: 'Progress', data: { chunkLength: 200 } })
      cb?.({ event: 'Finished', data: {} })
    })
    const install = vi.fn(async () => {
      order.push('install')
    })
    invokeMock.mockImplementation(async () => {
      order.push('prepare')
      return true
    })
    checkMock.mockResolvedValue({ version: '2.5.9', body: null, download, install })

    await mountAndWait()
    const go = screen.getByText(/立即更新|Update now/)
    await act(async () => {
      fireEvent.click(go)
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(order).toEqual(['download', 'prepare', 'install'])
    // 下载完这里就该变成「正在安装」，不是继续显示下载中
    expect(screen.getByText(/正在安装|Installing/)).toBeTruthy()
  })

  it('安装失败时给出错误并允许重试', async () => {
    const download = vi.fn(async () => {})
    const install = vi.fn(async () => {
      throw new Error('installer exited with code 1')
    })
    checkMock.mockResolvedValue({ version: '2.5.9', body: null, download, install })

    await mountAndWait()
    await act(async () => {
      fireEvent.click(screen.getByText(/立即更新|Update now/))
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(screen.getByText(/更新失败|Update failed/)).toBeTruthy()
    expect(screen.getByText(/installer exited with code 1/)).toBeTruthy()
    expect(screen.getByText(/重试|Retry/)).toBeTruthy()
  })
})
