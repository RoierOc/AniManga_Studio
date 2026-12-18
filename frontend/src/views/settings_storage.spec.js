// @vitest-environment happy-dom
import { reactive } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/stores/ui', () => ({ useUiStore: vi.fn() }))
vi.mock('@/stores/manga', () => ({ useMangaStore: vi.fn() }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))
vi.mock('@/stores/settings', () => ({ useSettingsStore: vi.fn() }))

import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useMangaStore } from '@/stores/manga'
import { useAnimeStore } from '@/stores/anime'
import { useSettingsStore } from '@/stores/settings'
import SettingsView from './SettingsView.vue'

const EmptyStub = {
  props: ['title', 'hint'],
  template: '<div class="empty-state"><h3>{{ title }}</h3><p>{{ hint }}</p><slot name="action" /></div>',
}

function render(initial = 'almacenamiento') {
  const ui = reactive({
    tabs: { set: initial }, hiddenModeActive: false, hiddenConfigured: false,
    confirm: vi.fn(async () => true), toast: vi.fn(), setTab: vi.fn(), goto: vi.fn(),
    refreshHiddenStatus: vi.fn(), setHiddenCode: vi.fn(), toggleHiddenMode: vi.fn(),
  })
  const manga = reactive({
    models: {}, modelsColor: {}, activeModel: '', eco: false, qaMode: false,
    qaSize: vi.fn(async () => ({ bytes: 0, flags: 0 })), loadModels: vi.fn(),
    loadDestinations: vi.fn(), qaClear: vi.fn(), setModel: vi.fn(), setEco: vi.fn(), toggleQa: vi.fn(),
    drive: { connected: false, email: '' }, webdav: { localUrl: '', phoneUrl: '' },
    connectDrive: vi.fn(), disconnectDrive: vi.fn(),
  })
  const anime = reactive({
    dlSettings: { download_path: '', qbt_default: '' },
    qbt: { connected: false, version: '', url: '', username: '', password: '' },
    loadDlSettings: vi.fn(), checkQbt: vi.fn(), saveDlPath: vi.fn(), configureQbt: vi.fn(), loadLibrary: vi.fn(),
  })
  const settings = reactive({
    keyGroups: [], keysLoading: false, keysSaving: false,
    sync: { remote_set: false, pat_set: false, last_saved_at: 0, auto: true, auto_last_error: '', identity: '' },
    syncBusy: '', loadKeys: vi.fn(), loadSyncStatus: vi.fn(),
  })
  useUiStore.mockReturnValue(ui)
  useMangaStore.mockReturnValue(manga)
  useAnimeStore.mockReturnValue(anime)
  useSettingsStore.mockReturnValue(settings)

  return mount(SettingsView, { global: { stubs: {
    Icon: true, Spinner: true, SubStyleCard: true, MangaRootsCard: true, HealthCard: true,
    NovelSourcesCard: true, FolderPicker: true, Select: true, EmptyState: EmptyStub,
    AnimeRelocationModal: { name: 'AnimeRelocationModal', props: ['open', 'anime', 'initialSources'], template: '<div class="move-stub" />' },
  } } })
}

describe('errores del resumen de almacenamiento', () => {
  it('filtra por disco y abre el traslado de esa ubicación con el ID del anime', async () => {
    const locations = [{ path: '/mnt/c/Anime', drive: { id: 'c', label: 'C:' }, bytes: 10, available: true },
      { path: '/mnt/e/Anime', drive: { id: 'e', label: 'E:' }, bytes: 20, available: true }]
    api.get.mockResolvedValue({ series: [{ anime_id: '42', name: 'Serie', kind: 'anime', episodes: 2,
      original_bytes: 30, upscaled_bytes: 0, locations }], roots: [],
      totals: { total: 30, original: 0, upscaled: 0, anime: 30, cache_total: 0 } })
    const wrapper = render()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text() === 'C:').trigger('click')
    await wrapper.find('[aria-label="Mover Serie"]').trigger('click')
    const modal = wrapper.findComponent({ name: 'AnimeRelocationModal' })
    expect(modal.props('anime')).toEqual({ id: '42', title: 'Serie' })
    expect(modal.props('initialSources')).toEqual(['/mnt/c/Anime'])
    wrapper.unmount()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    const summary = {
      totals: {
        total: 12, original: 4, upscaled: 3, anime: 0, cache_total: 1,
        stream_cache: 0, image_cache: 0, export_orphan: 0,
      },
      series: [], roots: [{
        id: 'base', label: 'Principal', original_bytes: 5, upscaled_bytes: 6,
        free: 90, total: 100, online: true,
      }],
    }
    const responses = [
      () => Promise.reject(new Error('servidor no disponible')),
      () => Promise.resolve(summary),
    ]
    api.get.mockImplementation(path => path === '/api/storage/summary'
      ? responses.shift()()
      : Promise.resolve({}))
    api.post.mockResolvedValue({})
  })

  it('muestra el fallo inicial y permite reintentar', async () => {
    const wrapper = render()
    await flushPromises()

    expect(wrapper.find('.errst__detail').text()).toContain('servidor no disponible')
    expect(wrapper.text()).not.toContain('No hay series de este tipo.')

    const retry = wrapper.find('.errst__detail').element.closest('.empty-state').querySelector('.is-primary')
    retry.click()
    await flushPromises()
    expect(api.get.mock.calls.filter(([path]) => path === '/api/storage/summary')).toHaveLength(2)
    expect(wrapper.text()).toContain('12 B')
    expect(wrapper.text()).toContain('Principal')
    expect(wrapper.text()).toContain('5 B')
    expect(wrapper.text()).toContain('6 B')
    wrapper.unmount()
  })
})

it('aplaza el resumen hasta visitar almacenamiento y conserva los filtros al volver', async () => {
  api.get.mockClear().mockResolvedValue({ series: [{ name: 'Árbol', original_bytes: 1, upscaled_bytes: 0 }],
    roots: [], totals: { total: 1, original: 1, upscaled: 0, anime: 0, cache_total: 0 } })
  const wrapper = render('general')
  const ui = useUiStore()
  const summaries = () => api.get.mock.calls.filter(([path]) => path === '/api/storage/summary')
  expect(summaries()).toHaveLength(0)
  ui.tabs.set = 'almacenamiento'
  await flushPromises()
  await wrapper.get('.stg__search input').setValue('arbol')
  expect(wrapper.findAll('.stg__row')).toHaveLength(1)
  ui.tabs.set = 'general'
  await flushPromises()
  ui.tabs.set = 'almacenamiento'
  await flushPromises()
  expect(summaries()).toHaveLength(1)
  expect(wrapper.get('.stg__search input').element.value).toBe('arbol')
  await wrapper.get('.stg__search input').setValue('otro')
  expect(wrapper.findAll('.stg__row')).toHaveLength(0)
  wrapper.unmount()
})
