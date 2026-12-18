// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'
import HomeView from '@/views/home/HomeView.vue'
import MangaModal from '@/components/manga/MangaModal.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { useAnimeStore } from '@/stores/anime'
import { useAnimeExperienceStore } from '@/stores/animeExperience'
import { useHomeStore } from '@/stores/home'
import { useMangaStore } from '@/stores/manga'
import { useMediaStore } from '@/stores/media'
import { useNovelsStore } from '@/stores/novels'
import { useUiStore } from '@/stores/ui'

const mocks = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn(), sseState: { value: 'open' } }))

const wrappers = new Set()
let pinia

function anime(id, title = `Serie ${id}`, lastWatched = Math.floor(Date.now() / 1000)) {
  return {
    id, title, banner: `/banner-${id}.jpg`, cover: `/cover-${id}.jpg`, last_watched_at: lastWatched,
    last_ep: 1, total_episodes: 12,
    episodes: [{ num: 1, ep_type: 'episode', in_local: true, watched: false, resume_pos: 90, duration: 600, local_path: `/ep-${id}.mkv` }],
  }
}

function stores() {
  pinia = createPinia()
  setActivePinia(pinia)
  const state = {
    home: useHomeStore(), ui: useUiStore(), anime: useAnimeStore(),
    animeExperience: useAnimeExperienceStore(), manga: useMangaStore(),
    media: useMediaStore(), novels: useNovelsStore(),
  }
  state.home._mangaVisible = new Set()
  return state
}

function mountHome(state, { mode = 'anime' } = {}) {
  state.ui.mode = mode
  const init = vi.spyOn(state.home, 'init').mockResolvedValue(undefined)
  const wrapper = mount(HomeView, { global: { plugins: [pinia] } })
  wrappers.add(wrapper)
  return { wrapper, init }
}

async function openMenu(card) {
  await card.trigger('contextmenu', { clientX: 20, clientY: 30 })
  await flushPromises()
}

function menuItem(label) {
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent.trim() === label)
  if (!item) throw new Error(`No se encontró la acción «${label}»`)
  return item
}

beforeEach(() => {
  document.body.innerHTML = ''
  document.documentElement.dataset.theme = 'prisma'
  vi.stubGlobal('localStorage', new Storage())
  localStorage.clear()
  vi.clearAllMocks()
  mocks.api.get.mockResolvedValue({})
  mocks.api.post.mockResolvedValue({})
  mocks.api.put.mockResolvedValue({})
  mocks.api.del.mockResolvedValue({})
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
})

afterEach(() => {
  wrappers.forEach(wrapper => wrapper.unmount())
  wrappers.clear()
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.documentElement.removeAttribute('data-theme')
  document.body.innerHTML = ''
})

it('fila 13: continúa el capítulo y la página guardados desde la ficha de manga', async () => {
  const { manga } = stores()
  manga.current = { id: 'Obra', name: 'Obra' }
  manga.chapters = [{ chapter: '7', pages: 12 }]
  manga.progress = { Obra: { lastChapter: '7', lastPage: 5, lastTotal: 12, ts: Date.now() } }
  mocks.api.post.mockImplementation(async path => path === '/api/reader/read_chapter'
    ? { pages: Array.from({ length: 12 }, (_, i) => `/page-${i}.jpg`), source: 'local' } : {})

  const wrapper = mount(MangaModal, { global: { plugins: [pinia], stubs: { teleport: true } } })
  wrappers.add(wrapper)
  await flushPromises()
  mocks.api.post.mockClear()
  expect(wrapper.get('.hgo').text()).toContain('Continuar · Cap. 7')
  expect(wrapper.get('.hgo').text()).toContain('pág. 6/12')

  await wrapper.get('.hgo').trigger('click')
  await flushPromises()

  expect(mocks.api.post).toHaveBeenCalledWith('/api/reader/read_chapter', { title: 'Obra', chapter: '7', source: 'auto' })
  expect(manga.reader).toMatchObject({ title: 'Obra', chapter: '7', kind: 'manga' })
  expect(manga.page).toBe(5)
})

