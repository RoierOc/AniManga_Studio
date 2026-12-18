// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'

const { nativeSend } = vi.hoisted(() => ({ nativeSend: vi.fn(() => true) }))

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() } }))
vi.mock('@/lib/nativeBridge', async importOriginal => ({ ...(await importOriginal()), send: nativeSend }))

import { api } from '@/lib/api'
import { SUB_STYLE_DEFAULT, useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import AnimeStudio from '@/views/anime/AnimeStudio.vue'
import HistoryCalendar from '@/views/HistoryCalendar.vue'
import TorrentPanel from '@/components/anime/TorrentPanel.vue'
import SubStyleCard from '@/components/anime/SubStyleCard.vue'
import NativePlayerOverlay from '@/components/anime/NativePlayerOverlay.vue'

const mounted = []
let pinia

function stores() {
  pinia = createPinia()
  setActivePinia(pinia)
  return { anime: useAnimeStore(pinia), ui: useUiStore(pinia) }
}

function render(component, options = {}) {
  const wrapper = mount(component, {
    ...options,
    global: { plugins: [pinia], ...(options.global || {}) },
  })
  mounted.push(wrapper)
  return wrapper
}

function button(wrapper, label) {
  const found = wrapper.findAll('button').find(el => el.text().replace(/\s+/g, ' ').trim() === label)
  if (!found) throw new Error(`No se encontró el botón «${label}»`)
  return found
}

async function selectOption(wrapper, label, value) {
  await wrapper.get(`button[aria-label="${label}"]`).trigger('click')
  await flushPromises()
  const option = [...document.querySelectorAll('[role="option"]')]
    .find(el => el.textContent.replace(/\s+/g, ' ').trim() === value)
  if (!option) throw new Error(`No se encontró «${value}» en «${label}»`)
  option.querySelector('button').click()
  await flushPromises()
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  localStorage.clear()
  api.get.mockReset().mockResolvedValue({})
  api.post.mockReset().mockResolvedValue({})
  api.put.mockReset().mockResolvedValue({})
  api.del.mockReset().mockResolvedValue({})
  nativeSend.mockClear()
})

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('paridad pendiente de Anime · Prisma PC', () => {
  it('fila 2: cambia desde el panel a cada subvista, limpia torrents y persiste; Historial usa el calendario común', async () => {
    const { anime, ui } = stores()
    vi.spyOn(anime, 'init').mockImplementation(() => {})
    vi.spyOn(anime, 'loadLibrary').mockResolvedValue(undefined)
    vi.spyOn(anime, 'needsAnimeMetadataBackfill').mockReturnValue(false)
    const resetDetail = vi.spyOn(anime, '_resetDetail')
    const closeTorrents = vi.spyOn(anime, 'closeTorrents')
    vi.spyOn(ui, 'pushNav').mockImplementation(() => {})
    anime.sub = 'search'
    const item = { al_id: 200, title: 'Serie de prueba' }

    const wrapper = render(AnimeStudio, { global: { stubs: {
      AnimeLibrary: true, AnimeDetail: true, Downloads: true, History: true,
      Seasonal: true, Schedule: true, AnimeExplore: true, Search: true,
      AutoplayModal: true, SubTrackModal: true, ScanPathsModal: true, AnimeImportReviewModal: true,
    } } })
    const tabs = [['Buscar', 'search'], ['Explorar', 'explore'], ['Temporada', 'seasonal'],
      ['Estrenos', 'schedule'], ['Descargas', 'downloads'], ['Historial', 'history']]

    for (const [label, sub] of tabs) {
      anime.sub = 'search'
      anime.torrentAnime = item
      await wrapper.vm.$nextTick()
      await button(wrapper, label).trigger('click')
      await flushPromises()
      expect(anime.sub).toBe(sub)
      expect(anime.torrentAnime).toBeNull()
      expect(localStorage.getItem('anime-sub')).toBe(sub)
    }
    expect(resetDetail).toHaveBeenCalledTimes(tabs.length)
    expect(closeTorrents).toHaveBeenCalledTimes(tabs.length)
    expect(wrapper.findComponent(HistoryCalendar).exists()).toBe(true)
  })

  it('fila 2: recupera las pestañas al volver desde una ficha', async () => {
    const { anime } = stores()
    vi.spyOn(anime, 'init').mockImplementation(() => {})
    vi.spyOn(anime, 'loadLibrary').mockResolvedValue(undefined)
    vi.spyOn(anime, 'needsAnimeMetadataBackfill').mockReturnValue(false)
    anime.library = [{ id: 42, title: 'Ficha abierta' }]
    anime.detailId = 42
    const wrapper = render(AnimeStudio, { global: { stubs: {
      AnimeLibrary: true, AnimeDetail: true, Downloads: true, History: true,
      Seasonal: true, Schedule: true, AnimeExplore: true, Search: true,
      AutoplayModal: true, SubTrackModal: true, ScanPathsModal: true, AnimeImportReviewModal: true,
    } } })
    expect(wrapper.find('.subnav').exists()).toBe(false)
    anime.closeDetail()
    await flushPromises()
    await button(wrapper, 'Buscar').trigger('click')
    await flushPromises()
    expect(anime.detailId).toBeNull()
    expect(anime.sub).toBe('search')
  })

  it('fila 13: filtra Anime, avanza de mes, vuelve a Hoy y consulta el día seleccionado', async () => {
    stores()
    const today = new Date()
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime() / 1000
    api.get.mockResolvedValue([
      { type: 'anime', at, record: { anime_id: 13, title: 'Anime del día' } },
      { type: 'manga', at, record: { title: 'Manga del día', chapter: '2' } },
    ])
    const wrapper = render(HistoryCalendar)
    await flushPromises()
    const firstMonth = api.get.mock.calls[0][0]
    await wrapper.get('[data-filter="anime"]').trigger('click')
    await wrapper.get(`[data-day="${today.getDate()}"]`).trigger('click')
    expect(wrapper.findAll('.calendar__work')).toHaveLength(1)
    expect(wrapper.text()).toContain('Anime del día')
    await wrapper.get('[aria-label="Mes siguiente"]').trigger('click')
    await flushPromises()
    expect(api.get.mock.calls[1][0]).not.toBe(firstMonth)
    await button(wrapper, 'Hoy').trigger('click')
    await flushPromises()
    expect(api.get.mock.calls[2][0]).toBe(firstMonth)
    expect(wrapper.get('[data-filter="anime"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.calendar__work')).toHaveLength(1)
  })

  it('fila 14: abre la obra anime de la biblioteca y Lista de anime persiste historyList', async () => {
    const { anime, ui } = stores()
    const entry = { id: 14, al_id: 14, title: 'Serie registrada' }
    anime.library = [entry]
    for (const action of ['loadTags', 'loadRecs', 'loadSynopsis', 'loadFranchise', 'loadEpMeta']) {
      vi.spyOn(anime, action).mockImplementation(() => {})
    }
    const goto = vi.spyOn(ui, 'goto').mockImplementation(() => {})
    vi.spyOn(ui, 'pushNav').mockImplementation(() => {})
    const today = new Date()
    const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime() / 1000
    api.get.mockResolvedValue([{ type: 'anime', at, record: { anime_id: 14, title: entry.title } }])
    const wrapper = render(HistoryCalendar)
    await flushPromises()
    await wrapper.get('.calendar__work-head').trigger('click')
    await flushPromises()
    expect(goto).toHaveBeenCalledWith('anime')
    expect(anime.detailId).toBe(14)
    await button(wrapper, 'Lista de anime').trigger('click')
    expect(anime.detailId).toBeNull()
    expect(anime.sub).toBe('historyList')
    expect(localStorage.getItem('anime-sub')).toBe('historyList')
    expect(goto).toHaveBeenLastCalledWith('anime')
  })

  it('fila 37: ajusta episodio y filtros, conserva preferencias por serie y las restablece', async () => {
    const { anime, ui } = stores()
    vi.useFakeTimers()
    vi.spyOn(ui, 'pushNav').mockImplementation(() => {})
    vi.spyOn(anime, 'hidePreview').mockImplementation(() => {})
    vi.spyOn(anime, '_resolveTorrentVariants').mockResolvedValue(['Serie'])
    const releases = [
      { info_hash: 'high', title: '[Fansub] Serie - 01 [Español]', episode: 1, group: 'Fansub', quality: '1080p', seeders: 20 },
      { info_hash: 'low', title: '[Fansub] Serie - 01 [Español]', episode: 1, group: 'Fansub', quality: '1080p', seeders: 4 },
      { info_hash: 'dead', title: '[Fansub] Serie - 01 [Español]', episode: 1, group: 'Fansub', quality: '1080p', seeders: 0 },
      { info_hash: 'english', title: '[Otro] Serie - 02 [English]', episode: 2, group: 'Otro', quality: '720p', seeders: 25 },
      { info_hash: 'batch', title: '[Fansub] Serie completa [Español]', episode: 0, group: 'Fansub', quality: '1080p', seeders: 8 },
    ]
    vi.spyOn(anime, '_nyaaMultiFetch').mockResolvedValue(releases)
    vi.spyOn(anime, '_inspectTorrentContent').mockResolvedValue(undefined)
    const fetchEpisode = vi.spyOn(anime, 'fetchEpisodeTorrents').mockImplementation(() => {})
    const series = { al_id: 370, title: 'Serie', total_episodes: 2, format: 'TV' }
    await anime.openTorrents(series, 1)
    const wrapper = render(TorrentPanel, { global: { stubs: { BatchFileSelector: true } } })

    await button(wrapper, '+').trigger('click')
    expect(anime.targetEp).toBe(2)
    await vi.advanceTimersByTimeAsync(350)
    expect(fetchEpisode).toHaveBeenLastCalledWith(2)
    expect(anime.groupedEpisodes.map(group => group.episode)).toEqual([0, 2])
    await button(wrapper, 'Ver todos').trigger('click')
    expect(anime.groupedEpisodes.map(group => group.episode)).toEqual([0, 1, 2])

    await wrapper.findAll('.tp__filters .seg button').find(el => el.text().includes('Español')).trigger('click')
    await selectOption(wrapper, 'Calidad', '1080p')
    await selectOption(wrapper, 'Grupo', 'Fansub')
    expect(anime.filteredTorrents.map(t => t.info_hash)).toEqual(['high', 'low', 'batch'])
    await button(wrapper, 'Batch').trigger('click')
    expect(anime.filteredTorrents.map(t => t.info_hash)).toEqual(['batch'])
    await button(wrapper, 'Eps').trigger('click')
    await selectOption(wrapper, 'Ordenar torrents', 'Más seeds')
    expect(anime.groupedEpisodes[0].torrents.map(t => t.info_hash)).toEqual(['high', 'low'])
    await wrapper.get('.chk input').setValue(false)
    expect(anime.filteredTorrents.map(t => t.info_hash)).toContain('dead')
    await wrapper.get('.chk input').setValue(true)
    expect(anime.filteredTorrents.map(t => t.info_hash)).not.toContain('dead')

    anime.closeTorrents()
    await anime.openTorrents({ al_id: 371, title: 'Otra serie' })
    expect(anime.flt).toMatchObject({ lang: 'all', quality: '', group: '' })
    anime.closeTorrents()
    await anime.openTorrents(series)
    expect(anime.flt).toMatchObject({ lang: 'esp', quality: '1080p', group: 'Fansub' })
    await button(wrapper, 'Restablecer').trigger('click')
    expect(anime.flt).toMatchObject({ lang: 'all', quality: '', group: '', ep: 'all', hideDead: true, sort: 'relevance' })
    anime.closeTorrents()
    await anime.openTorrents(series)
    expect(anime.flt).toMatchObject({ lang: 'all', quality: '', group: '' })
  })

  it('fila 38: añade el torrent elegido y bloquea la fila durante la petición', async () => {
    const { anime, ui } = stores()
    vi.useFakeTimers()
    vi.spyOn(ui, 'pushNav').mockImplementation(() => {})
    vi.spyOn(ui, 'confirm').mockResolvedValue(true)
    vi.spyOn(anime, 'fetchEpisodeTorrents').mockImplementation(() => {})
    vi.spyOn(anime, 'loadLibrary').mockResolvedValue(undefined)
    const torrent = { info_hash: 'row-38-hash', torrent_url: 'https://nyaa.si/download/38.torrent',
      title: '[Grupo] Serie - 03 [1080p]', episode: 3, quality: '1080p', seeders: 10 }
    anime.torrentAnime = { al_id: 380, title: 'Serie', total_episodes: 3 }
    anime.torrents = [torrent]
    anime.qbt.connected = true
    let finishAdd
    api.post.mockImplementation(url => {
      if (url === '/api/anime/qbt/add') return new Promise(resolve => { finishAdd = resolve })
      return Promise.resolve(url === '/api/anime/qbt/space' ? {} : { ok: true })
    })
    const wrapper = render(TorrentPanel, { global: { stubs: { BatchFileSelector: true } } })
    await wrapper.get('.egrp__head').trigger('click')
    await wrapper.get('.torrent-result__actions button').trigger('click')
    await flushPromises()
    expect(api.post).toHaveBeenCalledWith('/api/anime/qbt/add', {
      magnet: '', torrent_url: torrent.torrent_url, anime_title: 'Serie',
    })
    const action = wrapper.get('.torrent-result__actions button')
    expect(action.attributes('disabled')).toBeDefined()
    expect(action.text()).toContain('Preparando')
    finishAdd({ ok: true })
    await flushPromises()
    expect(action.text()).toContain('Añadido')
    expect(action.attributes('disabled')).toBeDefined()
  })

  it('fila 40: actualiza vista previa y envía fuente, cuerpo, borde, sombra, posición y negrita', async () => {
    const { anime } = stores()
    vi.useFakeTimers()
    anime.nativeSubStyle = { ...SUB_STYLE_DEFAULT, font: 'Fuente ausente', bold: '0' }
    anime.nativePlayer = {
      loading: false, paused: true, pos: 10, duration: 60,
      anime: { id: 40, title: 'Serie', episodes: [{ num: 1, in_local: true }] },
      ep: { num: 1 }, playlist: null, audioTracks: [], subTracks: [], aid: 1, sid: 0,
      isLive: false, yaHorneado: false, tier: 'off', speed: 1, fullscreen: false,
      subScale: 1, subSync: 0, bright: 1, sat: 1,
    }
    api.get.mockImplementation(async url => url === '/api/subtitle/fonts'
      ? { fonts: [{ family: 'Noto Sans' }] } : { overrides: '' })
    const Harness = defineComponent({ components: { SubStyleCard, NativePlayerOverlay },
      template: '<div><SubStyleCard /><NativePlayerOverlay /></div>' })
    const wrapper = render(Harness, { global: { stubs: { Icon: true } } })
    await flushPromises()
    const card = wrapper.findComponent(SubStyleCard)
    expect(card.text()).toContain('no está instalada')
    await selectOption(card, 'Fuente de subtítulos', 'Noto Sans')
    expect(card.text()).not.toContain('no está instalada')

    const sliders = card.findAll('input[type="range"]')
    await sliders[0].setValue('34')
    await sliders[1].setValue('2')
    await sliders[2].setValue('3')
    await sliders[3].setValue('55')
    await button(card, 'Negrita').trigger('click')
    await flushPromises()
    expect(card.vm.previewStyle).toMatchObject({ top: '55%', fontWeight: 700 })
    expect(card.vm.previewStyle.WebkitTextStroke).not.toBe('none')
    expect(card.vm.previewStyle.textShadow).not.toBe('none')
    for (const prop of [
      ['sub-font', 'Noto Sans'], ['sub-font-size', '34'], ['sub-border-size', '2'],
      ['sub-shadow-offset', '3'], ['sub-pos', '55'], ['sub-bold', 'yes'],
    ]) expect(nativeSend).toHaveBeenCalledWith('setprop', { name: prop[0], value: prop[1] })
  })
})
