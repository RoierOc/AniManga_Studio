// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { api } from '@/lib/api'
import Select from '@/components/ui/Select.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import MangaModal from '@/components/manga/MangaModal.vue'
import SourceComparison from '@/components/manga/SourceComparison.vue'
import { useMangaStore } from '@/stores/manga'
import { useVersionsStore } from '@/stores/versions'

vi.mock('@/lib/api', async importOriginal => ({
  ...await importOriginal(),
  api: { get: vi.fn(), post: vi.fn(), del: vi.fn() },
}))
vi.mock('@/lib/sse', () => ({ onStatus: vi.fn(), onSSE: vi.fn() }))

const candidates = [
  { sourceId: 's1', mangaId: 'm1', sourceName: 'Fuente A', sourceLang: 'es', url: '/a', quality: { height: 1200, score: 8 } },
  { sourceId: 's2', mangaId: 'm2', sourceName: 'Fuente B', sourceLang: 'en', url: '/b', quality: { height: 900, score: 7 } },
  { sourceId: 's3', mangaId: 'm3', sourceName: 'Fuente C', sourceLang: 'en', url: '/c', quality: { height: 800, score: 6 } },
]

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  document.documentElement.dataset.theme = 'prisma'
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {} })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  api.get.mockResolvedValue({})
  api.post.mockImplementation(async (url, body) => {
    if (url === '/api/transplant/set_primary') return { recommended_source: body.source }
    if (url === '/api/transplant/assign_source') return { assignedMap: body.source ? { '7': body.source } : {}, assigned: body.source ? ['7'] : [] }
    if (url === '/api/transplant/chapter_urls') return { urls: ['/chapter.jpg'] }
    if (url === '/api/transplant/compare_pages') return { pairs: [{ left: '/left.jpg', right: '/right.jpg', sim: 0.9 }] }
    return { task_id: 'task' }
  })
})

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function openModal() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const manga = useMangaStore(pinia)
  const versions = useVersionsStore(pinia)
  manga.current = { id: 'Manga', name: 'Manga', cover: '/cover.jpg', al_id: 42, source_meta: { sourceLang: 'en' } }
  manga.modalLoading = false
  for (const name of ['loadModels', 'loadHealth', 'loadColorStatus', 'loadDestinations', 'loadExportPreview', '_loadSourceChapters']) {
    vi.spyOn(manga, name).mockResolvedValue()
  }
  vi.spyOn(manga, '_pollVer').mockImplementation(() => {})
  vi.spyOn(versions, '_pollCoverage').mockImplementation(() => {})
  vi.spyOn(versions, '_pollFreshness').mockImplementation(() => {})
  const wrapper = mount(MangaModal, { global: { plugins: [pinia], stubs: { teleport: true } } })
  return { manga, versions, wrapper }
}

async function tab(wrapper, name) {
  await wrapper.findAll('.mtab').find(button => button.text().includes(name)).trigger('click')
  await nextTick()
}

function button(wrapper, text) {
  return wrapper.findAll('button').find(item => item.text().includes(text))
}

function readyVersions(manga) {
  manga.ver.phase = 'ready'
  manga.ver.loading = false
  manga.ver.versions = candidates
  manga.ver.byLang = { es: [candidates[0]], en: [candidates[1], candidates[2]] }
}

it('39 · descubre versiones, filtra idioma y repite la búsqueda sin caché', async () => {
  const { manga, wrapper } = openModal()
  await tab(wrapper, 'Versiones')
  await button(wrapper, 'Buscar versiones').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenNthCalledWith(1, '/api/transplant/versions', { title: 'Manga', anilistId: 42, currentLang: 'en', refresh: false })

  readyVersions(manga)
  await nextTick()
  wrapper.find('.vr__filter').findComponent(Select).vm.$emit('change', 'es')
  await nextTick()
  expect(wrapper.findAll('.vr__item')).toHaveLength(1)
  expect(wrapper.find('.vr__item').text()).toContain('Fuente A')

  await button(wrapper, 'Buscar de nuevo').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenNthCalledWith(2, '/api/transplant/versions', { title: 'Manga', anilistId: 42, currentLang: 'en', refresh: true })
  wrapper.unmount()
})

