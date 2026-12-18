// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'

const { playNative } = vi.hoisted(() => ({ playNative: vi.fn() }))

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() } }))
vi.mock('@/stores/anime', () => ({
  useAnimeStore: () => ({ nativePlayer: null, player: null, playNative }),
}))

import { api } from '@/lib/api'
import { useMediaStore } from '@/stores/media'
import MediaSearch from '@/views/media/MediaSearch.vue'
import MediaDiscover from '@/views/media/MediaDiscover.vue'
import MediaDetail from '@/views/media/MediaDetail.vue'
import { ANIME_EPISODE_PAGE_SIZE } from '@/lib/animeEpisodeWindow'

let pinia
const mounted = []

function mediaStore() {
  pinia = createPinia()
  setActivePinia(pinia)
  return useMediaStore()
}

function view(component, props = {}) {
  const wrapper = mount(component, {
    props,
    global: { plugins: [pinia], stubs: { SubtitleManagerButton: true } },
  })
  mounted.push(wrapper)
  return wrapper
}

function button(wrapper, label) {
  const found = wrapper.findAll('button').find(el => el.text().replace(/\s+/g, ' ').trim() === label)
  if (!found) throw new Error(`No se encontró el botón «${label}»`)
  return found
}

async function chooseSelect(wrapper, label, option) {
  const index = { 'Género': 0, 'Año de estreno': 1, 'Nota mínima': 2 }[label]
  const control = wrapper.findAll('.usel__btn')[index]
  if (!control) throw new Error(`No se encontró el selector «${label}»`)
  await control.trigger('click')
  await flushPromises()
  const choice = [...document.querySelectorAll('[role="option"]')]
    .find(el => el.textContent.replace(/\s+/g, ' ').trim() === option)
  if (!choice) throw new Error(`No se encontró la opción «${option}» de «${label}»`)
  choice.querySelector('button').click()
  await flushPromises()
}

const seriesItem = (id = 12) => ({
  id, kind: 'series', title: `Serie ${id}`, have: 2, total: 4, overview: 'Sinopsis de ejemplo',
})

function episodeData() {
  return [
    { id: 101, season: 10, num: 1, title: 'Décima', has_file: false, watched: false },
    { id: 1, season: 0, num: 1, title: 'Especial', has_file: true, watched: false, path: '/private/special.mkv' },
    { id: 2, season: 2, num: 1, title: 'Piloto', has_file: true, watched: true, path: '/private/pilot.mkv' },
    { id: 3, season: 2, num: 2, title: 'Final', has_file: true, watched: false, path: '/private/final.mkv' },
    { id: 4, season: 2, num: 3, title: 'Bonus', has_file: false, watched: false },
  ]
}

function episodesApi(episodes) {
  api.get.mockImplementation(async url => url.includes('/episodes') ? { episodes } : {})
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  Element.prototype.scrollIntoView ||= function () {}
  localStorage.clear()
  vi.clearAllMocks()
  api.get.mockReset().mockResolvedValue({})
  api.post.mockReset().mockResolvedValue({})
  playNative.mockReset()
})

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  vi.unstubAllGlobals()
})

