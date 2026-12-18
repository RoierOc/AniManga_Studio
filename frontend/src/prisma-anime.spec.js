// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'

vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))
vi.mock('@/stores/ui', () => ({ useUiStore: vi.fn() }))

import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import History from '@/views/anime/History.vue'
import Schedule from '@/views/anime/Schedule.vue'
import ContextMenu from '@/components/ui/ContextMenu.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Select from '@/components/ui/Select.vue'

const dayAt = (offset, hour = 12) => {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  date.setHours(hour, 0, 0, 0)
  return date.getTime() / 1000
}

function renderHistory(history, library = []) {
  const store = reactive({
    historyLoaded: true, historyError: '', history, library,
    loadHistory: vi.fn(), play: vi.fn(), openDetail: vi.fn(),
    removeHistoryEntry: vi.fn(), clearHistory: vi.fn(),
  })
  const ui = { goto: vi.fn() }
  useAnimeStore.mockReturnValue(store)
  useUiStore.mockReturnValue(ui)
  const wrapper = mount(History, { global: { stubs: { Icon: true } } })
  return { store, wrapper }
}

function renderSchedule(overrides = {}) {
  const store = reactive({
    library: [], airing: {}, airingError: '', airingLoading: false,
    seasonalPopular: [], seasonal: [{ al_id: 99 }], seasonalError: '', seasonalLoading: false,
    loadSeasonal: vi.fn(), loadAiring: vi.fn(), openDetail: vi.fn(), openPreview: vi.fn(),
    ...overrides,
  })
  useAnimeStore.mockReturnValue(store)
  const wrapper = mount(Schedule, { global: { stubs: { Icon: true, DiscoveryBanner: true } } })
  return { store, wrapper }
}

async function choose(wrapper, ariaLabel, label) {
  const select = wrapper.findAllComponents(Select).find(item => item.props('ariaLabel') === ariaLabel)
  await select.get('button').trigger('click')
  const option = [...document.body.querySelectorAll('.usel__opt')].find(item => item.textContent.trim() === label)
  expect(option, `${ariaLabel}: opción ${label}`).toBeTruthy()
  option.click()
  await nextTick()
}

async function openContext(row) {
  await row.trigger('contextmenu', { clientX: 20, clientY: 20 })
  await nextTick()
  await flushPromises()
  return document.body.querySelector('[role="menu"]')
}

