// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'

const { api, playNative } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() },
  playNative: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ api }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: () => ({ playNative, translateSubs: vi.fn() }) }))

import MediaDetail from '@/views/media/MediaDetail.vue'
import ReleasePicker from '@/views/media/ReleasePicker.vue'
import SubtitleManagerButton from '@/components/subtitle/SubtitleManagerButton.vue'
import { useMediaStore } from '@/stores/media'
import { useUiStore } from '@/stores/ui'
import { useSubBatchStore } from '@/stores/subbatch'

const mounted = []
let pinia
const movie = (extra = {}) => ({ id: 31, kind: 'movie', title: 'Película', have: 1, total: 1, runtime: 100, tmdb_id: 531, ...extra })
const series = (extra = {}) => ({ id: 42, kind: 'series', title: 'Serie', have: 2, total: 3, tmdb_id: 842, ...extra })
const eps = [
  { id: 1, season: 1, num: 1, title: 'Primero', has_file: true, watched: false, path: '/fake/1.mkv', duration: 1800 },
  { id: 2, season: 1, num: 2, title: 'A medias', has_file: true, watched: false, pos: 700, path: '/fake/2.mkv', duration: 1800 },
  { id: 3, season: 2, num: 1, title: 'Otro', has_file: true, watched: false, path: '/fake/3.mkv', duration: 1800 },
]

