// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/lib/img', () => ({ imgProxy: url => url }))
vi.mock('@/lib/prismaPalette', () => ({ tintArtwork: vi.fn() }))
vi.mock('@/stores/ui', () => ({ useUiStore: vi.fn() }))
vi.mock('@/stores/anime', () => ({ useAnimeStore: vi.fn() }))
vi.mock('@/stores/manga', () => ({ useMangaStore: vi.fn() }))
vi.mock('@/stores/novels', () => ({ useNovelsStore: vi.fn() }))

import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import { useAnimeStore } from '@/stores/anime'
import { useMangaStore } from '@/stores/manga'
import { useNovelsStore } from '@/stores/novels'
import HistoryCalendar from '@/views/HistoryCalendar.vue'

let ui, anime, manga, novels

const localAt = (day, hour = 12, year = new Date().getFullYear(), month = new Date().getMonth()) =>
  Math.floor(new Date(year, month, day, hour, 30).getTime() / 1000)

const entry = (type, at, record) => ({ type, at, record })

function calendar() {
  return mount(HistoryCalendar, { global: { stubs: {
    Icon: true,
    Spinner: true,
    EmptyState: { props: ['title', 'hint'], template: '<div class="empty-state"><h3>{{ title }}</h3><p>{{ hint }}</p></div>' },
    ErrorState: { props: ['title', 'detail'], emits: ['retry'],
      template: '<div class="error-state"><h3>{{ title }}</h3><p>{{ detail }}</p><button @click="$emit(\'retry\')">Reintentar</button></div>' },
  } } })
}

const clickText = (wrapper, text) => wrapper.findAll('button').find(button => button.text().trim() === text).trigger('click')
const selectDay = (wrapper, day) => wrapper.get(`[data-day="${day}"]`).trigger('click')

beforeEach(() => {
  vi.clearAllMocks()
  api.get.mockReset().mockResolvedValue([])
  ui = { goto: vi.fn(), toast: vi.fn() }
  anime = {
    library: [], loadLibrary: vi.fn(), openDetail: vi.fn(), _resetDetail: vi.fn(),
    closeTorrents: vi.fn(), sub: 'library', persist: vi.fn(),
  }
  manga = { open: vi.fn(), continueHistory: vi.fn() }
  novels = { openDetail: vi.fn() }
  useUiStore.mockReturnValue(ui)
  useAnimeStore.mockReturnValue(anime)
  useMangaStore.mockReturnValue(manga)
  useNovelsStore.mockReturnValue(novels)
})

afterEach(() => { vi.restoreAllMocks() })

