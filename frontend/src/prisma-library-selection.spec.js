// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { it, expect, vi } from 'vitest'
import LibraryView from '@/views/LibraryView.vue'
import { useMangaStore } from '@/stores/manga'
import { useUiStore } from '@/stores/ui'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(async () => []), post: vi.fn(async () => ({})) } }))
vi.mock('@/lib/sse', () => ({ onSSE: () => () => {} }))

it('fila 6: separa novelas, limpia marcas y permite deshacer el lote de manga', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  document.documentElement.dataset.theme = 'prisma'
  setActivePinia(createPinia())
  const store = useMangaStore()
  const ui = useUiStore()
  const items = [{ id: 'm', name: 'Serie' }, { id: 'n', name: 'Libro', kind: 'novel' }]
  vi.spyOn(store, 'loadRecommendationLibrary').mockImplementation(async () =>
    items.filter(item => !store.pendingDelete.includes(item.id)))
  vi.spyOn(store, 'loadUpdates').mockResolvedValue()
  vi.spyOn(store, 'loadForYou').mockResolvedValue()
  vi.spyOn(ui, 'confirm').mockResolvedValue(true)
  const toast = vi.spyOn(ui, 'toast').mockImplementation(() => {})
  const w = mount(LibraryView)
  try {
    await flushPromises()
    const select = id => w.get('[data-grid-key="' + id + '"]').trigger('click', { ctrlKey: true })
    await select('n')
    expect(w.get('.grid__selection-note').text()).toContain('SkyNovels')
    expect(w.find('.grid__selection-action').exists()).toBe(false)
    await w.get('[data-tip="Quitar marcas"]').trigger('click')
    expect(w.find('.grid__selection').exists()).toBe(false)
    await select('n')
    await select('m')
    expect(w.get('.grid__selection').text()).toContain('2 marcada(s) · 1 manga(s)')
    await w.get('.grid__selection-action').trigger('click')
    await flushPromises()
    expect(store.pendingDelete).toEqual(['m'])
    toast.mock.calls.find(call => call[3]?.label === 'Deshacer')[3].fn()
    await flushPromises()
    expect(store.pendingDelete).toEqual([])
  } finally {
    w.unmount()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.documentElement.removeAttribute('data-theme')
  }
})
