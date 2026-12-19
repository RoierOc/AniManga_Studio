// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const { animeStore, nativeSend } = vi.hoisted(() => ({
  animeStore: {
    nativePlayer: null,
    nativeVol: 72,
    epMeta: {}, library: [], loadEpMeta: vi.fn(),
    nativeSubStyle: { position: 100 },
    nativeSkipTarget: vi.fn(() => null),
    nativeSeek: vi.fn(),
    nativePause: vi.fn(),
    closeNative: vi.fn(),
    setNativeVol: vi.fn(),
    setNativeAudio: vi.fn(),
    setNativeSub: vi.fn(),
    setNative4kTier: vi.fn(),
    setNativeSpeed: vi.fn(),
    setNativeSubScale: vi.fn(),
    setNativeSubSync: vi.fn(),
    setNativeBright: vi.fn(),
    setNativeHdr: vi.fn(),
    setNativeSat: vi.fn(),
    nativeSkipOp: vi.fn(),
    toggleNativeFullscreen: vi.fn(),
    playNative: vi.fn(),
  },
  nativeSend: vi.fn(),
}))

vi.mock('@/stores/anime', () => ({ useAnimeStore: () => animeStore }))
vi.mock('@/lib/nativeBridge', () => ({ send: nativeSend, onMessage: vi.fn(() => () => {}) }))
vi.mock('@/lib/api', () => ({ api: { post: vi.fn().mockResolvedValue({ tracks: [] }) } }))

import NativePlayerOverlay from './NativePlayerOverlay.vue'
import { useLanguageStudyStore } from '@/stores/languageStudy'

let wrapper

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  vi.clearAllMocks()
  animeStore.epMeta = {}; animeStore.library = []
  animeStore.nativePlayer = {
    loading: false, paused: true, pos: 10, duration: 60,
    anime: { id: 7, title: 'Nisekoi', episodes: [{ num: 1, in_local: true }, { num: 2, in_local: true }] },
    ep: { num: 1 }, playlist: null, audioTracks: [], subTracks: [], aid: 1, sid: 0,
    isLive: false, yaHorneado: false, tier: 'off', speed: 1, fullscreen: false,
    subScale: 1, subSync: 0, bright: 1, sat: 1,
  }
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
})

describe('NativePlayerOverlay · accesibilidad de controles', () => {
  it('ofrece RAVU en cine y envía el perfil desde el selector existente', async () => {
    animeStore.nativePlayer.isLive = true
    wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
    await wrapper.get('button[aria-label="Shaders"]').trigger('click')
    const option = wrapper.findAll('.wp__menu button').find(button => button.text() === 'RAVU · Antihalos')
    expect(option).toBeDefined()
    expect(wrapper.text()).toContain('RTX VSR · NVIDIA')
    expect(wrapper.text()).not.toContain('Máxima calidad · H')
    await option.trigger('click')
    expect(animeStore.setNative4kTier).toHaveBeenCalledWith('live_ravu')
  })

  it('no ofrece shaders de cine en el selector de anime', async () => {
    wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
    await wrapper.get('button[aria-label="Anime4K"]').trigger('click')
    expect(wrapper.text()).not.toContain('RAVU · Antihalos')
    expect(wrapper.text()).toContain('Máxima calidad · H')
  })

  it('abre estudio, mantiene controles visibles y no intercepta teclas del panel', async () => {
    animeStore.nativePlayer.paused = false
    wrapper = mount(NativePlayerOverlay, { attachTo: document.body, global: { stubs: { Teleport: true, Icon: true } } })
    await wrapper.get('[aria-label="Modo estudio"]').trigger('click')
    expect(wrapper.find('aside[aria-label="Modo estudio"]').exists()).toBe(true)
    expect(animeStore.nativePlayer.studyActive).toBe(true)
    expect(wrapper.findAll('button').find(b => b.text() === 'Subtítulos').attributes('disabled')).toBeDefined()
    const study = useLanguageStudyStore()
    study.ready = true
    const language = wrapper.get('button[aria-label="Idioma de estudio"]')
    await language.trigger('keydown', { key: 'Enter' })
    await language.trigger('keydown', { key: 'ArrowDown' })
    await language.trigger('keydown', { key: 'Enter' })
    expect(study.language).toBe('ja')
    const field = wrapper.get('input[aria-label="Desfase de pista principal en segundos"]')
    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
    field.element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(animeStore.setNativeVol).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3100)
    expect(wrapper.get('.wp').classes()).not.toContain('is-idle')
    await wrapper.get('aside[aria-label="Modo estudio"]').trigger('keydown', { key: 'k' })
    expect(animeStore.nativePause).not.toHaveBeenCalled()
    nativeSend.mockClear()
    await wrapper.get('[aria-label="Ocultar ajustes de estudio"]').trigger('click')
    expect(wrapper.find('aside[aria-label="Modo estudio"]').exists()).toBe(false)
    expect(study.active).toBe(true)
    expect(nativeSend.mock.calls.some(([cmd, p]) => cmd === 'study' && p.action === 'stop')).toBe(false)
    await wrapper.get('[aria-label="Modo estudio"]').trigger('click')
    expect(wrapper.find('aside[aria-label="Modo estudio"]').exists()).toBe(true)
    await wrapper.get('[aria-label="Desactivar modo estudio"]').trigger('click')
    expect(nativeSend).toHaveBeenCalledWith('study', expect.objectContaining({ action: 'stop' }))
    // La restauración nativa es la autoridad al salir; no pisar sub-pos con el overlay.
    expect(nativeSend.mock.calls.some(([cmd, p]) => cmd === 'setprop' && p.name === 'sub-pos')).toBe(false)
  })
  it('expone la línea temporal como slider y admite Home/End', async () => {
    wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
    const slider = wrapper.get('[role="slider"]')

    expect(slider.attributes('aria-label')).toBe('Posición del episodio')
    expect(slider.attributes('aria-valuenow')).toBe('10')
    await slider.trigger('keydown', { key: 'Home' })
    expect(animeStore.nativeSeek).toHaveBeenCalledWith(0)
    await slider.trigger('keydown', { key: 'End' })
    expect(animeStore.nativeSeek).toHaveBeenLastCalledWith(60)
  })

  it('da un nombre accesible al control de volumen', () => {
    wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
    expect(wrapper.get('input[type="range"]').attributes('aria-label')).toBe('Volumen')
  })
})