it('40 · muestra páginas, inicia descarga de la versión y fija o quita la principal', async () => {
  const { manga, wrapper } = openModal()
  readyVersions(manga)
  api.get.mockImplementation(async url => url.includes('preview_candidate') ? { pages: ['/sample.jpg'] } : {})
  await tab(wrapper, 'Versiones')
  const row = wrapper.findAll('.vr__item').find(item => item.text().includes('Fuente A'))
  await row.get('[data-tip="Leer páginas de muestra"]').trigger('click')
  await flushPromises()
  expect(api.get).toHaveBeenCalledWith(expect.stringContaining('/api/transplant/preview_candidate?mangaId=m1'))
  expect(row.find('.vr__prev img').attributes('src')).toBe('/sample.jpg')

  await row.get('[data-tip="Descargar de esta versión los capítulos que falten"]').trigger('click')
  await row.get('.vr__fix').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/transplant/download_version', { title: 'Manga', source: expect.objectContaining({ mangaId: 'm1', sourceId: 's1' }) })
  expect(api.post).toHaveBeenCalledWith('/api/transplant/set_primary', expect.objectContaining({ title: 'Manga', source: expect.objectContaining({ mangaId: 'm1' }), cover: '/cover.jpg', al_id: 42 }))
  await row.get('.vr__fix').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/transplant/set_primary', expect.objectContaining({ title: 'Manga', source: null }))
  wrapper.unmount()
})

it('41 · habilita A|B con dos candidatos y permite retirar uno de la bandeja', async () => {
  const { manga, wrapper } = openModal()
  readyVersions(manga)
  manga.ver.local = { height: 1400, score: 9 }
  await tab(wrapper, 'Versiones')
  const compare = () => button(wrapper, 'Comparar A|B')
  await wrapper.find('.vr__row--local [data-tip="Añadir a comparación A|B"]').trigger('click')
  expect(compare().element.disabled).toBe(true)
  await wrapper.findAll('.vr__item')[0].get('[data-tip="Añadir a comparación A|B"]').trigger('click')
  expect(compare().element.disabled).toBe(false)
  await wrapper.find('.vr__chipx').trigger('click')
  expect(compare().element.disabled).toBe(true)
  await wrapper.findAll('.vr__item')[1].get('[data-tip="Añadir a comparación A|B"]').trigger('click')
  await compare().trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/transplant/compare_pages', expect.objectContaining({ title: 'Manga', a: expect.any(Object), b: expect.any(Object) }))
  expect(manga.compareMode).toBe(true)
  wrapper.unmount()
})

it('42 · reintenta carga e imagen y conserva selectores de página separados', async () => {
  const sources = [{ sourceId: 'a', mangaId: '1', sourceName: 'A' }, { sourceId: 'b', mangaId: '2', sourceName: 'B' }]
  api.post.mockReset()
    .mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  const wrapper = mount(SourceComparison, { props: { title: 'Manga', sources } })
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('Comprueba el capítulo y reintenta')
  api.post.mockResolvedValueOnce({ urls: ['/a1.jpg', '/a2.jpg'] }).mockResolvedValueOnce({ urls: ['/b1.jpg', '/b2.jpg'] })
  await wrapper.findComponent(ErrorState).get('button').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledTimes(4)
  expect(api.post.mock.calls.slice(2).map(call => call[1].source.mangaId)).toEqual(['1', '2'])
  const selects = wrapper.findAllComponents(Select)
  selects[0].vm.$emit('update:modelValue', 1)
  selects[1].vm.$emit('update:modelValue', 1)
  await nextTick()
  expect(wrapper.findAll('img').map(image => image.attributes('src'))).toEqual(['/a2.jpg', '/b2.jpg'])
  await wrapper.find('img').trigger('error')
  const imageFailure = wrapper.findAllComponents(ErrorState).find(state => state.props('title') === 'No se pudo cargar una página')
  expect(imageFailure.exists()).toBe(true)
  await imageFailure.get('button').trigger('click')
  expect(wrapper.findAll('img')).toHaveLength(2)
  wrapper.unmount()
})

