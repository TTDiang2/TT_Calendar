import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { useDayRollover } from '../useDayRollover'
import type { ViewMode } from '../../types'

type Setter<T> = (v: T | ((prev: T) => T)) => void

function makeHarness(initial: { today: string; mode?: ViewMode; monthKey?: string; selected?: string | null }) {
  const setMonthKey = vi.fn<Setter<string>>()
  const setSelectedDate = vi.fn<Setter<string | null>>()
  const invalidateQueries = vi.fn().mockResolvedValue(undefined)
  const qc = { invalidateQueries } as unknown as QueryClient

  const props = {
    today: initial.today,
    mode: initial.mode ?? ('month' as ViewMode),
    setMonthKey,
    setSelectedDate,
    qc,
  }

  const { rerender, unmount } = renderHook((p: typeof props) => useDayRollover(p), {
    initialProps: props,
  })

  /** 把 setMonthKey 收到的 updater 拿出来，喂一个当前 key，看它算出什么。 */
  const nextMonthKey = (current: string): string => {
    const calls = setMonthKey.mock.calls
    const last = calls[calls.length - 1]?.[0]
    if (typeof last !== 'function') throw new Error('setMonthKey 没有被调用或收到非函数值')
    return (last as (k: string) => string)(current)
  }

  const nextSelected = (current: string | null): string | null => {
    const calls = setSelectedDate.mock.calls
    const last = calls[calls.length - 1]?.[0]
    if (typeof last !== 'function') throw new Error('setSelectedDate 没有被调用或收到非函数值')
    return (last as (s: string | null) => string | null)(current)
  }

  const advanceTo = (today: string, mode?: ViewMode) => {
    act(() => {
      rerender({ ...props, today, mode: mode ?? props.mode })
    })
  }

  return { setMonthKey, setSelectedDate, invalidateQueries, advanceTo, nextMonthKey, nextSelected, unmount }
}

describe('useDayRollover：跨天接线', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('首帧不触发任何更新', () => {
    const h = makeHarness({ today: '2026-12-01' })
    expect(h.setMonthKey).not.toHaveBeenCalled()
    expect(h.setSelectedDate).not.toHaveBeenCalled()
    expect(h.invalidateQueries).not.toHaveBeenCalled()
  })

  it('today 没变化时，重渲染不该乱动', () => {
    const h = makeHarness({ today: '2026-12-01' })
    h.advanceTo('2026-12-01')
    expect(h.invalidateQueries).not.toHaveBeenCalled()
  })

  it('跨天：重拉 view / todos / todoStats / countdown 四个查询', () => {
    const h = makeHarness({ today: '2026-12-01' })
    h.advanceTo('2026-12-02')

    const keys = h.invalidateQueries.mock.calls.map(
      (c) => (c[0] as { queryKey: string[] }).queryKey[0],
    )
    expect(keys).toEqual(['view', 'todos', 'todoStats', 'countdown'])
  })

  it('同月跨天：monthKey 保持不变', () => {
    const h = makeHarness({ today: '2026-12-01' })
    h.advanceTo('2026-12-02')
    expect(h.nextMonthKey('2026-12')).toBe('2026-12')
  })

  it('跨月：跟随到新月份', () => {
    const h = makeHarness({ today: '2026-12-31' })
    h.advanceTo('2027-01-01')
    expect(h.nextMonthKey('2026-12')).toBe('2027-1')
  })

  it('用户正在看历史月份：不动', () => {
    const h = makeHarness({ today: '2026-12-01' })
    h.advanceTo('2026-12-02')
    expect(h.nextMonthKey('2026-11')).toBe('2026-11')
  })

  it('点过「今天」的选中日期跟着挪，选了别的日期保留', () => {
    const h = makeHarness({ today: '2026-12-01' })
    h.advanceTo('2026-12-02')
    expect(h.nextSelected('2026-12-01')).toBe('2026-12-02')
    expect(h.nextSelected('2026-11-20')).toBe('2026-11-20')
    expect(h.nextSelected(null)).toBeNull()
  })

  it('只想切视图、日期没变时，不该顺手把查询全清一遍', () => {
    const h = makeHarness({ today: '2026-12-01', mode: 'month' })
    h.advanceTo('2026-12-01', 'year')
    expect(h.invalidateQueries).not.toHaveBeenCalled()
  })

  it('年视图跨年跟随：key 里的月份不该妨碍判断', () => {
    const h = makeHarness({ today: '2026-12-31', mode: 'year' })
    h.advanceTo('2027-01-01', 'year')
    // 年视图 key 常带着切过来的月份（'2026-3'），按月份精确比会永远不跟随
    expect(h.nextMonthKey('2026-3')).toBe('2027-1')
  })
})
