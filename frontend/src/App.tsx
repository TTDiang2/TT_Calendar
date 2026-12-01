import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useViewData, useCountdown } from './hooks/useApi'
import { toggleLayer, moveDay, getTodoStats, getTodos, getSyncStatus, getSyncConfig, syncNow, refreshDueSubscriptions } from './api/client'
import { shiftMonthKey, shiftYearKey, parseDateStr } from './data'
import type { CalEvent, MonthData, TopTab, TodoViewMode, ViewMode, YearData } from './types'
import { TopBar } from './components/TopBar'
import { Sidebar } from './components/Sidebar'
import { MonthGrid } from './components/MonthGrid'
import { WeekView } from './components/WeekView'
import { DayView } from './components/DayView'
import { YearView } from './components/YearView'
import { DetailPanel } from './components/DetailPanel'
import { RightDrawer } from './components/ui/RightDrawer'
import { TodoView } from './components/TodoView'
import { CountdownView } from './components/CountdownView'
import {
  EventEditor,
  ScheduleEditor,
  ColoringPicker,
  SearchDialog,
  SubscriptionDialog,
  ContextMenu,
  DayEntryDialog,
} from './components/dialogs'
import { SettingsDialog } from './components/SettingsDialog'
import { GuideTour, tourSeen } from './components/GuideTour'
import { ReminderBanner } from './components/ReminderBanner'
import { useToday } from './hooks/useToday'
import { rolloverMonthKey, rolloverSelectedDate } from './lib/day-rollover'
import { useT, useLang, fmtDate } from './i18n'
import { fmtDateRange } from './i18n/format'
import { SYNC_IN_PROGRESS_MARK } from './i18n/dict/fragments/app'
import { readCalendarColorStyle, writeCalendarColorStyle, type CalendarColorStyle } from './lib/calendar-style'
import { applyUiZoom, DEFAULT_ZOOM, readUiZoom, stepUiZoom, writeUiZoom, type UiZoom } from './lib/ui-zoom'

type DialogState =
  | { kind: 'event'; date: string; event?: CalEvent | null }
  | { kind: 'schedule'; date: string }
  | { kind: 'coloring'; date: string }
  // 新建统一入口：kind='dot' 点点/日程，'color' 涂色
  | { kind: 'entry'; date: string; entryKind: 'dot' | 'color' }
  | { kind: 'search' }
  | { kind: 'subscription' }
  | { kind: 'settings' }
  | null

interface CtxMenuState {
  x: number
  y: number
  date: string
}

