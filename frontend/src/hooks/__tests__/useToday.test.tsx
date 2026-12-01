import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useToday } from '../useToday'

/** 把「现在」钉在某个本地时刻，不涉及 UTC。 */
function setNow(y: number, m: number, d: number, hh = 0, mm = 0, ss = 0) {
  vi.setSystemTime(new Date(y, m - 1, d, hh, mm, ss))
}

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    value,
    configurable: true,
  })
}

describe('useToday：跨天心跳', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setVisibility('visible')
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('挂载时返回当天日期', () => {
    setNow(2026, 12, 1, 10, 0, 0)
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe('2026-12-01')
  })

  it('跨过零点后自动翻成新的一天', () => {
    setNow(2026, 12, 1, 23, 59, 50)
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe('2026-12-01')

    // 推进 11 秒：fake timers 同时推进 Date，穿过零点
    act(() => {
      vi.advanceTimersByTime(11_000)
    })
    expect(result.current).toBe('2026-12-02')
  })

  it('跨月也能翻：月末直接进下个月 1 号', () => {
    setNow(2026, 12, 31, 23, 59, 55)
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe('2026-12-31')

    act(() => {
      vi.advanceTimersByTime(6_000)
    })
    expect(result.current).toBe('2027-01-01')
  })

  it('零点定时器没赶上（休眠/改时钟）时，30s 轮询兜底', () => {
    setNow(2026, 12, 1, 10, 0, 0)
    const { result } = renderHook(() => useToday())

    // 模拟「系统时钟被直接跳到第二天」：不经过零点那一跳，只推进时间。
    // 真实场景里 setTimeout 会因休眠而错过触发点，靠间隔轮询补上。
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 1))
      vi.advanceTimersByTime(30_000)
    })
    expect(result.current).toBe('2026-12-02')
  })

  it('窗口隐藏时不跑定时器，切回可见立刻纠偏', () => {
    setNow(2026, 12, 1, 10, 0, 0)
    setVisibility('hidden')
    const { result } = renderHook(() => useToday())
    expect(result.current).toBe('2026-12-01')

    // 隐藏状态下时间走了一整天，但定时器是拆掉的，不该有任何更新
    act(() => {
      vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0))
      vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    })
    expect(result.current).toBe('2026-12-01')

    // 切回可见：不必等一轮轮询，立刻拿到正确日期
    act(() => {
      setVisibility('visible')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(result.current).toBe('2026-12-02')
  })

  it('同一天内反复检查不产生新值（避免无意义重渲染）', () => {
    setNow(2026, 12, 1, 10, 0, 0)
    const { result } = renderHook(() => useToday())
    const first = result.current

    act(() => {
      vi.advanceTimersByTime(5 * 60_000)
    })
    // 值相等 ⇒ React 用 Object.is 判定后直接 bail out，引用都不变
    expect(result.current).toBe(first)
  })
})
