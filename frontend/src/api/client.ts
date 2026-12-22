import type { CalEvent, CountdownItem, Day, Layer, MonthData, ScheduleItem, StatsSummary, Todo, TodoList, TodoSort, TodoStatusFilter, ViewMode, YearData } from '../types'

// 开发：localhost:8000（uvicorn）；生产：由 Tauri 主进程选端口后经 invoke 注入。
// 不能写死 8765：端口可能被占用，主进程会在 8765..8785 里挑一个能绑的。
let API_BASE = import.meta.env.PROD ? 'http://127.0.0.1:8765' : 'http://localhost:8000'

export const getApiBase = () => API_BASE

/** 生产构建里向 Tauri 询问实际后端地址；浏览器/开发模式保持默认。 */
export async function initApiBase(): Promise<void> {
  if (!import.meta.env.PROD) return
  try {
    const core = await import('@tauri-apps/api/core')
    if (!core.isTauri()) return
    API_BASE = await core.invoke<string>('backend_base_url')
  } catch {
    // 保持默认地址，交给 waitForBackend 给出可读的启动失败提示
  }
}

export type BackendWaitResult = 'ready' | 'timeout' | 'exited'

/**
 * 等后端 lifespan 跑完。后端是 onedir，冷启动约 2-3s。
 *
 * 除了 HTTP 轮询，桌面版还会顺带问一句「子进程还活着吗」：打包缺模块、杀软
 * 拦截这类问题会让进程在几百毫秒内就退出，此时干等 45 秒毫无意义 —— 直接
 * 返回 'exited'，让启动页提示去看 backend.stderr.log。
 */
export async function waitForBackend(timeoutMs = 45_000): Promise<BackendWaitResult> {
  const started = Date.now()
  let probeAlive: (() => Promise<boolean>) | null = null
  if (import.meta.env.PROD) {
    try {
      const core = await import('@tauri-apps/api/core')
      if (core.isTauri()) probeAlive = () => core.invoke<boolean>('backend_alive')
    } catch {
      // 非桌面环境：只靠 HTTP
    }
  }

  let ticks = 0
  while (Date.now() - started < timeoutMs) {
    try {
      if ((await fetch(`${API_BASE}/health`)).ok) return 'ready'
    } catch {
      // 后端还没监听，继续重试
    }
    // 约 1.5s 探一次进程状态：太频繁没意义，太稀疏又白等
    if (probeAlive && ++ticks % 5 === 0) {
      try {
        if (!(await probeAlive())) return 'exited'
      } catch {
        probeAlive = null
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return 'timeout'
}

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`)
  if (!r.ok) throw new Error(`${r.status} ${path}`)
  return r.json()
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(`${r.status} ${path}`)
  return r.json()
}

async function put<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(`${r.status} ${path}`)
  return r.json()
}

async function del<T>(path: string): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`, { method: 'DELETE' })
  if (!r.ok) throw new Error(`${r.status} ${path}`)
  return r.json()
}

async function patch<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) throw new Error(`${r.status} ${path}`)
  return r.json()
}

// 视图聚合
export const getView = (mode: ViewMode, anchor: string) => {
  if (mode === 'countdown') throw new Error('getView does not support countdown mode')
  if (mode === 'year') {
    const y = Number(anchor.split('-')[0])
    return get<YearData>(`/view/year/${y}`)
  }
  if (mode === 'month') {
    const [y, mm] = anchor.split('-').map(Number)
    return get<MonthData>(`/view/month/${y}/${mm}`)
  }
  if (mode === 'week') return get<MonthData>(`/view/week/${anchor}`)
  return get<MonthData>(`/view/day/${anchor}`)
}

// 图层
export const getLayers = () => get<Layer[]>('/layers')
export const toggleLayer = (layerId: string, enabled: boolean) =>
  put<Layer>(`/layers/${layerId}`, { enabled })
export const getLayerSubActions = (layerId: string) =>
  get<{ qtype: string; sub_action: string }[]>(`/layers/${layerId}/sub-actions`)
export const updateLayerConfig = (
  layerId: string,
  data: {
    enabled?: boolean
    sub_qtypes?: { qtype: string; sub_action: string | null }[]
    min_importance?: number
  },
) => put<Layer>(`/layers/${layerId}/config`, data)
export const createLayer = (data: {
  display_name: string
  color?: string | null
  kind?: string
  group?: string | null
  config?: Record<string, unknown>
}) =>
  post<Layer>('/layers', data)