it('usa menús compactos para audio y subtítulos y mantiene la elección nativa', async () => {
  animeStore.nativePlayer.audioTracks = [{ lang: 'jpn', title: 'Original', codec: 'flac' }, { lang: 'spa', title: 'Doblaje', codec: 'aac' }]
  animeStore.nativePlayer.subTracks = [{ lang: 'spa', codec: 'ass', title: 'Una pista larga para comprobar el menú', external: true }]
  animeStore.nativePlayer.sid = 1
  wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
  await wrapper.findAll('button').find(b => b.text() === 'Audio').trigger('click')
  const audio = wrapper.get('.wp__menu--tracks')
  expect(audio.text()).toContain('Japonés')
  await audio.findAll('.player-tracks__item')[1].trigger('click')
  expect(animeStore.setNativeAudio).toHaveBeenCalledWith(1)
  await wrapper.findAll('button').find(b => b.text() === 'Subtítulos').trigger('click')
  expect(wrapper.find('.wp__menu--subtitles').exists()).toBe(false)
  expect(wrapper.get('.wp__menu--tracks .player-tracks--compact').exists()).toBe(true)
  expect(wrapper.text()).toContain('Ajustar sincronización')
})

it('muestra títulos de metadatos y distingue vistos sin cambiar la selección de episodios', async () => {
  animeStore.epMeta = { 7: { 1: { title: 'El comienzo de la historia' }, 2: { title: 'Un encuentro inesperado' } } }
  animeStore.nativePlayer.anime.episodes[0].watched = true
  wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
  await wrapper.get('button[data-tip="Lista de episodios"]').trigger('click')
  const rows = wrapper.findAll('.wp__ep')
  expect(rows[0].text()).toContain('El comienzo de la historia')
  expect(rows[0].classes()).toContain('is-watched')
  expect(rows[1].find('.wp__ep-watched').exists()).toBe(false)
  expect(rows[1].classes()).not.toContain('is-watched')
  expect(animeStore.loadEpMeta).toHaveBeenCalledWith(animeStore.nativePlayer.anime)
  await rows[1].trigger('click')
  expect(animeStore.playNative).toHaveBeenCalledWith(animeStore.nativePlayer.anime, expect.objectContaining({ num: 2 }), 0, expect.any(Object))
})
it('usa el título de la playlist de cine y no consulta metadatos de anime', async () => {
  animeStore.nativePlayer.isLive = true
  animeStore.nativePlayer.playlist = [{ num: 1, label: 'T01E01', title: 'Piloto', in_local: true, watched: true }, { num: 2, label: 'T01E02', title: 'La decisión', in_local: true }]
  wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
  await wrapper.get('button[data-tip="Lista de episodios"]').trigger('click')
  expect(wrapper.findAll('.wp__ep')[0].text()).toContain('Piloto')
  expect(wrapper.findAll('.wp__ep')[0].classes()).toContain('is-watched')
  expect(animeStore.loadEpMeta).not.toHaveBeenCalled()
})

it('muestra el pico medido y solo ofrece ampliar luces para material SDR', async () => {
  animeStore.nativePlayer.hdrStatus = { source: false, display: true, peak: 1037, pq: false }
  wrapper = mount(NativePlayerOverlay, { global: { stubs: { Teleport: true, Icon: true } } })
  await wrapper.get('button[aria-label="Anime4K"]').trigger('click')
  await wrapper.findAll('button').find(b => b.text().includes('HDR y color')).trigger('click')
  expect(wrapper.get('.wp__menu--hdr').text()).toContain('1037 nits')
  await wrapper.get('[aria-label="Restar 50 nits"]').trigger('click')
  expect(animeStore.setNativeHdr).toHaveBeenCalledWith({ peak: 987 })
  await wrapper.findAll('button').find(b => b.text().includes('Ampliar luces SDR')).trigger('click')
  expect(animeStore.setNativeHdr).toHaveBeenCalledWith({ expand: true })
})
