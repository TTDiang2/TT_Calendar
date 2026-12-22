import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PluginManager } from '../PluginManager'

const api = vi.hoisted(() => ({
  getPlugins: vi.fn(),
  getPluginGuide: vi.fn(),
  refreshDueSubscriptions: vi.fn(),
  getVersionInfo: vi.fn(),
  installPlugin: vi.fn(),
  installPluginFromFile: vi.fn(),
  uninstallPlugin: vi.fn(),
  reloadPlugins: vi.fn(),
}))

vi.mock('../../api/client', () => api)

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <PluginManager />
    </QueryClientProvider>,
  )
}

const ITEM = {
  source_id: 'demo_source',
  display_name: 'Demo source',
  group: 'demo',
  needs_internet: false,
  file: 'demo_source.py',
  size: 2048,
  layer_count: 2,
  installed: false,
  installed_sha: null as string | null,
  update_available: false,
  local_modified: false,
}

describe('PluginManager', () => {
  beforeEach(() => {
    api.getVersionInfo.mockResolvedValue({ version: '3.1.2', frozen: true, data_dir: '', plugins_dir: 'C:/plugins' })
    api.refreshDueSubscriptions.mockResolvedValue({ refreshed: [] })
    api.installPlugin.mockResolvedValue({ ok: true, source_id: 'demo_source', installed_sha: 'x' })
    api.uninstallPlugin.mockResolvedValue({ ok: true, source_id: 'demo_source' })
    api.reloadPlugins.mockResolvedValue({ ok: true, source_ids: ['demo_source'] })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('首次安装必须确认，并展示权限警告', async () => {
    api.getPlugins.mockResolvedValue({ ok: true, offline: false, plugins: [ITEM], registry_url: '' })
    mount()

    // 用整串匹配：「从本地文件安装」也含「安装」二字，宽松正则会点错按钮
    fireEvent.click(await screen.findByRole('button', { name: /^(安装|Install)$/ }))
    expect(screen.getByText(/安装前确认|Before installing/)).toBeTruthy()
    expect(screen.getByText(/读取你的全部日历数据|read all of your calendar data/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /确认安装|Install anyway/ }))
    await waitFor(() => expect(api.installPlugin).toHaveBeenCalled())
    expect(api.installPlugin.mock.calls[0][0]).toBe('demo_source')
    await waitFor(() => expect(api.refreshDueSubscriptions).toHaveBeenCalled())
  })

  it('卸载需要二次确认', async () => {
    api.getPlugins.mockResolvedValue({
      ok: true,
      offline: false,
      plugins: [{ ...ITEM, installed: true, installed_sha: 'abc' }],
      registry_url: '',
    })
    mount()

    fireEvent.click(await screen.findByTitle(/卸载|Uninstall/))
    expect(api.uninstallPlugin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /确认卸载|Confirm/ }))
    await waitFor(() => expect(api.uninstallPlugin).toHaveBeenCalled())
    expect(api.uninstallPlugin.mock.calls[0][0]).toBe('demo_source')
  })

  it('提供插件仓库入口与开发手册下载', async () => {
    api.getPlugins.mockResolvedValue({ ok: true, offline: false, plugins: [], registry_url: '', repo_url: 'https://github.com/TTDiang2/TT_Calendar_Plugins' })
    api.getPluginGuide.mockResolvedValue('# TT Calendar 订阅插件开发手册')
    const createUrl = vi.fn(() => 'blob:guide')
    const revokeUrl = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createUrl, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeUrl, configurable: true })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    mount()

    expect(await screen.findByRole('button', { name: /插件仓库|Plugin repo/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /下载开发手册|Download dev guide/ }))
    await waitFor(() => expect(api.getPluginGuide).toHaveBeenCalled())
    expect(createUrl).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    clickSpy.mockRestore()
  })

  it('点击刷新列表会强制绕过 registry 缓存', async () => {
    api.getPlugins.mockResolvedValueOnce({ ok: true, offline: false, plugins: [], registry_url: '' })
    api.getPlugins.mockResolvedValueOnce({
      ok: true, offline: false, registry_url: '',
      plugins: [{ ...ITEM, source_id: 'holidays', display_name: '全球交易所休市日历', format: 'bundle' }],
    })
    mount()
    expect(await screen.findByText(/暂无可安装|No plugins available/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /刷新列表|Refresh/ }))
    await waitFor(() => expect(api.getPlugins).toHaveBeenLastCalledWith(true))
    expect(await screen.findByText('全球交易所休市日历')).toBeTruthy()
  })

  it('点击刷新列表会强制绕过 registry 缓存', async () => {
    api.getPlugins.mockResolvedValueOnce({ ok: true, offline: false, plugins: [], registry_url: '' })
    api.getPlugins.mockResolvedValueOnce({
      ok: true, offline: false, registry_url: '',
      plugins: [{ ...ITEM, source_id: 'holidays', display_name: '全球交易所休市日历', format: 'bundle' }],
    })
    mount()
    expect(await screen.findByText(/暂无可安装|No plugins available/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /刷新列表|Refresh/ }))
    await waitFor(() => expect(api.getPlugins).toHaveBeenLastCalledWith(true))
    expect(await screen.findByText('全球交易所休市日历')).toBeTruthy()
  })

  it('离线且无缓存时给出提示', async () => {
    api.getPlugins.mockResolvedValue({ ok: false, offline: true, plugins: [], registry_url: '' })
    mount()
    expect(await screen.findByText(/无法连接插件源|Cannot reach the plugin registry/)).toBeTruthy()
  })
})
