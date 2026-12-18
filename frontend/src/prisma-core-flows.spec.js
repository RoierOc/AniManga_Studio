// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))

import { useAnimeStore } from '@/stores/anime'
import { useAnimeExperienceStore } from '@/stores/animeExperience'
import { useTagsStore } from '@/stores/tags'
import { useUiStore } from '@/stores/ui'
import AnimeLibrary from '@/views/anime/AnimeLibrary.vue'
import EpisodeHoverPreview from '@/components/anime/EpisodeHoverPreview.vue'
import HeroBanner from '@/components/anime/HeroBanner.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'

let wrappers = []
let uiStores = []
let libraryResponse = []

function responseFor(path) {
  if (path === '/api/tags') return { anime: {}, manga: {}, media: {} }
  if (path === '/api/anime/experience') return { hidden: {} }
  if (path === '/api/anime/library?startup=1' || path === '/api/anime/library' || path === '/api/anime/library?summary=1') return libraryResponse
  if (path === '/api/anime/airing') return {}
  if (path === '/api/for_you/anime') return []
  if (path.startsWith('/api/anime/seasonal?')) return { results: [], season: '', year: 0 }
  return []
}

function entry(id, title, overrides = {}) {
  return {
    id, title, status: 'watching', format: 'TV', episodes: [],
    genres: [], gen_tags: [], total_episodes: 0, downloaded_count: 0,
    last_watched_at: 0, ...overrides,
  }
}

function stores(seed = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const anime = useAnimeStore(pinia)
  const ui = useUiStore(pinia)
  const tags = useTagsStore(pinia)
  const experience = useAnimeExperienceStore(pinia)
  if (seed.library) anime.library = seed.library
  if (seed.libFilter) anime.libFilter = seed.libFilter
  if (seed.libSearch !== undefined) anime.libSearch = seed.libSearch
  if (seed.loading !== undefined) anime.loading = seed.loading
  if (seed.loadError) anime.loadError = seed.loadError
  if (seed.tags) Object.assign(tags, seed.tags)
  uiStores.push(ui)
  return { pinia, anime, ui, tags, experience }
}

function renderLibrary(seed = {}, withConfirm = false) {
  const state = stores(seed)
  const component = withConfirm ? defineComponent({
    setup: () => () => h('div', [h(AnimeLibrary), h(ConfirmDialog)]),
  }) : AnimeLibrary
  const wrapper = mount(component, { global: { plugins: [state.pinia] } })
  wrappers.push(wrapper)
  return { ...state, wrapper }
}

function cardTitles(wrapper) {
  return wrapper.findAll('.anime-grid-item').map(card => {
    const title = card.find('.mcard__title')
    return title.exists() ? title.text() : card.find('.mcard__pending').text()
  })
}

async function chooseFilter(wrapper, label) {
  const button = wrapper.findAll('.filters .pill').find(item => item.text().includes(label))
  expect(button, `filtro ${label}`).toBeTruthy()
  await button.trigger('click')
  await nextTick()
}

async function chooseSelect(wrapper, ariaLabel, label) {
  await wrapper.get(`button[aria-label="${ariaLabel}"]`).trigger('click')
  await nextTick()
  const option = [...document.body.querySelectorAll('.usel__opt')]
    .find(item => item.textContent.trim().startsWith(label))
  expect(option, `${ariaLabel}: opción ${label}`).toBeTruthy()
  option.click()
  await nextTick()
}

