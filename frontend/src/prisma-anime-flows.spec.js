// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { api } from '@/lib/api'
import { useAnimeStore } from '@/stores/anime'
import Select from '@/components/ui/Select.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Seasonal from '@/views/anime/Seasonal.vue'
import AnimeExplore from '@/views/anime/AnimeExplore.vue'
import CreatorExplorer from '@/components/anime/CreatorExplorer.vue'

let pinia
let wrappers
let get

const anime = (al_id, title, extra = {}) => ({ al_id, title, ...extra })

function requestPaths(prefix) {
  return get.mock.calls.map(([path]) => path).filter(path => path.startsWith(prefix))
}

function queryOf(path) { return new URL(path, 'http://app.test').searchParams }

function mountReal(component, options = {}) {
  const wrapper = mount(component, {
    ...options,
    attachTo: document.body,
    global: { ...options.global, plugins: [pinia, ...(options.global?.plugins || [])] },
  })
  wrappers.push(wrapper)
  return wrapper
}

function selectFor(wrapper, ariaLabel) {
  const control = wrapper.findAllComponents(Select).find(item => item.props('ariaLabel') === ariaLabel)
  expect(control, `selector «${ariaLabel}»`).toBeTruthy()
  return control
}

async function choose(wrapper, ariaLabel, value) {
  const control = selectFor(wrapper, ariaLabel)
  const item = control.props('options').find(option => String(option.value) === String(value))
  expect(item, `opción ${String(value)} de «${ariaLabel}»`).toBeTruthy()
  await control.get('button').trigger('click')
  const option = [...document.body.querySelectorAll('.usel__opt')]
    .find(button => button.textContent.trim() === item.label)
  expect(option, `opción visible «${item.label}»`).toBeTruthy()
  option.click()
  await nextTick()
}

async function openFilters(wrapper) {
  const panel = wrapper.get('details.filters-panel')
  if (!panel.element.open) await panel.get('summary').trigger('click')
  expect(panel.element.open).toBe(true)
}

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    clear: () => values.clear(),
  })
  document.body.innerHTML = ''
  document.documentElement.dataset.theme = 'prisma'
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
  wrappers = []
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  wrappers?.forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-theme')
})