describe('flujos funcionales de Cine en Prisma', () => {
  it('fila 9: busca películas, abre el catálogo tipado y refleja el alta pendiente y confirmada', async () => {
    const store = mediaStore()
    const entry = { id: 42, kind: 'movie', ext_id: 'tmdb:7', title: 'Arrival', have: 1, total: 1 }
    api.get.mockImplementation(async url => {
      if (url.startsWith('/api/media/search?')) return { results: [{ ext_id: 'tmdb:7', kind: 'movie', title: 'Arrival' }] }
      if (url === '/api/media/status') return {}
      if (url === '/api/media/library') return { series: [], movies: [entry] }
      return {}
    })

    const wrapper = view(MediaSearch)
    await button(wrapper, 'Películas').trigger('click')
    const input = wrapper.get('input[type="search"]')
    await input.setValue('Arrival')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.get).toHaveBeenCalledWith('/api/media/search?q=Arrival&kind=movie')

    const card = wrapper.get('.mcard')
    await card.trigger('click')
    expect(store.detail).toMatchObject({ catalog: true, kind: 'movie', id: 'ext:tmdb:7' })
    store.closeDetail()

    let finishAdd
    api.post.mockImplementation(() => new Promise(resolve => { finishAdd = resolve }))
    await card.get('.mcard__act--play').trigger('click')
    await flushPromises()
    expect(card.text()).toContain('Añadiendo')
    expect(api.post).toHaveBeenCalledWith('/api/media/add', { kind: 'movie', id: 'tmdb:7' })

    finishAdd({ title: 'Arrival', entry })
    await flushPromises()
    expect(card.text()).toContain('Ya la tienes')
    expect(card.get('.mcard__act--play').element.disabled).toBe(true)
    expect(store.movies).toContainEqual(entry)
  })

  it('fila 10: cambia lista, tipo y filtros de Descubrir; el género se limpia al cambiar de tipo', async () => {
    const store = mediaStore()
    const urls = []
    const discoverUrls = []
    api.get.mockImplementation(async url => {
      urls.push(url)
      if (url.startsWith('/api/media/genres?')) return [{ id: 18, name: 'Drama' }]
      if (url.startsWith('/api/media/discover?')) {
        discoverUrls.push(url)
        return { results: [{ tmdb_id: urls.length, title: 'Resultado' }], total_pages: 1 }
      }
      return {}
    })

    const wrapper = view(MediaDiscover)
    await flushPromises()
    await button(wrapper, 'Populares').trigger('click')
    await flushPromises()
    await button(wrapper, 'Mejor valoradas').trigger('click')
    await flushPromises()
    await chooseSelect(wrapper, 'Género', 'Drama')
    await chooseSelect(wrapper, 'Año de estreno', String(new Date().getFullYear()))
    await chooseSelect(wrapper, 'Nota mínima', '8 o más')
    expect(discoverUrls.at(-1)).toContain('kind=series&list=top')
    expect(discoverUrls.at(-1)).toContain('genre=18')
    expect(discoverUrls.at(-1)).toContain(`year=${new Date().getFullYear()}`)
    expect(discoverUrls.at(-1)).toContain('score=8')

    await wrapper.findAll('.mdisc .sorts button').find(el => el.text().trim() === 'Películas').trigger('click')
    await flushPromises()
    expect(discoverUrls.at(-1)).toContain('kind=movie&list=top')
    expect(discoverUrls.at(-1)).not.toContain('genre=')
    expect(discoverUrls.at(-1)).toContain('score=8')
    expect(wrapper.findAll('.usel__btn')[0].text()).toContain('Todos los géneros')

    await chooseSelect(wrapper, 'Género', 'Drama')
    const requestCount = discoverUrls.length
    await wrapper.findAll('.mdisc .sorts button').find(el => el.text().trim() === 'Películas').trigger('click')
    await flushPromises()
    expect(discoverUrls).toHaveLength(requestCount)
    expect(store.discoverGenre).toBe('18')
  })

  it('fila 12: la ficha de catálogo permite alta con espera y no muestra controles de gestión local', async () => {
    const store = mediaStore()
    const entry = { id: 33, kind: 'series', ext_id: 77, title: 'Nueva serie', have: 0, total: 8 }
    store.openCatalog({ ext_id: 77, kind: 'series', title: 'Nueva serie', overview: 'Sinopsis' })
    api.get.mockImplementation(async url => url === '/api/media/library'
      ? { series: [entry], movies: [] } : {})
    let finishAdd
    api.post.mockImplementation(() => new Promise(resolve => { finishAdd = resolve }))

    const wrapper = view(MediaDetail, { item: store.detail })
    await flushPromises()
    expect(button(wrapper, 'Añadir a biblioteca').exists()).toBe(true)
    expect(wrapper.find('.dtabs').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Mantenimiento"]').exists()).toBe(false)

    await button(wrapper, 'Añadir a biblioteca').trigger('click')
    await flushPromises()
    expect(button(wrapper, 'Añadiendo…').element.disabled).toBe(true)
    finishAdd({ title: 'Nueva serie', entry })
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/media/add', { kind: 'series', id: 77 })
    expect(store.detail).toMatchObject({ id: 33, kind: 'series', title: 'Nueva serie' })
  })

  it('fila 14: informa el error, permite reintentar y ordena temporadas con sus contadores', async () => {
    mediaStore()
    const episodes = episodeData()
    let calls = 0
    api.get.mockImplementation(async url => {
      if (url.includes('/episodes')) {
        calls++
        if (calls === 1) throw new Error('Sonarr sin conexión')
        return { episodes }
      }
      return {}
    })
    const wrapper = view(MediaDetail, { item: seriesItem(14), key: 'media:14' })
    await flushPromises()
    expect(wrapper.text()).toContain('Sonarr sin conexión')
    expect(button(wrapper, 'Reintentar').exists()).toBe(true)
    await button(wrapper, 'Detalles').trigger('click')
    expect(wrapper.get('.info__ov').text()).toContain('Sinopsis de ejemplo')
    expect(wrapper.text()).not.toContain('Sonarr sin conexión')
    await button(wrapper, 'Episodios').trigger('click')

    await button(wrapper, 'Reintentar').trigger('click')
    await flushPromises()
    await button(wrapper, 'Episodios').trigger('click')
    const seasons = wrapper.findAll('.mdet > .toolbar')[0].findAll('.filters .pill').map(el => el.text().replace(/\s+/g, ' ').trim())
    expect(seasons.map(text => text.replace(/\s+\d+\/\d+$/, ''))).toEqual(['Especiales', 'Temporada 2', 'Temporada 10'])
    expect(seasons.find(text => text.startsWith('Temporada 2'))).toContain('2/3')
    expect(wrapper.text()).toContain('Piloto')
    await button(wrapper, 'Temporada 10 0/1').trigger('click')
    expect(wrapper.text()).toContain('Décima')
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('fila 15: combina temporada, pendientes y búsqueda; limpia el vacío y recuerda filtros por obra', async () => {
    mediaStore()
    episodesApi(episodeData())
    const item = seriesItem(15)
    let wrapper = view(MediaDetail, { item, key: 'media:15' })
    await flushPromises()

    await button(wrapper, 'Pendientes').trigger('click')
    expect(wrapper.findAll('.ep__title').map(el => el.text()).join(' ')).toContain('Final')
    expect(wrapper.findAll('.ep__title').map(el => el.text()).join(' ')).toContain('Bonus')
    expect(wrapper.findAll('.ep__title').map(el => el.text()).join(' ')).not.toContain('Piloto')
    await wrapper.get('input[placeholder="Buscar episodio…"]').setValue('Final')
    expect(wrapper.findAll('.ep__title')).toHaveLength(1)
    expect(wrapper.text()).toContain('Final')
    await wrapper.get('input[placeholder="Buscar episodio…"]').setValue('no existe')
    expect(wrapper.text()).toContain('No hay episodios con estos filtros')
    await button(wrapper, 'Limpiar filtros').trigger('click')
    expect(wrapper.get('input[placeholder="Buscar episodio…"]').element.value).toBe('')
    expect(wrapper.findAll('.ep__title')).toHaveLength(3)

    await button(wrapper, 'Temporada 10 0/1').trigger('click')
    await button(wrapper, 'Pendientes').trigger('click')
    await wrapper.get('input[placeholder="Buscar episodio…"]').setValue('Décima')
    wrapper.unmount()
    mounted.splice(mounted.indexOf(wrapper), 1)

    wrapper = view(MediaDetail, { item, key: 'media:15-remount' })
    await flushPromises()
    expect(wrapper.get('input[placeholder="Buscar episodio…"]').element.value).toBe('Décima')
    expect(button(wrapper, 'Pendientes').attributes('class')).toContain('is-active')
    expect(wrapper.findAll('.ep__title')).toHaveLength(1)
    expect(wrapper.text()).toContain('Décima')

    wrapper.unmount()
    mounted.splice(mounted.indexOf(wrapper), 1)
    wrapper = view(MediaDetail, { item: seriesItem(99) })
    await flushPromises()
    expect(wrapper.get('input[placeholder="Buscar episodio…"]').element.value).toBe('')
    expect(button(wrapper, 'Todos').attributes('class')).toContain('is-active')
  })

  it('fila 16: pagina episodios, alterna lista/tarjetas y solo reproduce miniaturas descargadas', async () => {
    mediaStore()
    const episodes = Array.from({ length: ANIME_EPISODE_PAGE_SIZE + 5 }, (_, index) => ({
      id: index + 1, season: 2, num: index + 1, title: `Episodio ${index + 1}`,
      has_file: index !== 1, watched: false, ...(index !== 1 ? { path: `/private/${index + 1}.mkv` } : {}),
    }))
    episodes.push({ id: 999, season: 10, num: 1, title: 'Otra temporada', has_file: true, path: '/private/other.mkv' })
    episodesApi(episodes)
    const wrapper = view(MediaDetail, { item: { ...seriesItem(16), have: episodes.length, total: episodes.length } })
    await flushPromises()

    expect(wrapper.findAll('.ep')).toHaveLength(ANIME_EPISODE_PAGE_SIZE)
    await button(wrapper, `Mostrar más episodios · ${ANIME_EPISODE_PAGE_SIZE} / ${ANIME_EPISODE_PAGE_SIZE + 5}`).trigger('click')
    expect(wrapper.findAll('.ep')).toHaveLength(ANIME_EPISODE_PAGE_SIZE + 5)

    await wrapper.get('button[aria-label="Lista"]').trigger('click')
    expect(wrapper.get('.eps').classes()).not.toContain('eps--cards')
    await wrapper.get('button[aria-label="Tarjetas"]').trigger('click')
    expect(wrapper.get('.eps').classes()).toContain('eps--cards')

    await button(wrapper, 'Descargados').trigger('click')
    expect(wrapper.findAll('.ep')).toHaveLength(ANIME_EPISODE_PAGE_SIZE)
    const missing = wrapper.find('button[aria-label^="No descargado"]')
    expect(missing.exists()).toBe(false)
    await button(wrapper, 'Todos').trigger('click')
    expect(wrapper.find('button[aria-label^="No descargado"]').element.disabled).toBe(true)
    expect(playNative).not.toHaveBeenCalled()
    await wrapper.find('button[aria-label^="Reproducir"]').trigger('click')
    expect(playNative).toHaveBeenCalledOnce()

    await button(wrapper, 'Temporada 10 1/1').trigger('click')
    await wrapper.findAll('.mdet > .toolbar')[0].findAll('.filters .pill').find(el => el.text().includes('Temporada 2')).trigger('click')
    expect(wrapper.findAll('.ep')).toHaveLength(ANIME_EPISODE_PAGE_SIZE)
  })
})