describe('HistoryCalendar · auditoría de paridad Prisma', () => {
  it('fila 65: consulta límites locales, navega seleccionando el día 1 y Hoy restaura la fecha actual', async () => {
    const today = new Date()
    const bounds = (year, month) => [
      Math.floor(new Date(year, month, 1).getTime() / 1000),
      Math.floor(new Date(year, month + 1, 1).getTime() / 1000),
    ]
    const wrapper = calendar()
    await flushPromises()
    const current = bounds(today.getFullYear(), today.getMonth())
    expect(api.get).toHaveBeenLastCalledWith(`/api/history/calendar?start=${current[0]}&end=${current[1]}`)

    await wrapper.get('[aria-label="Mes anterior"]').trigger('click')
    await flushPromises()
    const previous = bounds(today.getFullYear(), today.getMonth() - 1)
    expect(api.get).toHaveBeenLastCalledWith(`/api/history/calendar?start=${previous[0]}&end=${previous[1]}`)
    expect(wrapper.get('[data-day="1"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[aria-label="Mes siguiente"]').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith(`/api/history/calendar?start=${current[0]}&end=${current[1]}`)
    await clickText(wrapper, 'Hoy')
    expect(wrapper.get(`[data-day="${today.getDate()}"]`).attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('fila 65: descarta respuestas antiguas, rechaza respuestas no listas y reintenta el error', async () => {
    let oldResponse, newResponse
    api.get.mockImplementationOnce(() => new Promise(resolve => { oldResponse = resolve }))
      .mockResolvedValueOnce([])
      .mockImplementationOnce(() => new Promise(resolve => { newResponse = resolve }))
      .mockResolvedValueOnce({ invalid: true })
      .mockResolvedValueOnce([])
    const wrapper = calendar()
    expect(wrapper.get('[role="status"]').text()).toContain('Cargando historial')
    await wrapper.get('[aria-label="Mes anterior"]').trigger('click')
    await flushPromises()
    await wrapper.get('[aria-label="Mes siguiente"]').trigger('click')
    newResponse([entry('manga', localAt(5), { title: 'Actual' })])
    await flushPromises()
    oldResponse([entry('manga', localAt(5), { title: 'Obsoleta' })])
    await flushPromises()
    await selectDay(wrapper, 5)
    expect(wrapper.text()).toContain('Actual')
    expect(wrapper.text()).not.toContain('Obsoleta')

    await wrapper.get('[aria-label="Mes siguiente"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Respuesta de historial inválida')
    expect(wrapper.text()).not.toContain('Sin registros este mes')
    await clickText(wrapper, 'Reintentar')
    await flushPromises()
    expect(api.get).toHaveBeenCalledTimes(5)
    expect(wrapper.text()).toContain('Sin registros este mes')
    wrapper.unmount()
  })

  it('fila 66: filtra tipos por fecha local, actualiza registros/días y muestra nota y vacíos', async () => {
    const now = new Date()
    const records = [
      entry('anime', localAt(5, 10), { anime_id: 'a', title: 'Serie', episode: 1 }),
      entry('anime', localAt(5, 11), { anime_id: 'a', title: 'Serie', episode: 2 }),
      entry('manga', localAt(6), { id: 'm', title: 'Manga', chapter: '4' }),
      entry('novel', localAt(6), { id: 'n', title: 'Novela', chapterIndex: 1 }),
      entry('anime', localAt(5, 12, now.getFullYear(), now.getMonth() - 1), { anime_id: 'old', title: 'Otro mes', episode: 1 }),
    ]
    api.get.mockResolvedValue(records)
    const wrapper = calendar()
    await flushPromises()
    expect(wrapper.text()).toContain('4 registros · 2 días con actividad')

    await wrapper.get('[data-filter="anime"]').trigger('click')
    expect(wrapper.text()).toContain('2 registros · 1 día con actividad')
    expect(wrapper.find('[data-filter="anime"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-filter="manga"]').trigger('click')
    expect(wrapper.text()).toContain('1 registro · 1 día con actividad')
    await wrapper.get('[data-filter="novel"]').trigger('click')
    expect(wrapper.text()).toContain('Las novelas aparecen al marcar capítulos como leídos')
    await wrapper.get('[data-day="5"]').trigger('click')
    expect(wrapper.text()).toContain('Sin actividad registrada')

    await wrapper.get('[aria-label="Mes siguiente"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-filter="manga"]').trigger('click')
    expect(wrapper.text()).toContain('Sin registros este mes para este filtro')
    expect(wrapper.text()).toContain('0 registros · 0 días con actividad')
    wrapper.unmount()
  })

  it('fila 67: limita portadas, cuenta eventos, agrupa por tipo/identidad y expone capítulo, episodio y hora local', async () => {
    const at = localAt(5, 14)
    api.get.mockResolvedValue([
      entry('anime', at, { anime_id: '1', title: 'Serie', episode: 1, cover: '/serie.jpg' }),
      entry('anime', at + 60, { anime_id: '1', title: 'Serie', episode: 2, cover: '/serie.jpg' }),
      entry('manga', at, { id: '1', title: 'Manga A', chapter: '2.5', cover: '/manga-a.jpg' }),
      entry('manga', at, { id: '2', title: 'Manga B', chapter: '3', cover: '/manga-b.jpg' }),
      entry('novel', at, { id: '1', title: 'Novela', chapterName: 'Inicio', chapterIndex: 0, cover: '/novel.jpg' }),
    ])
    const wrapper = calendar()
    await flushPromises()
    const day = wrapper.get('[data-day="5"]')
    expect(day.attributes('aria-label')).toContain('5 registros')
    expect(day.findAll('.calendar__cover')).toHaveLength(3)
    await day.trigger('click')
    expect(day.attributes('aria-pressed')).toBe('true')
    const works = wrapper.findAll('.calendar__work')
    expect(works).toHaveLength(4)
    expect(works.find(work => work.text().includes('Serie')).text()).toContain('2 registros')
    expect(wrapper.text()).toContain('Episodio 1')
    expect(wrapper.text()).toContain('Episodio 2')
    expect(wrapper.text()).toContain('Capítulo 2.5')
    expect(wrapper.text()).toContain('Inicio')
    expect(wrapper.get('time').text()).toBe(new Date(at * 1000).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }))
    await wrapper.get('[data-day="6"]').trigger('click')
    expect(wrapper.get('[data-day="6"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('Sin actividad registrada')
    wrapper.unmount()
  })

  it('fila 68: carga anime si falta, abre la coincidencia y Lista de anime limpia estado y navega', async () => {
    const show = { id: '42', title: 'Serie' }
    anime.loadLibrary.mockImplementation(async () => { anime.library = [show] })
    api.get.mockResolvedValue([entry('anime', localAt(5), { anime_id: '42', title: 'Serie', episode: 2 })])
    const wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(anime.loadLibrary).toHaveBeenCalledOnce()
    expect(ui.goto).toHaveBeenCalledWith('anime')
    expect(anime.openDetail).toHaveBeenCalledWith(show)

    await clickText(wrapper, 'Lista de anime')
    expect(anime._resetDetail).toHaveBeenCalledOnce()
    expect(anime.closeTorrents).toHaveBeenCalledOnce()
    expect(anime.sub).toBe('historyList')
    expect(anime.persist).toHaveBeenCalledOnce()
    expect(ui.goto).toHaveBeenLastCalledWith('anime')
    wrapper.unmount()
  })

  it('fila 68: avisa cuando el anime del historial ya no está en la biblioteca', async () => {
    anime.library = [{ id: 'other' }]
    api.get.mockResolvedValue([entry('anime', localAt(5), { anime_id: 'gone', title: 'Retirada' })])
    const wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(anime.loadLibrary).not.toHaveBeenCalled()
    expect(ui.toast).toHaveBeenCalledWith('Esta serie ya no está en tu biblioteca', 'info')
    wrapper.unmount()
  })

  it('fila 69: abre coincidencia no novela, continúa solo el historial y comunica errores', async () => {
    const record = { title: 'El manga', chapter: '7' }
    api.get.mockImplementation(async url => url.startsWith('/api/history/calendar')
      ? [entry('manga', localAt(5), record)]
      : [{ id: 'El manga', kind: 'novel' }, { id: 'local-1', name: 'El manga', kind: 'manga' }])
    let wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(api.get).toHaveBeenCalledWith('/api/library/overview')
    expect(manga.open).toHaveBeenCalledWith({ id: 'local-1', name: 'El manga', kind: 'manga' })
    wrapper.unmount()

    api.get.mockImplementation(async url => url.startsWith('/api/history/calendar')
      ? [entry('manga', localAt(5), record)]
      : [{ id: 'El manga', kind: 'manga' }])
    wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(manga.open).toHaveBeenLastCalledWith({ id: 'El manga', kind: 'manga' })
    wrapper.unmount()

    api.get.mockImplementation(async url => url.startsWith('/api/history/calendar') ? [entry('manga', localAt(5), record)] : [])
    wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(manga.continueHistory).toHaveBeenCalledWith(record)
    wrapper.unmount()

    api.get.mockImplementation(async url => {
      if (url.startsWith('/api/history/calendar')) return [entry('manga', localAt(5), record)]
      throw new Error('biblioteca fuera de línea')
    })
    wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(ui.toast).toHaveBeenCalledWith('biblioteca fuera de línea', 'error')
    wrapper.unmount()
  })

  it('fila 70: abre la ficha de novela, muestra nombre o índice de capítulo y la nota histórica', async () => {
    const first = { id: 'n1', title: 'Novela', chapterName: 'Prólogo', chapterIndex: 0 }
    const second = { ...first, chapterName: '', chapterIndex: 2 }
    api.get.mockResolvedValue([entry('novel', localAt(5, 9), first), entry('novel', localAt(5, 10), second)])
    const wrapper = calendar()
    await flushPromises()
    await selectDay(wrapper, 5)
    await wrapper.get('[data-filter="novel"]').trigger('click')
    expect(wrapper.text()).toContain('Las novelas aparecen al marcar capítulos como leídos')
    expect(wrapper.text()).toContain('Prólogo')
    expect(wrapper.text()).toContain('Capítulo 3')
    await wrapper.get('.calendar__work-head').trigger('click')
    expect(novels.openDetail).toHaveBeenCalledWith(first)
    wrapper.unmount()
  })
})