async function openCardMenu(wrapper) {
  await wrapper.get('.anime-grid-item .mcard').trigger('contextmenu', { clientX: 40, clientY: 60 })
  await flushPromises()
  return document.body.querySelector('[role="menu"]')
}

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  })
  document.documentElement.dataset.theme = 'prisma'
  libraryResponse = []
  mocks.api.get.mockImplementation(async path => responseFor(path))
  mocks.api.post.mockResolvedValue({ ok: true })
  mocks.api.del.mockResolvedValue({ ok: true })
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  uiStores.splice(0).forEach(ui => ui.toasts.forEach(toast => clearTimeout(toast.timer)))
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-theme')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('fila 30: Todo excluye completadas y abandonadas y cada estado muestra su biblioteca', async () => {
  const { wrapper, anime } = renderLibrary({ library: [
    entry('watching', 'En curso'),
    entry('planned', 'Pendiente', { status: 'plan_to_watch' }),
    entry('held', 'Pausa', { status: 'on_hold' }),
    entry('done', 'Terminada', { status: 'completed' }),
    entry('dropped', 'Abandonada', { status: 'dropped' }),
  ] })
  await flushPromises()

  expect(cardTitles(wrapper).sort()).toEqual(['En curso', 'Pausa', 'Pendiente'])
  expect(wrapper.findAll('.filters .pill').find(item => item.text().includes('Todo')).text()).toContain('3')
  for (const [label, title] of Object.entries({
    Viendo: 'En curso', 'Por ver': 'Pendiente', 'En pausa': 'Pausa', Completado: 'Terminada', Abandonado: 'Abandonada',
  })) {
    await chooseFilter(wrapper, label)
    expect(cardTitles(wrapper)).toEqual([title])
    expect(wrapper.get('.filters .pill.is-active').text()).toContain('1')
  }
})

it('fila 31: género y etiqueta filtran también series inactivas y combinan la búsqueda', async () => {
  const { wrapper, anime } = renderLibrary({ library: [
    entry('active-action', 'Acción activa', { genres: ['Action'] }),
    entry('done-action', 'Acción terminada', { status: 'completed', genres: ['Action'] }),
    entry('active-mystery', 'Misterio activo', { genres: ['Mystery'] }),
  ], tags: { loaded: true, anime: {
    'active-action': ['Favoritos'], 'done-action': ['Favoritos'], 'active-mystery': ['Pendientes'],
  } } })
  await flushPromises()

  await chooseSelect(wrapper, 'Filtrar por género', 'Acción')
  expect(anime.libFilter).toBe('gen:Action')
  expect(cardTitles(wrapper)).toEqual(['Acción activa', 'Acción terminada'])
  await wrapper.get('input[type="search"]').setValue('terminada')
  expect(cardTitles(wrapper)).toEqual(['Acción terminada'])

  await wrapper.get('input[type="search"]').setValue('')
  await chooseSelect(wrapper, 'Filtrar por etiqueta', 'Favoritos')
  expect(anime.libFilter).toBe('tag:Favoritos')
  expect(cardTitles(wrapper)).toEqual(['Acción activa', 'Acción terminada'])
  await wrapper.get('input[type="search"]').setValue('terminada')
  expect(cardTitles(wrapper)).toEqual(['Acción terminada'])
})

it('fila 32: temporada histórica vacía conserva su mensaje, Hoy vuelve y salir reinicia el trimestre', async () => {
  const now = new Date()
  const quarter = Math.floor(now.getMonth() / 3)
  const seasons = ['WINTER', 'SPRING', 'SUMMER', 'FALL']
  const names = ['Invierno', 'Primavera', 'Verano', 'Otoño']
  const previous = (quarter + 3) % 4
  const previousYear = now.getFullYear() - (quarter === 0 ? 1 : 0)
  const { wrapper } = renderLibrary({ libFilter: 'season', library: [entry('current', 'De esta temporada', {
    season: seasons[quarter], season_year: now.getFullYear(),
  })] })
  await flushPromises()

  expect(wrapper.get('.snav__lbl').text()).toBe(`${names[quarter]} ${now.getFullYear()}`)
  await wrapper.get('button[aria-label="Temporada anterior"]').trigger('click')
  expect(wrapper.get('.empty-state__title').text()).toBe(`No tienes nada de ${names[previous]} ${previousYear}.`)
  expect(wrapper.get('.empty-state__hint').text()).toContain('Usa las flechas')

  await wrapper.get('.snav__now').trigger('click')
  expect(cardTitles(wrapper)).toEqual(['De esta temporada'])
  await wrapper.get('button[aria-label="Temporada anterior"]').trigger('click')
  await chooseFilter(wrapper, 'Todo')
  await chooseFilter(wrapper, 'Temporada')
  expect(wrapper.get('.snav__lbl').text()).toBe(`${names[quarter]} ${now.getFullYear()}`)
})

