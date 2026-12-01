import { monthKeyOf } from '../data'

/**
 * 跨天时决定视图该不该跟着「今天」走。
 *
 * 原则：**只有用户本来就停在旧今天时，才把他带到新的一天。**
 * 翻到 11 月看历史、或者手动点选了某一天，都不该在零点被动跳走。
 *
 * 返回新的 monthKey；不需要变动时原样返回（调用方 setState 同值会 bail out）。
 */
export function rolloverMonthKey(
  key: string,
  prevToday: string,
  today: string,
  yearMode = false,
): string {
  const [curYear] = key.split('-').map(Number)
  const [prevYear] = prevToday.split('-').map(Number)

  // 年视图的 key 也是 'YYYY-M'，但只有年份决定它在看哪一年；
  // 跨月时若要求 key 精确等于旧今天的月份，年视图会永远不跟随。
  if (yearMode) {
    return curYear === prevYear ? monthKeyOf(today) : key
  }
  return key === monthKeyOf(prevToday) ? monthKeyOf(today) : key
}

/**
 * 选中日期是否要跟着跨天。
 *
 * 用户点过「今天」按钮（selectedDate 正好等于旧今天）才跟随；
 * 选了别的日期保持不动——正在看的东西不能自己跑掉。
 */
export function rolloverSelectedDate(
  selected: string | null,
  prevToday: string,
  today: string,
): string | null {
  return selected === prevToday ? today : selected
}
