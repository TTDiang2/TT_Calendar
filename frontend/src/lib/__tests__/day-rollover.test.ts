import { describe, expect, it } from 'vitest'
import { rolloverMonthKey, rolloverSelectedDate } from '../day-rollover'

describe('跨天时视图跟随', () => {
  describe('月视图的 monthKey', () => {
    it('同月内跨天：key 不变', () => {
      expect(rolloverMonthKey('2026-12', '2026-12-01', '2026-12-02')).toBe('2026-12')
    })

    it('跨月：跟着翻到新月份', () => {
      expect(rolloverMonthKey('2026-12', '2026-12-31', '2027-01-01')).toBe('2027-1')
    })

    it('用户正在翻历史月份：不许被拽回来', () => {
      expect(rolloverMonthKey('2026-11', '2026-12-01', '2026-12-02')).toBe('2026-11')
    })

    it('月键不补零，不能和补零写法混比', () => {
      // '2026-1' 是 App 里的真实格式；'2026-01' 不是。后者永远不该命中。
      expect(rolloverMonthKey('2026-1', '2026-01-15', '2026-01-16')).toBe('2026-1')
      expect(rolloverMonthKey('2026-01', '2026-01-15', '2026-01-16')).toBe('2026-01')
    })
  })

  describe('年视图', () => {
    it('停在当前年：跨年后跟着走到新年', () => {
      expect(rolloverMonthKey('2026-3', '2026-12-31', '2027-01-01', true)).toBe('2027-1')
    })

    it('看的是别的年份：不动', () => {
      expect(rolloverMonthKey('2020-3', '2026-12-31', '2027-01-01', true)).toBe('2020-3')
    })

    it('月视图停在当年年底、年视图停在年初，年视图仍跟得上', () => {
      // 年视图的 key 常带着切过来的月份（'2026-1'），按月份精确比会永远不跟随
      expect(rolloverMonthKey('2026-1', '2026-12-31', '2027-01-01', true)).toBe('2027-1')
    })
  })

  describe('选中日期', () => {
    it('点过「今天」：跟着挪到新一天', () => {
      expect(rolloverSelectedDate('2026-12-01', '2026-12-01', '2026-12-02')).toBe('2026-12-02')
    })

    it('选的是别的日期：原地不动', () => {
      expect(rolloverSelectedDate('2026-11-20', '2026-12-01', '2026-12-02')).toBe('2026-11-20')
    })

    it('没有选中：保持没有选中，不要替用户挑一天', () => {
      expect(rolloverSelectedDate(null, '2026-12-01', '2026-12-02')).toBeNull()
    })
  })
})