it('fila 34: carga esqueletos, conserva el fallo y el reintento termina en vacío legítimo', async () => {
  const { wrapper, anime } = renderLibrary()
  await flushPromises()
  let rejectLibrary
  mocks.api.get.mockImplementation(path => path === '/api/anime/library?startup=1'
    ? new Promise((_, reject) => { rejectLibrary = reject })
    : Promise.resolve(responseFor(path)))

  const pending = anime.loadLibrary()
  await nextTick()
  expect(wrapper.findAll('.skel--poster')).toHaveLength(10)
  rejectLibrary(new Error('API sin conexión'))
  await pending
  await flushPromises()
  expect(wrapper.get('.errst__detail').text()).toBe('API sin conexión')
  expect(wrapper.find('.empty-state__title').text()).toBe('No se pudo cargar tu anime.')

  mocks.api.get.mockImplementation(async path => responseFor(path))
  await wrapper.findAll('button').find(button => button.text().includes('Reintentar')).trigger('click')
  await flushPromises()
  expect(mocks.api.get).toHaveBeenCalledWith('/api/anime/library?startup=1')
  expect(wrapper.get('.empty-state__title').text()).toBe('Aún no has añadido anime.')
  expect(wrapper.find('.errst__detail').exists()).toBe(false)
})

it('fila 35: vacío ofrece Buscar y Temporada y los filtros sin coincidencias se pueden quitar', async () => {
  const { wrapper, anime } = renderLibrary()
  await flushPromises()
  expect(wrapper.get('.empty-state__title').text()).toBe('Aún no has añadido anime.')
  await wrapper.findAll('.empty-state__action button').find(button => button.text().includes('Buscar anime')).trigger('click')
  expect(anime.sub).toBe('search')
  await wrapper.findAll('.empty-state__action button').find(button => button.text().includes('Ver la temporada')).trigger('click')
  expect(anime.sub).toBe('seasonal')

  anime.library = [entry('one', 'Serie recuperable')]
  anime.libSearch = 'sin coincidencias'
  await nextTick()
  expect(wrapper.get('.empty-state__title').text()).toBe('Sin resultados.')
  await wrapper.findAll('.empty-state__action button').find(button => button.text().includes('Quitar filtros')).trigger('click')
  expect(anime.libSearch).toBe('')
  expect(anime.libFilter).toBe('all')
  expect(cardTitles(wrapper)).toEqual(['Serie recuperable'])
  anime.libSearch = 'otro filtro'
  anime.library = [entry('a', 'En curso', {
    last_watched_at: 30, last_ep: 1, episodes: [{ num: 1, in_local: true, resume_pos: 120, duration: 600 }],
  })]
  await wrapper.setProps({ startedOnly: true })
  const input = wrapper.get('input[type=search]')
  await input.setValue('ausente')
  await wrapper.get('.empty-state__action button').trigger('click')
  expect(input.element.value).toBe('')
  expect(wrapper.find('.empty-state').exists()).toBe(false)
  expect(anime.libSearch).toBe('otro filtro')
})

it('fila 36: menú real abre la ficha, Ver ahora cae a ficha sin episodio y Etiquetas abre su selector', async () => {
  const { wrapper, anime, tags } = renderLibrary({ library: [entry('menu-item', 'Serie del menú')] })
  await flushPromises()

  let menu = await openCardMenu(wrapper)
  const items = [...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim())
  expect(items).toEqual(expect.arrayContaining(['Abrir', 'Ver ahora', 'Buscar torrents', 'Etiquetas…']))
  const torrents = vi.spyOn(anime, 'openTorrents').mockResolvedValue()
  menu.querySelectorAll('[role="menuitem"]')[2].click()
  await flushPromises()
  expect(torrents).toHaveBeenCalledWith(expect.objectContaining({ id: 'menu-item' }))
  menu = await openCardMenu(wrapper)
  menu.querySelectorAll('[role="menuitem"]')[0].click()
  await flushPromises()
  expect(anime.detailId).toBe('menu-item')
  anime.closeDetail()
  menu = await openCardMenu(wrapper)
  menu.querySelectorAll('[role="menuitem"]')[1].click()
  await flushPromises()
  expect(anime.detailId).toBe('menu-item')

  menu = await openCardMenu(wrapper)
  menu.querySelectorAll('[role="menuitem"]')[3].click()
  await nextTick()
  expect(tags.picker).toMatchObject({ kind: 'anime', id: 'menu-item', title: 'Serie del menú' })
})