it('fila 16: pausa por puntero, foco y movimiento reducido; reanuda al despejar las tres causas', async () => {
  vi.useFakeTimers()
  const listeners = new Set()
  const motion = {
    matches: false,
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', () => motion)
  const state = stores()
  state.anime.library = [anime('a', 'Serie A'), anime('b', 'Serie B', Math.floor(Date.now() / 1000) - 10)]
  const { wrapper } = mountHome(state)
  const hero = wrapper.get('.hero')

  await hero.trigger('mouseenter')
  await vi.advanceTimersByTimeAsync(9000)
  expect(state.home.heroIndex).toBe(0)
  await hero.trigger('mouseleave')
  await hero.trigger('focusin')
  await vi.advanceTimersByTimeAsync(9000)
  expect(state.home.heroIndex).toBe(0)
  await hero.trigger('focusout', { relatedTarget: document.body })

  motion.matches = true
  listeners.forEach(listener => listener({ matches: true }))
  await vi.advanceTimersByTimeAsync(9000)
  expect(state.home.heroIndex).toBe(0)
  motion.matches = false
  listeners.forEach(listener => listener({ matches: false }))
  await vi.advanceTimersByTimeAsync(9000)
  expect(state.home.heroIndex).toBe(1)
})

it('fila 18: el menú reanuda anime y manga en su dominio y mantiene Ver ficha separado', async () => {
  const state = stores()
  const series = anime('a', 'Anime')
  state.anime.library = [series]
  state.manga.progress = { Lectura: { lastChapter: '8', lastPage: 3, lastTotal: 12, ts: Date.now() } }
  state.home._mangaVisible = new Set(['Lectura'])
  const play = vi.spyOn(state.anime, 'play').mockResolvedValue(undefined)
  const resumeManga = vi.spyOn(state.manga, 'resumeManga').mockResolvedValue(undefined)
  const openDetail = vi.spyOn(state.home, 'openDetail').mockImplementation(() => {})
  const { wrapper } = mountHome(state)
  const cards = () => wrapper.findAll('.pr-resume .cwc')
  const animeCard = cards().find(card => card.text().includes('Anime'))
  const mangaCard = cards().find(card => card.text().includes('Lectura'))

  await openMenu(animeCard)
  await menuItem('Reproducir · Episodio 1').click()
  await flushPromises()
  expect(play).toHaveBeenCalledWith(series, series.episodes[0])

  await openMenu(mangaCard)
  await menuItem('Seguir leyendo · Capítulo 8').click()
  await flushPromises()
  expect(resumeManga).toHaveBeenCalledWith({ id: 'Lectura', name: 'Lectura' })

  await openMenu(animeCard)
  await menuItem('Ver ficha').click()
  expect(openDetail).toHaveBeenCalledWith(expect.objectContaining({ kind: 'anime', title: 'Anime' }))
})

describe('fila 19: quitar anime de Seguir viendo', () => {
  it('oculta la tarjeta y conserva el progreso', async () => {
    const state = stores()
    const series = anime('a', 'Anime')
    state.anime.library = [series]
    mocks.api.post.mockResolvedValueOnce({ hidden: { a: series.last_watched_at } })
    const { wrapper } = mountHome(state)
    const card = wrapper.find('.pr-resume .cwc')

    await openMenu(card)
    await menuItem('Quitar de Seguir viendo').click()
    await flushPromises()

    expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/experience/hide', { anime_id: 'a', restore: false })
    expect(wrapper.find('.pr-resume .cwc').exists()).toBe(false)
    expect(series.episodes[0].resume_pos).toBe(90)
    expect(state.ui.toasts.at(-1)).toMatchObject({ message: 'Oculta de Seguir viendo; el progreso se conserva', type: 'ok' })
  })

  it('avisa si falla el ocultado y deja la tarjeta visible', async () => {
    const state = stores()
    state.anime.library = [anime('a', 'Anime')]
    mocks.api.post.mockRejectedValueOnce(new Error('Sin conexión'))
    const { wrapper } = mountHome(state)

    await openMenu(wrapper.find('.pr-resume .cwc'))
    await menuItem('Quitar de Seguir viendo').click()
    await flushPromises()

    expect(wrapper.find('.pr-resume .cwc').exists()).toBe(true)
    expect(state.ui.toasts.at(-1)).toMatchObject({ message: 'Sin conexión', type: 'error' })
  })
})

it('fila 22: pide el recap al entrar y memoriza una respuesta por obra', async () => {
  const state = stores()
  state.home._mangaVisible = new Set(['Lectura abandonada'])
  state.manga.progress = {
    'Lectura abandonada': { lastChapter: '9', lastPage: 5, lastTotal: 12, ts: Date.now() - 30 * 86400_000 },
  }
  mocks.api.post.mockResolvedValue({ pages: Array.from({ length: 12 }, (_, i) => `/page-${i}.jpg`) })
  const { wrapper } = mountHome(state)
  const card = wrapper.findAll('.cwc').find(node => node.text().includes('Lectura abandonada'))

  await card.trigger('mouseenter')
  await flushPromises()
  await card.trigger('mouseleave')
  await card.trigger('mouseenter')
  await flushPromises()

  expect(mocks.api.post).toHaveBeenCalledTimes(1)
  expect(mocks.api.post).toHaveBeenCalledWith('/api/reader/read_chapter', { title: 'Lectura abandonada', chapter: '9' })
  expect(card.findAll('.cwc__recap img')).toHaveLength(3)
})

it('fila 23: mantiene el esqueleto del hero mientras sigue la carga inicial', async () => {
  const state = stores()
  state.home._loading = true
  const { wrapper } = mountHome(state)

  expect(wrapper.findComponent(Skeleton).exists()).toBe(true)
  expect(wrapper.find('.hero--sk').exists()).toBe(true)
  expect(wrapper.text()).not.toContain('Aún no has empezado nada')
})

it('fila 24: muestra el error de Portada y Reintentar vuelve a llamar init', async () => {
  const state = stores()
  state.home.loadError = 'Backend sin conexión'
  const { wrapper, init } = mountHome(state)

  const error = wrapper.findComponent(ErrorState)
  expect(error.exists()).toBe(true)
  expect(error.text()).toContain('Backend sin conexión')
  expect(error.text()).not.toContain('Aún no has empezado nada')
  await error.get('button').trigger('click')

  expect(init).toHaveBeenCalledTimes(2)
})

it('recorre los destacados en ambos sentidos y oculta las flechas con una sola obra', async () => {
  const state = stores()
  state.anime.library = [anime('a'), anime('b'), anime('c')]
  const { wrapper } = mountHome(state)
  await wrapper.get('.hero__arr--l').trigger('click')
  expect(state.home.heroIndex).toBe(2)
  await wrapper.get('.hero__arr--r').trigger('click')
  expect(state.home.heroIndex).toBe(0)
  state.anime.library = [anime('a')]
  await flushPromises()
  expect(wrapper.find('.hero__arr').exists()).toBe(false)
})