export const deleteLayer = (layerId: string) => del<{ ok: boolean }>(`/layers/${layerId}`)

// 事件
export const createEvent = (ev: CalEvent) => post<CalEvent>('/events', ev)
export const updateEvent = (id: number, ev: CalEvent) => put<CalEvent>(`/events/${id}`, ev)
export const deleteEvent = (id: number) => del<{ ok: boolean }>(`/events/${id}`)

// 日程
export const upsertSchedule = (d: string, am: string | null, pm: string | null, ev: string | null) =>
  put(`/schedule/${d}`, { date: d, am: am || null, pm: pm || null, ev: ev || null })

// 日程（新结构：多条、带起止时间）
export const getScheduleItems = (d: string) => get<ScheduleItem[]>(`/schedule-items/${d}`)
export const createScheduleItem = (item: ScheduleItem) => post<ScheduleItem>('/schedule-items', item)
export const updateScheduleItem = (id: number, item: ScheduleItem) => put<ScheduleItem>(`/schedule-items/${id}`, item)
export const deleteScheduleItem = (id: number) => del<{ ok: boolean }>(`/schedule-items/${id}`)

// 充实度
export const upsertColoring = (d: string, level: number) => put(`/coloring/${d}`, { level })
export const deleteColoring = (d: string) => del(`/coloring/${d}`)

// 涂色标记（打卡 / 自定义完成度）
export const upsertMark = (layerId: string, d: string, level: number | null, note: string | null = null) =>
  post<{ ok: boolean }>('/marks', { layer_id: layerId, date: d, level, note })
export const deleteMark = (layerId: string, d: string) =>
  del<{ ok: boolean }>(`/marks/${layerId}/${d}`)

// 拖拽改期
export const moveDay = (src: string, dst: string) =>
  post<{ moved_events: number; moved_schedule: boolean }>('/move-day', { src, dst })

// 搜索
export const searchEvents = (q: string) => get<CalEvent[]>(`/search?q=${encodeURIComponent(q)}`)

// 倒数日（独立 countdown 表）
export interface CountdownBanner {
  kind: 'today' | 'until' | 'passed' | 'empty'
  name: string | null
  days: number | null
}
export const getCountdown = () =>
  get<{ text: string; banner?: CountdownBanner }>('/countdown')
export const getCountdownList = () => get<CountdownItem[]>('/countdown/list')
export interface CountdownInput {
  name: string
  category?: string
  base_date: string
  repeat_yearly?: boolean
  repeat_type?: 'solar' | 'lunar'
  milestone_rule?: string | null
  never_expire?: boolean
  notes?: string | null
  color?: string | null
  sort_order?: number
}
export const createCountdown = (data: CountdownInput) => post<CountdownItem>('/countdown', data)
export const updateCountdown = (id: number, data: CountdownInput) => put<CountdownItem>(`/countdown/${id}`, data)
export const deleteCountdown = (id: number) => del<{ ok: boolean }>(`/countdown/${id}`)

// 统计
export const getStatsSummary = () => get<StatsSummary>('/stats/summary')

// 按区间导入某个源的事件（通用；源自己决定拉哪些分组）
export const importSource = (
  sourceId: string,
  start: string,
  end: string,
  qtypes?: string[],
) =>
  post<{ inserted: number; error: string | null }>(`/import/${sourceId}`, { start, end, qtypes })

// 待办忙度算法配置
export interface TodoBusyConfig {
  weights: {
    due_date: number
    planned_date: number
    importance: { high: number; medium: number; low: number }
    complexity: { high: number; medium: number; low: number }
  }
  thresholds: number[]
  predict_colors: string[]
  done_colors: string[]
}
export const getTodoBusyConfig = () => get<TodoBusyConfig>('/settings/todo-busy')
export const setTodoBusyConfig = (cfg: Partial<TodoBusyConfig>) =>
  put<TodoBusyConfig>('/settings/todo-busy', cfg)
export const recomputeTodoBusy = () =>
  post<{ days_written: number }>('/settings/todo-busy/recompute')

// 每日提醒配置
export interface TodoReminderConfig {
  enabled: boolean
  time: string
}
export const getTodoReminderConfig = () =>
  get<TodoReminderConfig>('/settings/todo-reminder')
export const setTodoReminderConfig = (cfg: Partial<TodoReminderConfig>) =>
  put<TodoReminderConfig>('/settings/todo-reminder', cfg)