it('fila 38: cancela sin perder selección y al confirmar recarga y avisa del fallo parcial', async () => {
  const first = entry('one', 'Primera', { episodes: [{ num: 1, in_local: true }] })
  const second = entry('two', 'Segunda', { episodes: [{ num: 2, in_local: true }] })
  const { wrapper, anime, ui } = renderLibrary({ library: [first, second] }, true)
  await flushPromises()

  const cards = wrapper.findAll('.anime-grid-item .mcard')
  await cards[0].trigger('click', { ctrlKey: true })
  await cards[1].trigger('click', { ctrlKey: true })
  expect(wrapper.get('.grid__selection').text()).toContain('2 marcada(s)')

  await wrapper.get('.grid__selection-action').trigger('click')
  expect(document.body.querySelector('[role="alertdialog"]')).toBeTruthy()
  await document.body.querySelector('.cdlg__btn').click()
  await flushPromises()
  expect(mocks.api.post).not.toHaveBeenCalledWith(expect.stringContaining('/clear_episodes'), expect.anything())
  expect(wrapper.get('.grid__selection').text()).toContain('2 marcada(s)')

  libraryResponse = [
    { ...first, episodes: [], downloaded_count: 0 },
    { ...second, episodes: [], downloaded_count: 0 },
  ]
  mocks.api.post.mockImplementation(async path => {
    if (path === '/api/anime/library/one/clear_episodes') throw new Error('fallo de la primera serie')
    return { ok: true }
  })
  await wrapper.get('.grid__selection-action').trigger('click')
  expect(document.body.querySelector('[role="alertdialog"]')).toBeTruthy()
  await document.body.querySelector('.cdlg__btn--go').click()
  await flushPromises()

  expect(mocks.api.post).toHaveBeenCalledTimes(2)
  expect(mocks.api.get).toHaveBeenCalledWith('/api/anime/library')
  expect(ui.toasts.at(-1)).toMatchObject({ message: 'No se pudo liberar: Primera', type: 'error' })
  expect(anime.library.map(item => item.episodes)).toEqual([[], []])
  expect(wrapper.find('.grid__selection').exists()).toBe(false)
  expect(cardTitles(wrapper)).toEqual(['Primera', 'Segunda'])
})

it('fila 40: hero reproduce el episodio descargado y su acción Información abre la ficha', async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const anime = useAnimeStore(pinia)
  const ui = useUiStore(pinia)
  uiStores.push(ui)
  anime.heroBiblioteca = true
  anime.playerMode = 'mpv'
  const episode = { num: 3, in_local: true, local_path: '/simulado/episodio.mkv', resume_pos: 42, duration: 100 }
  const series = entry('hero-series', 'Serie destacada', {
    banner: '/arte-simulado.jpg', al_id: 420, episodes: [episode],
  })
  anime.library = [series]
  const wrapper = mount(HeroBanner, { global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  await flushPromises()

  expect(wrapper.get('.hero__title').text()).toBe('Serie destacada')
  expect(wrapper.get('.hbtn--play').text()).toContain('Reanudar')
  await wrapper.get('.hbtn--play').trigger('click')
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/play', expect.objectContaining({
    anime_id: 'hero-series', episode: 3, local_path: '/simulado/episodio.mkv',
  }))

  await wrapper.findAll('.hero__btns .hbtn').find(button => button.text().includes('Información')).trigger('click')
  await flushPromises()
  expect(anime.detailId).toBe('hero-series')
})

it('fila 33: ordena la biblioteca sin perder la densidad elegida', async () => {
  const { wrapper, anime } = renderLibrary({ library: [
    entry('z', 'Zeta', { added_at: 20, last_watched_at: 1 }),
    entry('a', 'Alfa', { added_at: 10, last_watched_at: 20, total_episodes: 1,
      episodes: [{ num: 1, watched: true, in_local: true }] }),
  ] })
  await flushPromises()
  const compact = wrapper.findAll('.dens__b').at(-1)
  await compact.trigger('click')
  for (const [label, key, first] of [
    ['Vistos', 'last_watched', 'Alfa'], ['Recientes', 'last_added', 'Zeta'],
    ['A–Z', 'title', 'Alfa'], ['Progreso', 'progress', 'Alfa'],
  ]) {
    await chooseSelect(wrapper, 'Ordenar por', label)
    expect(anime.libSort).toBe(key)
    expect(cardTitles(wrapper)[0]).toBe(first)
    expect(compact.attributes('aria-pressed')).toBe('true')
  }
})