describe('paridad de anime: historial y estrenos', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => null, setItem: vi.fn(), removeItem: vi.fn(),
    })
    document.documentElement.dataset.theme = 'prisma'
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.documentElement.removeAttribute('data-theme')
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('fila 10: expande y contrae registros sin perder la sesión agrupada', async () => {
    const history = [
      { anime_id: 'a', title: 'Serie', episode: 3, watched_at: dayAt(0, 14) },
      { anime_id: 'a', title: 'Serie', episode: 2, watched_at: dayAt(0, 13) },
    ]
    const { wrapper, store } = renderHistory(history)
    const session = wrapper.get('.hrow')

    expect(session.text()).toContain('Episodios 2-3')
    await session.trigger('click')
    expect(wrapper.findAll('.hrow')).toHaveLength(3)
    expect(wrapper.findAll('.hrow').map(row => row.text())).toEqual([
      expect.stringContaining('Episodios 2-3'),
      expect.stringContaining('Episodio 3'),
      expect.stringContaining('Episodio 2'),
    ])
    await wrapper.get('.hrow').trigger('click')
    expect(wrapper.findAll('.hrow')).toHaveLength(1)
    expect(store.history).toHaveLength(2)
    expect(store.play).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('fila 11: reproduce solo el episodio único y abre ficha si no hay candidato resoluble', async () => {
    const anime = { id: '42', episodes: [
      { num: 1, ep_type: 'episode', in_local: true },
      { num: 2, ep_type: 'episode', in_local: true },
      { num: 2, ep_type: 'episode', in_local: true },
    ] }
    const history = [
      { anime_id: '42', title: 'Serie', episode: 1, watched_at: dayAt(0) },
      { anime_id: '42', title: 'Serie', episode: 2, watched_at: dayAt(-1) },
      { anime_id: '42', title: 'Serie', episode: 3, watched_at: dayAt(-2) },
      { anime_id: 'gone', title: 'Ausente', episode: 4, watched_at: dayAt(-3) },
    ]
    const { wrapper, store } = renderHistory(history, [anime])
    const rows = wrapper.findAll('.hrow')
    await rows[0].trigger('click')
    expect(store.play).toHaveBeenCalledWith(anime, anime.episodes[0])
    await rows[1].trigger('click')
    await rows[2].trigger('click')
    expect(store.play).toHaveBeenCalledTimes(1)
    expect(store.openDetail).toHaveBeenCalledTimes(2)
    expect(store.openDetail).toHaveBeenCalledWith(anime)

    let menu = await openContext(rows[2])
    let play = [...menu.querySelectorAll('button')].find(button => button.textContent.includes('Reproducir episodio 3'))
    expect(play.disabled).toBe(true)
    const openSeries = [...menu.querySelectorAll('button')].find(button => button.textContent.includes('Abrir serie'))
    expect(openSeries.disabled).toBe(false)
    openSeries.click()
    await nextTick()
    expect(store.openDetail).toHaveBeenCalledTimes(3)

    menu = await openContext(rows[3])
    play = [...menu.querySelectorAll('button')].find(button => button.textContent.includes('Reproducir episodio 4'))
    expect(play.disabled).toBe(true)
    expect([...menu.querySelectorAll('button')].find(button => button.textContent.includes('Abrir serie')).disabled).toBe(true)
    wrapper.unmount()
  })

  it('fila 12: solo permite quitar registros individuales fuera de sesiones y limpiar si hay filas', async () => {
    const history = [
      { anime_id: 'a', title: 'Serie', episode: 3, watched_at: dayAt(0, 14) },
      { anime_id: 'a', title: 'Serie', episode: 2, watched_at: dayAt(0, 13) },
      { anime_id: 'b', title: 'Otra', episode: 1, watched_at: dayAt(-1) },
    ]
    const { wrapper, store } = renderHistory(history)
    const rows = wrapper.findAll('.hrow')
    let menu = await openContext(rows[0])
    expect([...menu.querySelectorAll('button')].some(button => button.textContent.includes('Quitar este registro'))).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    menu = await openContext(wrapper.findAll('.hrow').at(-1))
    const remove = [...menu.querySelectorAll('button')].find(button => button.textContent.includes('Quitar este registro'))
    expect(remove).toBeTruthy()
    remove.click()
    await nextTick()
    expect(store.removeHistoryEntry).toHaveBeenCalledWith(expect.objectContaining({ anime_id: 'b', episode: 1 }))
    await wrapper.get('.hist__head button.clear:nth-of-type(2)').trigger('click')
    expect(store.clearHistory).toHaveBeenCalledOnce()

    store.history = []
    await nextTick()
    expect(wrapper.findAll('.hist__head button.clear')).toHaveLength(1)
    wrapper.unmount()
  })

  it('filas 15–16: filtra Mi biblioteca, cambia Semana/Agenda y abre emisión propia o externa', async () => {
    const future = Math.floor(Date.now() / 1000) + 3600
    const mine = { al_id: 1, title: 'Propia' }
    const external = { al_id: 2, title: 'Externa' }
    const { wrapper, store } = renderSchedule({
      library: [mine], airing: { 1: { next_airing_at: future, next_episode: 3 } },
      seasonalPopular: [{ ...external, airing_at: future + 60, next_episode: 5 }],
    })

    expect(wrapper.findAll('.ent')).toHaveLength(2)
    await choose(wrapper, 'Contenido del calendario', 'Mi biblioteca')
    expect(wrapper.findAll('.ent')).toHaveLength(1)
    expect(wrapper.get('.ent__title').text()).toBe('Propia')
    await choose(wrapper, 'Contenido del calendario', 'Todos')
    expect(wrapper.findAll('.ent')).toHaveLength(2)
    await choose(wrapper, 'Vista del calendario', 'Agenda')
    expect(wrapper.get('.week').classes()).toContain('week--agenda')
    await choose(wrapper, 'Vista del calendario', 'Semana')
    expect(wrapper.get('.week').classes()).not.toContain('week--agenda')

    const entries = wrapper.findAll('.ent')
    await entries.find(row => row.text().includes('Propia')).trigger('click')
    await entries.find(row => row.text().includes('Externa')).trigger('click')
    expect(store.openDetail).toHaveBeenCalledWith(mine)
    expect(store.openPreview).toHaveBeenCalledWith(expect.objectContaining({ al_id: 2, title: 'Externa' }))
    wrapper.unmount()
  })

  it('fila 16: usa emisiones pasadas del día local y quita duplicados por AniList ID', async () => {
    vi.useFakeTimers()
    const now = new Date(2026, 5, 15, 16, 0, 0)
    vi.setSystemTime(now)
    const sec = date => date.getTime() / 1000
    const own = { al_id: 1, title: 'Propia' }
    const external = { al_id: 2, title: 'Externa' }
    const ownLast = sec(new Date(2026, 5, 15, 13, 0, 0))
    const externalLast = sec(new Date(2026, 5, 15, 11, 0, 0))
    const nextOwn = sec(new Date(2026, 5, 21, 10, 0, 0))
    const nextExternal = sec(new Date(2026, 5, 21, 12, 0, 0))
    const { wrapper, store } = renderSchedule({
      library: [own], airing: { 1: { last_aired_at: ownLast, last_episode: 6, next_airing_at: nextOwn, next_episode: 7 } },
      seasonalPopular: [
        { ...own, last_aired_at: ownLast - 60, last_episode: 99, airing_at: nextOwn, next_episode: 8 },
        { ...external, last_aired_at: externalLast, last_episode: 4, airing_at: nextExternal, next_episode: 5 },
      ],
    })
    const cards = wrapper.findAll('.tcard')
    expect(cards).toHaveLength(2)
    expect(cards.map(card => card.find('.tcard__title').text())).toEqual(['Propia', 'Externa'])
    expect(cards[0].text()).toContain('Episodio 6')
    expect(cards[0].get('.tcard__cd--aired').text()).toContain('hace 3h')
    expect(cards[0].get('.tcard__cd--aired').text()).not.toContain('en 6d')
    await cards[0].trigger('click')
    await cards[1].trigger('click')
    expect(store.openDetail).toHaveBeenCalledWith(own)
    expect(store.openPreview).toHaveBeenCalledWith(expect.objectContaining({ al_id: 2, title: 'Externa' }))
    wrapper.unmount()
  })

  it('fila 17: reintenta fuentes con error y solo muestra vacío sin filas, cargas ni errores', async () => {
    const failed = renderSchedule({
      seasonal: [], seasonalError: 'Temporada caída', airingError: 'Emisiones caídas',
    })
    expect(failed.wrapper.findComponent(ErrorState).exists()).toBe(true)
    expect(failed.wrapper.text()).toContain('Temporada caída')
    expect(failed.wrapper.text()).toContain('Emisiones caídas')
    expect(failed.wrapper.text()).not.toContain('No hay estrenos próximos.')
    await failed.wrapper.get('.empty-state__action button').trigger('click')
    expect(failed.store.loadSeasonal).toHaveBeenCalledTimes(2)
    expect(failed.store.loadAiring).toHaveBeenCalledTimes(2)
    failed.wrapper.unmount()

    const loading = renderSchedule({ seasonal: [], seasonalLoading: true })
    expect(loading.wrapper.text()).not.toContain('No hay estrenos próximos.')
    expect(loading.wrapper.findComponent(ErrorState).exists()).toBe(false)
    loading.wrapper.unmount()

    const empty = renderSchedule({ seasonal: [] })
    expect(empty.wrapper.get('.empty-state__title').text()).toBe('No hay estrenos próximos.')
    expect(empty.wrapper.findComponent(ErrorState).exists()).toBe(false)
    empty.wrapper.unmount()
  })
})