export default function App() {
  const t = useT()
  const lang = useLang()
  const [monthKey, setMonthKey] = useState(() => {
    const n = new Date()
    return `${n.getFullYear()}-${n.getMonth() + 1}`
  })
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [mode, setMode] = useState<ViewMode>('month')
  const [topTab, setTopTab] = useState<TopTab>('calendar')
  const [todoView, setTodoViewState] = useState<TodoViewMode>(() => {
    const v = localStorage.getItem('todo-view')
    return v === 'today' || v === 'matrix' || v === 'kanban' || v === 'gantt' || v === 'stickies' ? v : 'list'
  })
  const setTodoView = (v: TodoViewMode) => {
    localStorage.setItem('todo-view', v)
    setTodoViewState(v)
  }
  const [calendarStyle, setCalendarStyleState] = useState<CalendarColorStyle>(readCalendarColorStyle)
  const setCalendarStyle = (v: CalendarColorStyle) => {
    writeCalendarColorStyle(v)
    setCalendarStyleState(v)
  }
  const [uiZoom, setUiZoomState] = useState<UiZoom>(readUiZoom)
  // 缩放要落盘 + 立刻应用：设置页点和 Ctrl+= 走同一条路，避免两处各写一遍。
  const setUiZoom = (next: UiZoom) => {
    writeUiZoom(next)
    setUiZoomState(next)
    void applyUiZoom(next)
  }

  // 启动恢复上次的缩放；Ctrl + / - / 0 按档位跳。
  // 用函数式更新而不是把 uiZoom 塞进依赖——否则每缩一次就要重装一遍监听。
  useEffect(() => {
    void applyUiZoom(readUiZoom())

    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const zoomIn = e.key === '=' || e.key === '+'
      const zoomOut = e.key === '-' || e.key === '_'
      const reset = e.key === '0'
      if (!zoomIn && !zoomOut && !reset) return
      e.preventDefault()
      setUiZoomState((prev) => {
        const next = reset ? DEFAULT_ZOOM : stepUiZoom(prev, zoomIn ? 1 : -1)
        if (next === prev) return prev
        writeUiZoom(next)
        void applyUiZoom(next)
        return next
      })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [dialog, setDialog] = useState<DialogState>(null)
  const [exitSync, setExitSync] = useState<{ state: 'syncing' } | { state: 'failed'; error: string } | null>(null)
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null)
  const dragSource = useRef<string | null>(null)
  const qc = useQueryClient()

  // 「今天」的活口：零点自动更新，最小化期间停摆。见 hooks/useToday.ts。
  // 没有它，下面所有 new Date()/is_today 都会停在启动那一刻，不关机的电脑
  // 放几天后日历还在显示启动那天。
  const today = useToday()

  // week/day 视图需要具体日期 anchor；未选中日期时：日视图回到「今天」，
  // 周视图回到当月 1 号所在的那一周（零填充，backend date.fromisoformat 要求）
  const dayAnchor = useMemo(() => {
    if (selectedDate) return selectedDate
    if (mode === 'day') return today
    const [y, m] = monthKey.split('-').map(Number)
    return `${y}-${String(m).padStart(2, '0')}-01`
  }, [selectedDate, monthKey, mode, today])

  // 跨天：让视图自己翻页，而不是等用户发现「今天」停在昨天。
  //
  // 只在「当前就停在旧今天」时跟随：翻到 11 月看历史的人不该在零点被拽回来，
  // 手动点选了别的日期的人也不该被动。
  const prevToday = useRef(today)
  useEffect(() => {
    const prev = prevToday.current
    if (prev === today) return
    prevToday.current = today

    setMonthKey((k) => rolloverMonthKey(k, prev, today, mode === 'year'))
    // 点过「今天」按钮（selectedDate 正好是旧今天）就一起挪；选了别处就不动。
    setSelectedDate((s) => rolloverSelectedDate(s, prev, today))

    // is_today 由后端下发，手上的快照必须重拉才会变；待办分组/倒计时同理。
    void qc.invalidateQueries({ queryKey: ['view'] })
    void qc.invalidateQueries({ queryKey: ['todos'] })
    void qc.invalidateQueries({ queryKey: ['todoStats'] })
    void qc.invalidateQueries({ queryKey: ['countdown'] })
  }, [today, mode, qc])
  const { data: monthData, isLoading } = useViewData(
    mode === 'countdown' ? 'month' : mode,
    mode === 'week' || mode === 'day' ? dayAnchor : monthKey,
  )
  const { data: countdownData } = useCountdown()

  // 首次引导：等首屏数据真的画出来（侧栏图层、月网格都在）再亮聚光灯，
  // 否则量到的是 loading 占位块，卡片会指向一片空白。
  const [showTour, setShowTour] = useState(false)
  const tourScheduled = useRef(false)
  useEffect(() => {
    if (tourScheduled.current || tourSeen()) return
    if (isLoading || !monthData) return
    tourScheduled.current = true
    const timer = window.setTimeout(() => setShowTour(true), 700)
    return () => window.clearTimeout(timer)
  }, [isLoading, monthData])

  // 预取待办数据：首次进入日历页时就后台拉取，切到待办 tab 秒开
  useEffect(() => {
    if (topTab === 'calendar') {
      qc.prefetchQuery({ queryKey: ['todoStats', null], queryFn: () => getTodoStats(undefined) })
      qc.prefetchQuery({ queryKey: ['todos', null, 'incomplete', 'due_importance'], queryFn: () => getTodos({ status: 'notStarted', sort: 'due_importance' }) })
    }
  }, [qc, topTab])

  // 启动自动同步：延迟到首屏渲染后静默执行，失败不打扰
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const [st, cfg] = await Promise.all([getSyncStatus(), getSyncConfig()])
        if (st.configured && cfg.auto_on_start) {
          await syncNow()
          qc.invalidateQueries()
        }
      } catch {
        /* 网络异常等，静默跳过 */
      }
      // 订阅自动更新：enabled+auto_update+今日未刷的订阅静默拉取
      try {
        const r = await refreshDueSubscriptions()
        if (r.refreshed.some((x) => x.ok && (x.inserted ?? 0) > 0)) {
          qc.invalidateQueries({ queryKey: ['view'] })
        }
      } catch {
        /* 拉取失败不打扰启动 */
      }
    }, 2000)
    return () => clearTimeout(timer)
  }, [qc])

  // 关闭前自动同步（仅 Tauri 桌面版）：拦截窗口关闭 → 同步 → 自动退出；
  // 失败时询问（重试/强制退出/取消）；「正在进行中」视为已有同步在跑，直接退出
  useEffect(() => {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
    let unlisten: (() => void) | null = null
    let cancelled = false
    import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
      const w = getCurrentWindow()
      unlisten = await w.onCloseRequested(async (event) => {
        try {
          const [st, cfg] = await Promise.all([getSyncStatus(), getSyncConfig()])
          if (!st.configured || !cfg.sync_on_close) return
          event.preventDefault()
          setExitSync({ state: 'syncing' })
          try {
            await syncNow()
            await w.destroy()
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            if (msg.includes(SYNC_IN_PROGRESS_MARK)) {
              await w.destroy()
              return
            }
            setExitSync({ state: 'failed', error: msg })
          }
        } catch {
          /* 配置读取失败（后端已死等）→ 不拦截，正常关闭 */
        }
      })
      if (cancelled) unlisten?.()
    })
    return () => { cancelled = true; unlisten?.() }
  }, [])

  const layers = monthData?.layers ?? []

  const toggleMutation = useMutation({
    mutationFn: ({ layerId, enabled }: { layerId: string; enabled: boolean }) =>
      toggleLayer(layerId, enabled),
    onMutate: async ({ layerId, enabled }) => {
      const cache = qc.getQueryData<MonthData>(['view', mode, mode === 'week' || mode === 'day' ? dayAnchor : monthKey])
      if (cache) {
        qc.setQueryData(['view', mode, mode === 'week' || mode === 'day' ? dayAnchor : monthKey], {
          ...cache,
          layers: cache.layers.map((l) => (l.layer_id === layerId ? { ...l, enabled } : l)),
        })
      }
    },
    onError: () => {
      qc.invalidateQueries({ queryKey: ['view'] })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['view'] })
    },
  })

  const moveMutation = useMutation({
    mutationFn: ({ src, dst }: { src: string; dst: string }) => moveDay(src, dst),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['view'] }),
  })

  function toggleLayerFn(layerId: string) {
    const current = layers.find((l) => l.layer_id === layerId)
    if (!current) return
    toggleMutation.mutate({ layerId, enabled: !current.enabled })
  }

  function navigate(delta: number) {
    if (mode === 'countdown') return
    if (mode === 'week') {
      const d = new Date(dayAnchor + 'T00:00:00')
      d.setDate(d.getDate() + delta * 7)
      shiftAnchor(d)
    } else if (mode === 'day') {
      const d = new Date(dayAnchor + 'T00:00:00')
      d.setDate(d.getDate() + delta)
      shiftAnchor(d)
    } else {
      // 翻月/翻年之后原来的选中日期已经不在视图里，留着会让右栏和键盘 N 指向看不见的那天，
      // 所以直接清掉：右栏自动回落到「今天」（见 selectedDay），状态和画面才对得上。
      setSelectedDate(null)
      setMonthKey((k) => (mode === 'year' ? shiftYearKey(k, delta) : shiftMonthKey(k, delta)))
    }
  }

  function shiftAnchor(d: Date) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    setSelectedDate(iso)
  }

  function goToday() {
    const now = new Date()
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    if (mode === 'week' || mode === 'day') {
      shiftAnchor(now)
    } else {
      setMonthKey(`${now.getFullYear()}-${now.getMonth() + 1}`)
      setSelectedDate(iso)
    }
  }

  const openEvent = useCallback((date: string, event: CalEvent | null = null) => {
    setDialog({ kind: 'event', date, event })
  }, [])

  // 双击格子 = 新建，默认走「点点 / 日程」，弹窗里可切到「涂色」
  const openEntry = useCallback((date: string, entryKind: 'dot' | 'color' = 'dot') => {
    setDialog({ kind: 'entry', date, entryKind })
  }, [])

  const handleDoubleClick = useCallback((date: string) => openEntry(date, 'dot'), [openEntry])

  const handleContextMenu = useCallback(
    (e: { clientX: number; clientY: number }, date: string) => {
      setSelectedDate(date)
      setCtxMenu({ x: e.clientX, y: e.clientY, date })
    },
    [],
  )

  const handleDragStart = useCallback((date: string) => {
    dragSource.current = date
  }, [])

  const handleDrop = useCallback(
    (dst: string) => {
      const src = dragSource.current
      dragSource.current = null
      if (!src || src === dst) return
      moveMutation.mutate({ src, dst })
    },
    [moveMutation],
  )

  // 键盘快捷键：←→ 翻月，T 今天，N 新建，/ 搜索
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (dialog || ctxMenu) return
      if (e.key === 'ArrowLeft') navigate(-1)
      else if (e.key === 'ArrowRight') navigate(1)
      else if (e.key === 't' || e.key === 'T') goToday()
      else if ((e.key === 'n' || e.key === 'N') && selectedDate) openEntry(selectedDate, 'dot')
      else if (e.key === '/') {
        e.preventDefault()
        setDialog({ kind: 'search' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialog, ctxMenu, selectedDate, openEvent, openEntry, mode, dayAnchor])

  // 中间标题：年/月串按决策 #7 走 Intl（zh 形态「2026年」「2026年10月」，
  // 与旧手写「2026 年」「2026 年 10 月」的差异为 Intl 化有意差异，见提交记录）
  const title = useMemo(() => {
    if (!monthData) return '—'
    if (mode === 'year' && 'year' in monthData && !('days' in monthData)) {
      return fmtDate(lang, new Date(monthData.year, 0, 1), { year: 'numeric' })
    }
    const days = 'days' in monthData ? monthData.days : []
    // 周/日视图的标题跟着「看的那一段」走：周给区间，日给当天，月仍是年月
    if (mode === 'week' && days.length > 0) {
      const first = days[0]!
      const last = days[6] ?? days[days.length - 1]!
      return fmtDateRange(lang, parseDateStr(first.date), parseDateStr(last.date))
    }
    if (mode === 'day' && days.length > 0) {
      return fmtDate(lang, parseDateStr(days[0]!.date), { year: 'numeric', month: 'long', day: 'numeric' })
    }
    return fmtDate(lang, new Date(monthData.year, ('month' in monthData ? monthData.month : 1) - 1, 1), { year: 'numeric', month: 'long' })
  }, [mode, monthData, lang])

  const selectedDay = useMemo(() => {
    if (!monthData || mode === 'year') return null
    if (!('days' in monthData)) return null
    const days = monthData.days
    if (selectedDate) {
      const hit = days.find((d) => d.date === selectedDate)
      if (hit) return hit
    }
    // 月视图右栏本来就常驻，没有焦点时留一块「点击日期查看详情」的空白面板没有意义：
    // 直接落在今天，进来看见的就是今天能编辑的入口。
    const today = days.find((d) => d.is_today)
    if (today) return today
    // 翻到别的月份时今天不在网格里：退到该月第一天，保证面板始终是可用的编辑面
    // （而不是翻月后空掉、只剩一句引导语）。
    return days.find((d) => !d.is_other_month) ?? days[0] ?? null
  }, [selectedDate, monthData, mode])

  function jumpToEvent(ev: CalEvent) {
    const [y, m] = ev.date.split('-').map(Number)
    setMonthKey(`${y}-${m}`)
    setSelectedDate(ev.date)
    setDialog(null)
  }

  const monthData2 = mode === 'year' || !monthData || !('days' in monthData) ? null : monthData
  const importStart = monthData2?.days[6]?.date ?? '2026-08-01'
  const importEnd = monthData2?.days[36]?.date ?? '2026-08-31'

  return (
    <div className="h-full flex flex-col" style={{ backgroundColor: 'var(--cal-shell, #f6f7f9)' }}>
      {exitSync && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center">
          <div className="bg-white rounded-2xl shadow-xl px-8 py-6 w-[360px] text-center">
            {exitSync.state === 'syncing' ? (
              <>
                <div className="mx-auto mb-3 w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-sm text-gray-700">{t('app.syncExiting')}</p>
              </>
            ) : (
              <>
                <p className="text-sm text-red-600 font-medium mb-1">{t('app.syncOnCloseFailed')}</p>
                <p className="text-xs text-gray-500 mb-4 break-all max-h-24 overflow-y-auto">{exitSync.error}</p>
                <div className="flex justify-center gap-2">
                  <button
                    onClick={async () => {
                      setExitSync({ state: 'syncing' })
                      try {
                        await syncNow()
                        const { getCurrentWindow } = await import('@tauri-apps/api/window')
                        await getCurrentWindow().destroy()
                      } catch (e) {
                        setExitSync({ state: 'failed', error: e instanceof Error ? e.message : String(e) })
                      }
                    }}
                    className="px-4 py-1.5 text-sm bg-blue-500 text-white rounded-lg hover:bg-blue-600"
                  >
                    {t('app.retrySync')}
                  </button>
                  <button
                    onClick={async () => {
                      const { getCurrentWindow } = await import('@tauri-apps/api/window')
                      await getCurrentWindow().destroy()
                    }}
                    className="px-4 py-1.5 text-sm bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200"
                  >
                    {t('app.forceQuit')}
                  </button>
                  <button
                    onClick={() => setExitSync(null)}
                    className="px-4 py-1.5 text-sm text-gray-500 hover:bg-gray-100 rounded-lg"
                  >
                    {t('app.cancelClose')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      <TopBar
        title={isLoading ? t('common.loading') : title}
        topTab={topTab}
        mode={mode}
        todoView={todoView}
        onTopTabChange={setTopTab}
        onModeChange={setMode}
        onTodoViewChange={setTodoView}
        onPrev={() => navigate(-1)}
        onNext={() => navigate(1)}
        onToday={goToday}
        canPrev={true}
        canNext={true}
        onOpenSearch={() => setDialog({ kind: 'search' })}
        onOpenSubscription={() => setDialog({ kind: 'subscription' })}
        onOpenSettings={() => setDialog({ kind: 'settings' })}
      />
      <ReminderBanner onJumpToTodo={() => setTopTab('todo')} />
      <div className="flex-1 flex overflow-hidden">
        {topTab === 'todo' ? (
          <TodoView viewMode={todoView} />
        ) : mode === 'countdown' ? (
          <CountdownView />
        ) : (
          <>
            <Sidebar
              layers={layers}
              onToggle={toggleLayerFn}
              countdown={countdownData?.text ?? '…'}
              banner={countdownData?.banner}
            />
            <main data-tour="grid" className="flex-1 flex flex-col p-4 min-w-0" style={{ backgroundColor: 'var(--cal-surface, #f9fafb)' }}>
              {isLoading || !monthData ? (
                <div className="flex-1 flex items-center justify-center text-gray-400">{t('common.loading')}</div>
              ) : mode === 'year' ? (
                <YearView
                  yearData={monthData as YearData}
                  layers={layers}
                  selectedDate={selectedDate}
                  colorStyle={calendarStyle}
                  onSelectDate={(date) => {
                    const [y, m] = date.split('-').map(Number)
                    setMonthKey(`${y}-${m}`)
                    setSelectedDate(date)
                    setMode('month')
                  }}
                />
              ) : mode === 'week' ? (
                <WeekView
                  monthData={monthData2!}
                  layers={layers}
                  selectedDate={selectedDate}
                  colorStyle={calendarStyle}
                  onSelect={setSelectedDate}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={handleContextMenu}
                  onDragStart={handleDragStart}
                  onDrop={handleDrop}
                />
              ) : mode === 'day' ? (
                <DayView
                  monthData={monthData2!}
                  layers={layers}
                  onSelect={setSelectedDate}
                  onDoubleClick={handleDoubleClick}
                  onEditEvent={openEvent}
                  onEditSchedule={(d) => setDialog({ kind: 'schedule', date: d })}
                  onAddEntry={openEntry}
                />
              ) : (
                <MonthGrid
                  monthData={monthData2!}
                  layers={layers}
                  selectedDate={selectedDate}
                  colorStyle={calendarStyle}
                  onSelect={setSelectedDate}
                  onDoubleClick={handleDoubleClick}
                  onContextMenu={handleContextMenu}
                  onDragStart={handleDragStart}
                  onDrop={handleDrop}
                />
              )}
            </main>
            {/* 右栏按抽屉处理：周/日视图自己就是完整议程，年视图本来就是总览，
                都不再重复挂一块详情面板；只有月视图常驻（未选中日期时给引导语）。
                切视图时抽屉是滑出/收回，不是「啪」地占位或消失。 */}
            <RightDrawer open={mode === 'month'}>
              <DetailPanel
                day={selectedDay}
                layers={layers}
                onEditEvent={openEvent}
                onEditSchedule={(d) => setDialog({ kind: 'schedule', date: d })}
                onSetColoring={(d) => setDialog({ kind: 'coloring', date: d })}
                onAddEntry={openEntry}
              />
            </RightDrawer>
          </>
        )}
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          date={ctxMenu.date}
          onNew={() => {
            const d = ctxMenu.date
            setCtxMenu(null)
            openEvent(d)
          }}
          onSchedule={() => {
            const d = ctxMenu.date
            setCtxMenu(null)
            setDialog({ kind: 'schedule', date: d })
          }}
          onColoring={() => {
            const d = ctxMenu.date
            setCtxMenu(null)
            setDialog({ kind: 'coloring', date: d })
          }}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {dialog?.kind === 'event' && (
        <EventEditor
          date={dialog.date}
          layers={layers}
          event={dialog.event}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'schedule' && (
        <ScheduleEditor
          date={dialog.date}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'coloring' && (
        <ColoringPicker
          date={dialog.date}
          current={selectedDay?.coloring_level ?? null}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'entry' && (
        <DayEntryDialog
          date={dialog.date}
          layers={layers}
          initialKind={dialog.entryKind}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'search' && (
        <SearchDialog onClose={() => setDialog(null)} onJump={jumpToEvent} />
      )}
      {dialog?.kind === 'subscription' && (
        <SubscriptionDialog onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'settings' && (
        <SettingsDialog
          layers={layers}
          onToggleLayer={toggleLayerFn}
          defaultStart={importStart}
          defaultEnd={importEnd}
          colorStyle={calendarStyle}
          onColorStyleChange={setCalendarStyle}
          uiZoom={uiZoom}
          onUiZoomChange={setUiZoom}
          onClose={() => setDialog(null)}
        />
      )}
      {showTour && <GuideTour onDone={() => setShowTour(false)} />}
    </div>
  )
}
