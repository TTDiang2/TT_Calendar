import { useCallback, useEffect, useState } from 'react'
import { todayStr } from '../data'

/** 兜底轮询间隔。单次比对约 0.7µs，一天 2880 次合计不到 2ms。 */
const POLL_MS = 30_000

/**
 * 距离下一个零点还有多少毫秒。
 *
 * `new Date(y, m, d + 1)` 会让月末/年末自动进位，不用自己算大小月。
 * 多留 1 秒余量：零点整那一刻调用 getDate() 有可能仍拿到前一天（取决于
 * 系统时钟推进与定时器的先后），差这一下就会白等一整个轮询周期。
 */
function msUntilNextMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0)
  return Math.max(1_000, next.getTime() - now.getTime())
}

/**
 * 「今天」的活口。返回 'YYYY-MM-DD'，跨过零点时自动更新。
 *
 * 不这么做的后果：应用启动时会算一次日期，之后 `monthKey`、后端下发的
 * `is_today`、待办各视图的 `todayStr()` 全部停在那一刻。一台不关机的电脑
 * 放几天，日历会一直把启动那天当成「今天」。
 *
 * 三个触发点缺一不可：
 * 1. 精确 setTimeout 到下一个零点 —— 正常情况准点翻页；
 * 2. 30s 轮询 —— 系统休眠/改时钟/换时区时 setTimeout 会错位，靠它兜底；
 * 3. visibilitychange / focus —— 最小化一整天再回来，立刻纠偏，不用等一轮。
 *
 * 窗口隐藏时定时器全部拆掉：最小化状态下没有任何理由继续跑。
 */
export function useToday(): string {
  const [today, setToday] = useState(todayStr)

  const check = useCallback(() => {
    const now = todayStr()
    // 返回同一个字符串时 React 用 Object.is 判定相等并 bail out，不会触发渲染。
    setToday((prev) => (prev === now ? prev : now))
  }, [])

  useEffect(() => {
    let midnight: number | null = null
    let poll: number | null = null

    const scheduleMidnight = () => {
      if (midnight !== null) window.clearTimeout(midnight)
      midnight = window.setTimeout(() => {
        check()
        // 重新按「此刻」算下一跳，而不是固定的 24h——休眠唤醒后时间点会漂。
        if (midnight !== null) scheduleMidnight()
      }, msUntilNextMidnight(new Date()))
    }

    const start = () => {
      check()
      if (poll === null) poll = window.setInterval(check, POLL_MS)
      if (midnight === null) scheduleMidnight()
    }

    const stop = () => {
      if (poll !== null) {
        window.clearInterval(poll)
        poll = null
      }
      if (midnight !== null) {
        window.clearTimeout(midnight)
        midnight = null
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') start()
      else stop()
    }

    if (document.visibilityState === 'visible') start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', check)

    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', check)
    }
  }, [check])

  return today
}