// Todo 列表
export const getTodoLists = () => get<TodoList[]>('/todo/lists')
export const createTodoList = (display_name: string) =>
  post<TodoList>('/todo/lists', { display_name, sort_order: 0 })
export const updateTodoList = (id: string, display_name: string) =>
  put<TodoList>(`/todo/lists/${id}`, { display_name, sort_order: 0 })
export const deleteTodoList = (id: string) => del<{ ok: boolean }>(`/todo/lists/${id}`)
export const reorderTodoLists = (ordered_ids: string[]) =>
  put<{ ok: boolean }>('/todo/lists/reorder', { ordered_ids })
export const reorderTodos = (ordered_ids: string[]) =>
  put<{ ok: boolean }>('/todo/reorder', { ordered_ids })

// Todo 任务
export const getTodos = (params: { list_id?: string; status?: TodoStatusFilter; sort?: TodoSort; limit?: number; completed_on?: string } = {}) => {
  const qs = new URLSearchParams()
  if (params.list_id) qs.set('list_id', params.list_id)
  if (params.status) qs.set('status', params.status)
  if (params.sort) qs.set('sort', params.sort)
  if (params.limit) qs.set('limit', String(params.limit))
  if (params.completed_on) qs.set('completed_on', params.completed_on)
  const suffix = qs.toString() ? `?${qs}` : ''
  return get<Todo[]>(`/todo${suffix}`)
}
export const getTodoStats = (list_id?: string) => {
  const qs = list_id ? `?list_id=${encodeURIComponent(list_id)}` : ''
  return get<{ total: number; incomplete: number; completed: number }>(`/todo/stats${qs}`)
}
export const createTodo = (data: {
  list_id: string
  title: string
  body?: string | null
  importance?: string
  due_date?: string | null
  planned_date?: string | null
  start_date?: string | null
  repeat?: string | null
  complexity?: string
  tags?: string[] | null
  status?: string
}) => post<Todo>('/todo', data)
export const updateTodo = (id: string, data: Record<string, unknown>) => put<Todo>(`/todo/${id}`, data)
export const deleteTodo = (id: string) => del<{ ok: boolean }>(`/todo/${id}`)
export const importTodosCsv = (file: File) => {
  const fd = new FormData()
  fd.append('file', file)
  return fetch(`${getApiBase()}/api/todo/import/csv`, { method: 'POST', body: fd }).then((r) => r.json())
}

export type { Day }

// 多端同步
/** 同步通道：github 走 Git Data API 多文件树；gitee 走 contents API 单文件快照 */
export type SyncProvider = 'github' | 'gitee'
export interface SyncConfig {
  provider: SyncProvider
  repo: string
  branch: string
  auto_on_start: boolean
  sync_on_close: boolean
  has_token: boolean
}
export interface SyncReport {
  pulled?: number
  pushed?: number
  conflicts?: number
  deleted?: number
  revived?: number
  warning?: string
  initialized?: boolean
}
export interface SyncStatus {
  configured: boolean
  at?: string
  ok?: boolean
  report?: SyncReport
  commit?: string | null
}
export interface SyncResult {
  result: string
  pulled?: number
  pushed?: number
  conflicts?: number
  deleted?: number
  revived?: number
  warning?: string
  commit_url?: string | null
  remote_rows?: number
}

export const getSyncStatus = () => get<SyncStatus>('/sync/status')
export const getSyncConfig = () => get<SyncConfig>('/sync/config')

// 订阅
export interface Subscription {
  id: string
  display_name: string
  source_key: string
  url: string | null
  rules_text: string | null
  enabled: boolean
  auto_update: boolean
  status: 'active' | 'pending' | 'error'
  last_synced_at: string | null
  last_error?: string | null
  created_at: string | null
}
export const getSubscriptions = () => get<Subscription[]>('/subscriptions')
export const createSubscription = (data: { display_name: string; url?: string; rules_text?: string; auto_update?: boolean }) =>
  post<Subscription>('/subscriptions', data)
export const patchSubscription = (id: string, data: { display_name?: string; enabled?: boolean; auto_update?: boolean }) =>
  patch<Subscription>(`/subscriptions/${id}`, data)
export const deleteSubscription = (id: string) => del<{ ok: boolean }>(`/subscriptions/${id}`)
export const refreshSubscription = (id: string) =>
  post<{ id: string; ok: boolean; inserted?: number; error?: string; detail?: string }>(`/subscriptions/${id}/refresh`)
export const refreshDueSubscriptions = () =>
  post<{ refreshed: { id: string; ok: boolean; inserted?: number; error?: string }[] }>('/subscriptions/refresh-due')

