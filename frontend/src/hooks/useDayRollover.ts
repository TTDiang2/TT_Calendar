import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import type { ViewMode } from '../types'
import { rolloverMonthKey, rolloverSelectedDate } from '../lib/day-rollover'

interface Options {
  today: string
  mode: ViewMode
  setMonthKey: Dispatch<SetStateAction<string>>
  setSelectedDate: Dispatch<SetStateAction<string | null>>
  qc: QueryClient
}

/**
 * 跨天时把视图和数据一起推到新的一天。
 *
 * 单独成 hook 有两个理由：App 里那堆 state 让 effect 很难测，而「有没有真的
 * 接上」恰恰是最容易悄悄失效的一环——跟随规则本身有纯函数单测，
 * 但如果没人调用它，测试照样全绿。
 */
export function useDayRollover({ today, mode, setMonthKey, setSelectedDate, qc }: Options) {
  const prevToday = useRef(today)

  useEffect(() => {
    const prev = prevToday.current
    if (prev === today) return
    prevToday.current = today

    setMonthKey((k) => rolloverMonthKey(k, prev, today, mode === 'year'))
    setSelectedDate((s) => rolloverSelectedDate(s, prev, today))

    // is_today 是后端下发的，手上的快照必须重拉才会变；待办分组与倒计时同理。
    void qc.invalidateQueries({ queryKey: ['view'] })
    void qc.invalidateQueries({ queryKey: ['todos'] })
    void qc.invalidateQueries({ queryKey: ['todoStats'] })
    void qc.invalidateQueries({ queryKey: ['countdown'] })
  }, [today, mode, setMonthKey, setSelectedDate, qc])
}