it('43 · calcula y recalcula cobertura y alterna la revisión de frescura', async () => {
  const { versions, wrapper } = openModal()
  await tab(wrapper, 'Versiones')
  await button(wrapper, 'Cobertura').trigger('click')
  await button(wrapper, 'Ver cobertura').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/transplant/coverage', { title: 'Manga', anilistId: 42, currentLang: 'en', refresh: false })

  versions.phase = 'ready'
  versions.loading = false
  versions.sources = [{ sourceKind: 'suwayomi', sourceId: 's1', mangaId: 'm1', sourceName: 'Fuente A', sourceLang: 'es', chapters: ['1'], count: 1 }]
  await nextTick()
  await button(wrapper, 'Recalcular').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/transplant/coverage', { title: 'Manga', anilistId: 42, currentLang: 'en', refresh: true })

  versions.phase = 'ready'
  versions.loading = false
  await nextTick()
  await button(wrapper, 'Revisar actualizaciones').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/transplant/check_freshness', { title: 'Manga', anilistId: 42, currentLang: 'en' })
  expect(wrapper.find('.vg__fresh').exists()).toBe(true)
  await button(wrapper, 'Revisar actualizaciones').trigger('click')
  expect(wrapper.find('.vg__fresh').exists()).toBe(false)
  wrapper.unmount()
})

it('44 · aplica sugerencias, confirma o cancela rangos y borra asignaciones', async () => {
  const { versions, wrapper } = openModal()
  await tab(wrapper, 'Versiones')
  await button(wrapper, 'Cobertura').trigger('click')
  const source = { sourceKind: 'suwayomi', sourceId: 's1', mangaId: 'm1', sourceName: 'Fuente A', sourceLang: 'es' }
  versions.title = 'Manga'
  versions.currentLang = 'en'
  versions.phase = 'ready'
  versions.sources = [{ ...source, chapters: ['1', '7'], count: 2 }]
  versions.assigned = { '1': source }
  versions.freshness = { loading: false, suggestions: [{ chapter: '7', reason: 'new', betterSource: source }] }
  await nextTick()
  await button(wrapper, 'Revisar actualizaciones').trigger('click')
  expect(wrapper.find('.vg__sug').exists()).toBe(true)
  await wrapper.find('.vg__sug button').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/transplant/assign_source', { title: 'Manga', chapters: ['7'], source })
  expect(api.post).toHaveBeenCalledWith('/api/download/download_source_chapter', expect.objectContaining({ title: 'Manga', chapter: '7', pageUrls: ['/chapter.jpg'] }))

  await wrapper.find('.vg__srcrow').get('button').trigger('click')
  const range = wrapper.findAll('.vg__rangein')
  await range[0].setValue('3')
  await range[1].setValue('8')
  await wrapper.find('.vg__rangepanel').findAll('button').find(b => b.text().includes('Aplicar')).trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenCalledWith('/api/transplant/assign_source', { title: 'Manga', range: { from: '3', to: '8' }, source })

  await wrapper.find('.vg__srcrow').get('button').trigger('click')
  await button(wrapper, 'Cancelar').trigger('click')
  expect(wrapper.find('.vg__rangepanel').exists()).toBe(false)
  await button(wrapper, 'Vaciar selección').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/transplant/assign_source', { title: 'Manga', range: 'all', chapters: undefined, source: null })
  expect(versions.assigned).toEqual({})
  wrapper.unmount()
})