describe('flujos funcionales de anime en Prisma PC', () => {
  it('fila 7: navega temporada y selector en una sola carga por interacción', async () => {
    const store = useAnimeStore()
    store.season = 'SPRING'; store.year = 2026
    store.seasonal = [anime(1, 'Temporada inicial')]
    get = vi.spyOn(api, 'get').mockImplementation(async path => {
      if (path.startsWith('/api/anime/seasonal?')) {
        const params = queryOf(path)
        const season = params.get('season') || 'SUMMER'
        const year = Number(params.get('year') || 2026)
        return { results: [anime(101, `${season} ${year}`)], season, year }
      }
      return {}
    })
    const wrapper = mountReal(Seasonal)

    await wrapper.get('[aria-label="Temporada anterior"]').trigger('click')
    await flushPromises()
    expect(store.season).toBe('WINTER')
    expect(store.year).toBe(2026)
    expect(requestPaths('/api/anime/seasonal?')).toHaveLength(1)
    expect(queryOf(requestPaths('/api/anime/seasonal?')[0]).toString()).toContain('season=WINTER')
    expect(queryOf(requestPaths('/api/anime/seasonal?')[0]).toString()).toContain('year=2026')

    await choose(wrapper, 'Temporada', 'FALL|2025')
    await flushPromises()
    const requests = requestPaths('/api/anime/seasonal?')
    expect(store.season).toBe('FALL')
    expect(store.year).toBe(2025)
    expect(requests).toHaveLength(2)
    expect(queryOf(requests[1]).get('season')).toBe('FALL')
    expect(queryOf(requests[1]).get('year')).toBe('2025')
    expect(wrapper.get('h1').text()).toBe('Otoño 2025')
  })

  it('fila 9: separa carga, error y resultados; reintenta y abre ficha desde la tarjeta', async () => {
    const store = useAnimeStore()
    const first = deferred()
    let seasonalCalls = 0
    get = vi.spyOn(api, 'get').mockImplementation(path => {
      if (path.startsWith('/api/anime/seasonal?')) {
        seasonalCalls++
        return seasonalCalls === 1
          ? first.promise
          : Promise.resolve({ results: [anime(902, 'Anime recuperado', { genres: ['Drama'] })], season: 'WINTER', year: 2026 })
      }
      return Promise.resolve({})
    })
    const wrapper = mountReal(Seasonal)
    await nextTick()
    expect(wrapper.findAllComponents(Skeleton)).toHaveLength(12)

    first.reject(new Error('AniList temporalmente no disponible'))
    await flushPromises()
    expect(wrapper.findComponent(ErrorState).exists()).toBe(true)
    expect(wrapper.get('.errst__detail').text()).toContain('AniList temporalmente no disponible')
    expect(wrapper.text()).not.toContain('Sin resultados para esta temporada.')

    await wrapper.findComponent(ErrorState).get('button').trigger('click')
    await flushPromises()
    expect(store.seasonalError).toBe('')
    const card = wrapper.get('.sc')
    expect(card.text()).toContain('Anime recuperado')
    await card.trigger('click')
    await flushPromises()
    expect(store.previewAnime).toMatchObject({ al_id: 902, title: 'Anime recuperado' })
    expect(seasonalCalls).toBe(2)
  })

  it('fila 18: conserva el borrador y aplica inclusiones y exclusiones al catálogo', async () => {
    const store = useAnimeStore()
    store.explore = [anime(1800, 'Resultado anterior')]
    store.exploreGenreList = [
      { name: 'Drama', type: 'genre' }, { name: 'Romance', type: 'genre' },
      { name: 'Josei', type: 'tag' }, { name: 'Survival', type: 'tag' },
    ]
    get = vi.spyOn(api, 'get').mockImplementation(async path => path.startsWith('/api/anilist/anime_top?')
      ? { results: [anime(1801, 'Resultado filtrado')], hasNextPage: false }
      : {})
    const wrapper = mountReal(AnimeExplore)
    await openFilters(wrapper)

    await choose(wrapper, 'Añadir género', 'Drama')
    const search = wrapper.get('.filters__search input')
    await search.setValue('josei')
    await choose(wrapper, 'Añadir temática', 'Josei')
    await search.setValue('')
    await choose(wrapper, 'Excluir temática', 'genre:Drama')
    await choose(wrapper, 'Excluir temática', 'Survival')

    expect(store.exploreGenres).toEqual([])
    expect(store.exploreTags).toEqual([])
    expect(store.exploreExcludedGenres).toEqual([])
    expect(store.exploreExcludedTags).toEqual([])
    expect(wrapper.get('[role="status"]').text()).toContain('Cambios sin aplicar')
    expect(wrapper.get('[aria-label="Géneros seleccionados"]').text()).not.toContain('Drama')

    await wrapper.get('.filters__apply').trigger('click')
    await flushPromises()
    const path = requestPaths('/api/anilist/anime_top?').at(-1)
    const params = queryOf(path)
    expect(store.exploreGenres).toEqual([])
    expect(store.exploreTags).toEqual(['Josei'])
    expect(store.exploreExcludedGenres).toEqual(['Drama'])
    expect(store.exploreExcludedTags).toEqual(['Survival'])
    expect(params.getAll('genre')).toEqual([])
    expect(params.getAll('tag')).toEqual(['Josei'])
    expect(params.getAll('exclude_genre')).toEqual(['Drama'])
    expect(params.getAll('exclude_tag')).toEqual(['Survival'])
    expect(wrapper.get('.sc__title').text()).toBe('Resultado filtrado')
  })

  it('fila 19: valida filtros avanzados, aplica la consulta y restablece sus valores', async () => {
    const store = useAnimeStore()
    store.explore = [anime(1900, 'Resultado inicial')]
    store.exploreGenreList = [{ name: 'Drama', type: 'genre' }]
    get = vi.spyOn(api, 'get').mockImplementation(async path => path.startsWith('/api/anilist/anime_top?')
      ? { results: [anime(1901, 'Resultado avanzado')], hasNextPage: false }
      : {})
    const wrapper = mountReal(AnimeExplore)
    await openFilters(wrapper)

    await wrapper.get('input[type="range"]').setValue('80')
    await choose(wrapper, 'Nota mínima', 80)
    await choose(wrapper, 'Año desde', 2024)
    await choose(wrapper, 'Año hasta', 2022)
    expect(wrapper.get('[role="alert"]').text()).toContain('no puede ser posterior')
    expect(wrapper.get('.filters__apply').element.disabled).toBe(true)
    expect(store.exploreYearFrom).toBe(0)
    expect(requestPaths('/api/anilist/anime_top?')).toHaveLength(0)

    await choose(wrapper, 'Año hasta', 2025)
    await choose(wrapper, 'Cantidad de episodios', '13')
    await choose(wrapper, 'Formato', 'MOVIE')
    await choose(wrapper, 'Estado de emisión', 'RELEASING')
    expect(wrapper.get('[role="status"]').text()).toContain('Cambios sin aplicar')
    await wrapper.get('.filters__apply').trigger('click')
    await flushPromises()

    const applied = queryOf(requestPaths('/api/anilist/anime_top?')[0])
    expect(store.exploreTagRank).toBe(80)
    expect(store.exploreMinScore).toBe(80)
    expect(store.exploreYearFrom).toBe(2024)
    expect(store.exploreYearTo).toBe(2025)
    expect(store.exploreEpisodeLimit).toBe('13')
    expect(store.exploreFormat).toBe('MOVIE')
    expect(store.exploreStatus).toBe('RELEASING')
    expect(applied.get('tag_rank')).toBe('80')
    expect(applied.get('min_score')).toBe('80')
    expect(applied.get('year_from')).toBe('2024')
    expect(applied.get('year_to')).toBe('2025')
    expect(applied.get('episode_limit')).toBe('13')
    expect(applied.get('format')).toBe('MOVIE')
    expect(applied.get('status')).toBe('RELEASING')

    await wrapper.get('.filters__actions button[type="button"]').trigger('click')
    await flushPromises()
    expect(store.exploreTagRank).toBe(60)
    expect(store.exploreMinScore).toBe(0)
    expect(store.exploreYearFrom).toBe(0)
    expect(store.exploreYearTo).toBe(0)
    expect(store.exploreEpisodeLimit).toBe('')
    expect(store.exploreFormat).toBe('')
    expect(store.exploreStatus).toBe('')
    expect(requestPaths('/api/anilist/anime_top?')).toHaveLength(2)
  })

  it('fila 20: muestra motivos, abre la referencia, sale de similares y ordena el ranking normal', async () => {
    const store = useAnimeStore()
    const reference = anime(2000, 'Referencia', { episodes: 24, genres: ['Drama'], tags: [{ name: 'Josei', rank: 90 }] })
    const similar = anime(2001, 'Anime parecido', { episodes: 12, genres: ['Drama'], tags: [{ name: 'Josei', rank: 80 }] })
    store.explore = [similar]
    store.exploreReference = reference
    store.exploreGenreList = [{ name: 'Drama', type: 'genre' }]
    get = vi.spyOn(api, 'get').mockImplementation(async path => {
      if (path.startsWith('/api/anilist/anime_top?')) return { results: [anime(2002, 'Catálogo normal')], hasNextPage: false }
      if (path.endsWith('/recommendations/2000')) return []
      return {}
    })
    const wrapper = mountReal(AnimeExplore)

    expect(wrapper.get('.expl__reason').text()).toContain('En común: Drama · Josei')
    expect(wrapper.get('.expl__reason').text()).toContain('Menos episodios')
    expect(wrapper.find('.sc__rank').exists()).toBe(false)
    await wrapper.get('.expl__reference button').trigger('click')
    await flushPromises()
    expect(store.previewAnime).toMatchObject({ al_id: 2000, title: 'Referencia' })

    await wrapper.get('.expl__reference button:last-of-type').trigger('click')
    await flushPromises()
    expect(store.exploreReference).toBeNull()
    expect(queryOf(requestPaths('/api/anilist/anime_top?').at(-1)).has('exclude_id')).toBe(false)
    expect(wrapper.get('.sc__rank').text()).toBe('#1')

    await openFilters(wrapper)
    await choose(wrapper, 'Orden del catálogo', 'popularity')
    await flushPromises()
    const path = requestPaths('/api/anilist/anime_top?').at(-1)
    expect(queryOf(path).get('sort')).toBe('POPULARITY_DESC')
    expect(wrapper.get('.sc__title').text()).toBe('Catálogo normal')
    expect(wrapper.find('.sc__rank').exists()).toBe(false)
  })

  it('fila 21: bloquea paginación, conserva la página anterior y reintenta la página fallida', async () => {
    const store = useAnimeStore()
    const first = anime(2100, 'Página uno')
    store.explore = [first]
    store.exploreHasNext = true
    store.explorePage = 1
    store.exploreGenreList = [{ name: 'Drama', type: 'genre' }]
    const failedPage = deferred()
    let pageTwoCalls = 0
    get = vi.spyOn(api, 'get').mockImplementation(path => {
      if (path.startsWith('/api/anilist/anime_top?')) {
        if (queryOf(path).get('page') === '2') {
          pageTwoCalls++
          return pageTwoCalls === 1
            ? failedPage.promise
            : Promise.resolve({ results: [anime(2101, 'Página dos')], hasNextPage: false })
        }
      }
      return Promise.resolve({})
    })
    const wrapper = mountReal(AnimeExplore)

    await wrapper.get('.morebtn').trigger('click')
    expect(wrapper.get('.morebtn').element.disabled).toBe(true)
    failedPage.reject(new Error('Falló la página dos'))
    await flushPromises()
    expect(store.explore).toEqual([first])
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Página uno'])
    expect(wrapper.findComponent(ErrorState).text()).toContain('Falló la página dos')

    await wrapper.findComponent(ErrorState).get('button').trigger('click')
    await flushPromises()
    expect(store.explore.map(item => item.title)).toEqual(['Página uno', 'Página dos'])
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Página uno', 'Página dos'])
    expect(wrapper.findComponent(ErrorState).exists()).toBe(false)
    expect(requestPaths('/api/anilist/anime_top?').map(path => queryOf(path).get('page'))).toEqual(['2', '2'])
  })

  it('fila 22: cambia creador, filtra obras y reintenta la ampliación conservando resultados', async () => {
    const pageTwo = deferred()
    let secondCreatorPageTwoCalls = 0
    get = vi.spyOn(api, 'get').mockImplementation(path => {
      if (path === '/api/anime/creators/2200') return Promise.resolve({ creators: [
        { kind: 'staff', id: 11, name: 'Directora Uno', role: 'Dirección' },
        { kind: 'studio', id: 22, name: 'Estudio Dos', role: 'Estudio' },
      ] })
      if (path === '/api/anime/creator/staff/11?sort=score&page=1') return Promise.resolve({
        results: [anime(2211, 'Drama inicial', { genres: ['Drama'] }), anime(2212, 'Comedia inicial', { genres: ['Comedy'] })], hasNextPage: true,
      })
      if (path === '/api/anime/creator/staff/11?sort=popularity&page=1') return Promise.resolve({
        results: [anime(2213, 'Drama popular', { genres: ['Drama'] }), anime(2214, 'Comedia popular', { genres: ['Comedy'] })], hasNextPage: true,
      })
      if (path === '/api/anime/creator/studio/22?sort=score&page=1') return Promise.resolve({
        results: [anime(2221, 'Comedia del estudio', { genres: ['Comedy'] }), anime(2222, 'Drama del estudio', { genres: ['Drama'] })], hasNextPage: true,
      })
      if (path === '/api/anime/creator/studio/22?sort=score&page=2') {
        secondCreatorPageTwoCalls++
        return secondCreatorPageTwoCalls === 1 ? pageTwo.promise : Promise.resolve({
          results: [anime(2221, 'Comedia del estudio', { genres: ['Comedy'] }), anime(2223, 'Obra añadida', { genres: ['Drama'] })], hasNextPage: false,
        })
      }
      return Promise.resolve({})
    })
    const wrapper = mountReal(CreatorExplorer, { props: { alId: 2200 } })
    await flushPromises()

    const creators = wrapper.findAll('.creators__people button')
    await creators[0].trigger('click')
    await flushPromises()
    await choose(wrapper, 'Género de obras cargadas', 'Drama')
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Drama inicial'])
    await choose(wrapper, 'Orden de obras del creador', 'popularity')
    await flushPromises()
    expect(requestPaths('/api/anime/creator/staff/11?')).toContain('/api/anime/creator/staff/11?sort=popularity&page=1')

    await wrapper.findAll('.creators__people button')[1].trigger('click')
    await flushPromises()
    expect(selectFor(wrapper, 'Orden de obras del creador').get('button').text()).toContain('Mejor puntuadas')
    expect(selectFor(wrapper, 'Género de obras cargadas').get('button').text()).toContain('Todos los géneros')
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Comedia del estudio', 'Drama del estudio'])

    await wrapper.get('.creators__more').trigger('click')
    expect(wrapper.get('.creators__more').element.disabled).toBe(true)
    pageTwo.reject(new Error('Falló la ampliación'))
    await flushPromises()
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Comedia del estudio', 'Drama del estudio'])
    expect(wrapper.findComponent(ErrorState).text()).toContain('Falló la ampliación')
    await wrapper.findComponent(ErrorState).get('button').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.sc__title').map(node => node.text())).toEqual(['Comedia del estudio', 'Drama del estudio', 'Obra añadida'])
    expect(wrapper.findComponent(ErrorState).exists()).toBe(false)
    expect(requestPaths('/api/anime/creator/studio/22?')).toEqual([
      '/api/anime/creator/studio/22?sort=score&page=1',
      '/api/anime/creator/studio/22?sort=score&page=2',
      '/api/anime/creator/studio/22?sort=score&page=2',
    ])
  })
})

it('fila 8: recarga por orden y filtra o restablece géneros sin consultar de nuevo', async () => {
  const store = useAnimeStore()
  const results = [anime(101, 'Primera', { genres: ['Drama'] }), anime(102, 'Segunda', { genres: ['Comedy'] })]
  store.seasonal = results
  get = vi.spyOn(api, 'get').mockResolvedValue({ results, season: 'SPRING', year: 2026 })
  const w = mountReal(Seasonal)
  for (const button of w.findAll('[aria-label="Orden de temporada"] button')) {
    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-pressed')).toBe('true')
  }
  const paths = () => requestPaths('/api/anime/seasonal?')
  expect(paths().map(url => queryOf(url).get('sort'))).toEqual(['score', 'popularity', 'trending'])
  const drama = w.findAll('.gchip').find(button => button.text() === 'Drama')
  for (const clear of [drama, w.get('.gchip')]) {
    await drama.trigger('click')
    expect(w.findAll('.sc')).toHaveLength(1)
    expect(w.get('.sc').text()).toContain('Primera')
    await clear.trigger('click')
    expect(w.findAll('.sc')).toHaveLength(2)
  }
  expect(paths()).toHaveLength(3)
})