// 数据源（订阅插件）：后端把每个源的元数据 + 事件字段 UI 规格下发，
// 前端按 ev.source 查 field_specs 渲染事件 extra（schema 驱动，插件无需写前端）
export interface SourceFieldSpec {
  meta?: { key: string }[]
  importance?: { key: string; max?: number }
  columns?: { key: string; label?: string }[]
  badges?: { key: string; map: Record<string, { label?: string; tone?: 'good' | 'bad' | 'info' | 'muted' }> }
}
export interface SourceInfo {
  source_id: string
  display_name: string
  needs_internet: boolean
  needs_credentials: boolean
  field_specs: SourceFieldSpec | null
}
export const getSources = () => get<SourceInfo[]>('/sources')
export const saveSyncConfig = (cfg: {
  provider: SyncProvider
  repo: string
  branch: string
  token?: string
  auto_on_start: boolean
  sync_on_close?: boolean
}) =>
  put<{ ok: boolean }>('/sync/config', cfg)
export const testSync = () => post<{ ok: boolean; detail: string }>('/sync/test')

export async function syncNow(): Promise<SyncResult> {
  const r = await fetch(`${getApiBase()}/api/sync/now`, { method: 'POST' })
  if (r.status === 409) {
    const d = await r.json()
    return { result: 'needs_decision', remote_rows: d.detail?.remote_rows ?? 0 }
  }
  if (!r.ok) {
    const d = await r.json().catch(() => null)
    // 结构化错误码（决策 #10：API 层零文案）——显示文案由 UI 按码翻译
    //（errors.syncFailed，消费方 SettingsDialog）；后端 detail 字符串原样透传
    throw new Error(d?.detail ?? `sync_failed:${r.status}`)
  }
  return r.json()
}

export const resolveSync = (mode: 'pull_overwrite' | 'merge_push') =>
  post<SyncResult>('/sync/resolve', { mode })

export interface DiagnosticsBundle {
  name: string
  size: number
  path: string
}

export const exportDiagnostics = () => post<DiagnosticsBundle>('/diagnostics/export')

export interface VersionInfo {
  version: string
  frozen: boolean
  data_dir: string
  plugins_dir: string
}

export const getVersionInfo = () => get<VersionInfo>('/version')

export interface PluginMarketItem {
  source_id: string
  display_name: string
  group: string
  needs_internet: boolean
  file: string
  format?: 'single' | 'bundle'
  version?: string
  description?: string
  author?: string
  size: number | null
  layer_count: number
  installed: boolean
  installed_sha: string | null
  update_available: boolean
  local_modified: boolean
}

export interface PluginMarket {
  ok: boolean
  offline: boolean
  error?: string
  plugins: PluginMarketItem[]
  registry_url: string
  repo_url?: string
  guide_url?: string
}

async function pluginRequest<T>(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<T> {
  const r = await fetch(`${getApiBase()}/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!r.ok) {
    const detail = await r.json().catch(() => null)
    throw new Error(detail?.detail ?? `${r.status} ${path}`)
  }
  return r.json()
}

export const getPlugins = (force = false) => get<PluginMarket>(`/plugins${force ? '?force=1' : ''}`)
export const installPlugin = (source_id: string) =>
  pluginRequest<{ ok: boolean; source_id: string; installed_sha: string }>('/plugins/install', 'POST', { source_id })
export const uninstallPlugin = (source_id: string) =>
  pluginRequest<{ ok: boolean; source_id: string }>(`/plugins/${encodeURIComponent(source_id)}`, 'DELETE')
export const reloadPlugins = () => pluginRequest<{ ok: boolean; source_ids: string[] }>('/plugins/reload', 'POST')

/** 下载随应用打包的插件开发手册（Markdown 文本）。 */
export async function getPluginGuide(): Promise<string> {
  const r = await fetch(`${getApiBase()}/api/plugins/guide`)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.text()
}

/** 从本地 .py 文件安装插件（GitHub 不可达时的兜底通道）。 */
export async function installPluginFromFile(file: File): Promise<{ ok: boolean; source_id: string }> {
  const form = new FormData()
  form.append('file', file)
  const r = await fetch(`${getApiBase()}/api/plugins/install-file`, { method: 'POST', body: form })
  if (!r.ok) {
    const detail = await r.json().catch(() => null)
    throw new Error(detail?.detail ?? `HTTP ${r.status}`)
  }
  return r.json()
}