it('fila 37: solo ofrece restaurar una obra oculta y mantiene su progreso', async () => {
  const { wrapper, anime, experience } = renderLibrary({ library: [
    entry('serie', 'Serie', { last_watched_at: 50, last_ep: 1,
      episodes: [{ num: 1, resume_pos: 42, duration: 100, in_local: true }] }),
  ] })
  await flushPromises()
  experience.hidden = { serie: 60 }
  expect(anime.continueWatching).toHaveLength(0)
  const menu = await openCardMenu(wrapper)
  mocks.api.post.mockResolvedValueOnce({ hidden: {} })
  ;[...menu.querySelectorAll('[role="menuitem"]')].find(b => b.textContent.includes('Restaurar')).click()
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/experience/hide', { anime_id: 'serie', restore: true })
  expect(anime.continueWatching[0].ep.resume_pos).toBe(42)
  expect(experience.hidden).toEqual({})
  experience.hidden = { serie: 20 }
  expect(anime.continueWatching).toHaveLength(1)
  expect((await openCardMenu(wrapper)).textContent).not.toContain('Restaurar')
})

it('fila 39: abre carpetas locales y la ficha de Para ti sin alta automática', async () => {
  const { wrapper, anime } = renderLibrary({ library: [entry('a', 'Local')] })
  await flushPromises()
  await wrapper.get('[aria-label="Carpetas de anime local"]').trigger('click')
  await flushPromises()
  expect(anime.scan.show).toBe(true)
  expect(mocks.api.get).toHaveBeenCalledWith('/api/anime/scan/folders')
  anime.scan.show = false
  anime.forYou = [{ al_id: 78, title: 'Recomendada', episodes: 13 }]
  await nextTick()
  await wrapper.get('.alib__foryou [aria-label="Abrir Recomendada"]').trigger('click')
  await flushPromises()
  expect(anime.previewAnime).toMatchObject({ al_id: 78, title: 'Recomendada' })
  expect(anime.library.map(a => a.id)).toEqual(['a'])
})

it.each(['seasonal', 'recommendation'])('fila 41: acciones del hero de %s', async kind => {
  const { pinia, anime } = stores()
  const work = entry('hero', 'Obra', { al_id: 45, banner: '/demo.jpg' })
  vi.spyOn(anime, 'heroItems', 'get').mockReturnValue([{ kind, anime: work, hasFile: false }])
  const add = vi.spyOn(anime, 'addToLibrary').mockResolvedValue(true)
  const torrents = vi.spyOn(anime, 'openTorrents').mockResolvedValue()
  const wrapper = mount(HeroBanner, { global: { plugins: [pinia] } })
  wrappers.push(wrapper)
  await flushPromises()
  await wrapper.get('.hbtn--play').trigger('click')
  if (kind === 'seasonal') expect(torrents).toHaveBeenCalledWith(work, null)
  else expect(anime.previewAnime?.al_id).toBe(45)
  await wrapper.findAll('.hbtn').find(b => b.text().includes('Mi Anime')).trigger('click')
  expect(add).toHaveBeenCalledWith(work)
})

it('fila 7: bloquea el clip de Continuar con reproductor o menú abiertos', async () => {
  const { wrapper, anime } = renderLibrary({ library: [
    entry('serie', 'Serie', { last_watched_at: 50, last_ep: 1,
      episodes: [{ num: 1, resume_pos: 42, duration: 100, in_local: true }] }),
  ] })
  await flushPromises()
  const enabled = () => wrapper.getComponent(EpisodeHoverPreview).props('enabled')
  expect(enabled()).toBe(true)
  for (const key of ['player', 'nativePlayer']) {
    anime[key] = {}
    await nextTick()
    expect(enabled()).toBe(false)
    anime[key] = null
    await nextTick()
    expect(enabled()).toBe(true)
  }
  await wrapper.get('.cwc').trigger('contextmenu')
  expect(enabled()).toBe(false)
})