function setup() {
  pinia = createPinia()
  setActivePinia(pinia)
  const store = useMediaStore()
  const ui = useUiStore()
  vi.spyOn(ui, 'confirm').mockResolvedValue(false)
  api.get.mockImplementation(async url => url.includes('/episodes') ? { episodes: eps }
    : url.includes('/related?') ? { collection: null, recommendations: [] } : {})
  const view = (item) => {
    const wrapper = mount(MediaDetail, { props: { item }, global: { plugins: [pinia] } })
    mounted.push(wrapper)
    return wrapper
  }
  return { store, ui, view }
}
function button(wrapper, label) {
  const found = wrapper.findAll('button').find(node => node.text().replace(/\s+/g, ' ').trim() === label)
  if (!found) throw new Error(`No se encontró el botón «${label}»`)
  return found
}
async function maintenance(wrapper) {
  await wrapper.get('[aria-label="Mantenimiento"]').trigger('click')
  await flushPromises()
}
function menuItem(label) {
  const found = [...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.includes(label))
  if (!found) throw new Error(`No se encontró la acción «${label}»`)
  return found
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockReset().mockResolvedValue({})
  api.post.mockReset().mockResolvedValue({})
  api.put.mockReset().mockResolvedValue({})
  api.del.mockReset().mockResolvedValue({})
  playNative.mockReset()
})
afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ficha de Cine · acciones reales', () => {
  it('fila 13: reproduce película y prioriza episodio regular a medias frente al primero pendiente', async () => {
    const { store, view } = setup()
    const playEpisode = vi.spyOn(store, 'playEpisode').mockImplementation(() => {})
    const serie = view(series())
    await flushPromises()
    expect(button(serie, 'Continuar 1x02').exists()).toBe(true)
    await button(serie, 'Continuar 1x02').trigger('click')
    expect(playEpisode).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), expect.objectContaining({ id: 2 }), eps)

    const peli = view(movie())
    await button(peli, 'Ver ahora').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith('/api/media/movie/31/file')
    api.get.mockResolvedValueOnce({ path: '/fake/movie.mkv', pos: 0, duration: 6000 })
    await button(peli, 'Ver ahora').trigger('click')
    await flushPromises()
    expect(playNative).toHaveBeenCalledWith(expect.objectContaining({ title: 'Película' }), expect.objectContaining({ local_path: '/fake/movie.mkv' }), 0, expect.objectContaining({ progressKey: 'movie:31' }))
  })

  it('fila 17: registra visto, abre subtítulos y limita el lote a episodios descargados regulares', async () => {
    const { store, view } = setup()
    const wrapper = view(series())
    await flushPromises()
    await wrapper.get('[aria-label="Marcar como visto · 1x01"]').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/media/progress', expect.objectContaining({ key: 'series:42:1', ended: true, title: 'Serie', episode: 1 }))

    const openSubs = vi.spyOn(store, 'openSubs').mockImplementation(() => {})
    await wrapper.get('[aria-label="Subtítulos · 1x01"]').trigger('click')
    expect(openSubs).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), expect.objectContaining({ id: 1 }))
    const subButton = wrapper.findComponent(SubtitleManagerButton)
    subButton.vm.$emit('open')
    const batch = useSubBatchStore()
    expect(batch.items).toEqual([
      expect.objectContaining({ episode: 1, season: 1, series_id: 42, path: '/fake/1.mkv' }),
      expect.objectContaining({ episode: 2, season: 1, series_id: 42, path: '/fake/2.mkv' }),
      expect.objectContaining({ episode: 1, season: 2, series_id: 42, path: '/fake/3.mkv' }),
    ])
  })

  it('fila 18: configura torrent para temporada, episodio y película con consulta de respaldo', async () => {
    const { view } = setup()
    const wrapper = view(series())
    await flushPromises()
    await button(wrapper, 'Descargar temporada').trigger('click')
    expect(wrapper.findComponent(ReleasePicker).props()).toMatchObject({ kind: 'season', id: 42, season: 1, query: 'Serie S01' })
    await wrapper.get('[aria-label="Cerrar"]').trigger('click')
    await wrapper.get('[aria-label="Elegir torrent · 1x02"]').trigger('click')
    expect(wrapper.findComponent(ReleasePicker).props()).toMatchObject({ kind: 'episode', id: 2, query: 'Serie S01E02' })

    const peli = view(movie({ year: 2024 }))
    await button(peli, 'Elegir torrent').trigger('click')
    expect(peli.findComponent(ReleasePicker).props()).toMatchObject({ kind: 'movie', id: 31, query: 'Película 2024' })
  })

  it('fila 19: liberar espacio permite cancelar cada confirmación y borra el alcance confirmado', async () => {
    const { ui, store, view } = setup()
    const freeSpace = vi.spyOn(store, 'freeSpace').mockResolvedValue({ deleted: 1 })
    const wrapper = view(series({ size: 1024 }))
    await flushPromises()
    await maintenance(wrapper)
    menuItem('Liberar').click()
    await flushPromises()
    expect(ui.confirm).toHaveBeenCalledTimes(2)
    expect(freeSpace).not.toHaveBeenCalled()

    ui.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await maintenance(wrapper)
    menuItem('Liberar').click()
    await flushPromises()
    expect(ui.confirm).toHaveBeenCalledTimes(2)
    expect(freeSpace).not.toHaveBeenCalled()

    ui.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(true)
    await maintenance(wrapper)
    menuItem('Liberar').click()
    await flushPromises()
    expect(freeSpace).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), { season: 1 })
    expect(ui.confirm.mock.calls[0][0]).toMatchObject({ title: 'Liberar espacio', confirmLabel: 'Sólo la T1', cancelLabel: 'La serie entera' })
    expect(ui.confirm.mock.calls[1][0].body).toContain('tu progreso se conservan')
  })

  it('fila 20: la primera cancelación aborta y la segunda decisión define deleteFiles', async () => {
    const { ui, store, view } = setup()
    const remove = vi.spyOn(store, 'removeFromLibrary').mockResolvedValue()
    const wrapper = view(movie())
    await maintenance(wrapper)
    menuItem('Quitar de la biblioteca').click()
    await flushPromises()
    expect(ui.confirm).toHaveBeenCalledTimes(1)
    expect(remove).not.toHaveBeenCalled()

    ui.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(true)
    await maintenance(wrapper)
    menuItem('Quitar de la biblioteca').click()
    await flushPromises()
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }), { deleteFiles: true })

    remove.mockClear()
    ui.confirm.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await maintenance(wrapper)
    menuItem('Quitar de la biblioteca').click()
    await flushPromises()
    expect(remove).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }), { deleteFiles: false })
  })

  it('fila 21: ordena saga, marca obra actual y propia; añade recomendación y muestra datos parciales o fallidos', async () => {
    const { store, view } = setup()
    store.loaded = true
    store.movies = [{ id: 99, kind: 'movie', tmdb_id: 900, title: 'Ya está' }]
    const own = movie({ id: 77, tmdb_id: 701, title: 'Actual' })
    api.get.mockImplementation(async url => url.includes('/related?') ? {
      collection: { name: 'Saga', items: [
        { tmdb_id: 900, kind: 'movie', title: 'Ya está' },
        { tmdb_id: 701, kind: 'movie', title: 'Actual' },
        { tmdb_id: 800, kind: 'movie', title: 'Anterior' },
      ] },
      recommendations: [{ tmdb_id: 801, kind: 'movie', title: 'Recomendada', year: 2023 }],
      errors: { recommendations: 'parcial' },
    } : {})
    const wrapper = view(own)
    await flushPromises()
    expect(wrapper.findAll('.rel__row')[0].findAll('.mcard').map(card => card.text())).toEqual(expect.arrayContaining([
      expect.stringContaining('ESTÁS AQUÍ'), expect.stringContaining('LA TIENES'),
    ]))
    const sagaCards = wrapper.findAll('.rel__row')[0].findAll('.mcard')
    expect(sagaCards.map(card => card.find('.mcard__title').text())).toEqual(['Ya está', 'Actual', 'Anterior'])
    expect(button(sagaCards[0], 'Ya la tienes').element.disabled).toBe(true)
    await sagaCards[1].find('.mcard__act--play').trigger('click')
    expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('/api/media/resolve?'))

    const rec = wrapper.findAll('.rel__row')[1]
    api.get.mockImplementation(async url => url.startsWith('/api/media/resolve?') ? { match: { ext_id: 'radarr-1' } } : {})
    await button(rec, 'Añadir').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith(expect.stringContaining('/api/media/resolve?kind=movie&tmdb_id=801'))
    expect(api.post).toHaveBeenCalledWith('/api/media/add', expect.objectContaining({ kind: 'movie', id: 'radarr-1' }))
    expect(wrapper.text()).toContain('Parte de la información relacionada no está disponible ahora.')

    api.get.mockRejectedValueOnce(new Error('TMDB caído'))
    const failed = view(movie({ id: 88, tmdb_id: 988 }))
    await flushPromises()
    expect(failed.text()).toContain('No se pudo cargar la información relacionada.')
  })
})
