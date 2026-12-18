// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const mocks = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), del: vi.fn() },
  upscale: { refrescar: vi.fn(), trabajoDe: () => null, disponible: false, calidades: [], cancelar: vi.fn() },
}))

vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/lib/usePrisma', async () => {
  const { ref } = await import('vue')
  return { usePrisma: () => ref(true) }
})
vi.mock('@/lib/useHeroAccent', () => ({ useHeroAccent: () => () => {} }))
vi.mock('@/lib/useAmbientVideo', async () => {
  const { ref } = await import('vue')
  return { useAmbientVideo: () => ref(false) }
})
vi.mock('@/lib/useModal', async () => {
  const { ref } = await import('vue')
  return { modalDepth: ref(0) }
})
vi.mock('@/lib/viewMemory', async () => {
  const { ref } = await import('vue')
  return { contextualRef: (_key, _name, initial) => ref(initial) }
})
vi.mock('@/stores/animeUpscale', () => ({ useAnimeUpscaleStore: () => mocks.upscale }))

import AnimeDetail from '@/views/anime/AnimeDetail.vue'
import EpisodeCard from '@/components/anime/EpisodeCard.vue'
import EpisodeRow from '@/components/anime/EpisodeRow.vue'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'
import { api } from '@/lib/api'

const passthrough = defineComponent({ template: '<div><slot /></div>' })

let wrapper
let store
let ui

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  const saved = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: key => saved.delete(key),
  })
  api.get.mockResolvedValue([])
  api.post.mockResolvedValue({ ok: true })
  mocks.upscale.refrescar.mockResolvedValue()
  store = useAnimeStore()
  ui = useUiStore()
  ui.toast = vi.fn()
  ui.confirm = vi.fn().mockResolvedValue(false)
  store.epMeta = {}
  store.epMetaNeedsTmdb = {}
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

function anime(overrides = {}) {
  return {
    id: 'anime-42', al_id: 42, title: 'Serie', format: 'TV', status: 'watching',
    total_episodes: 0, downloaded_count: 0, disk_size: 0, episodes: [], ...overrides,
  }
}

function openLibrary(entry) {
  store.library = [entry]
  store.detailId = entry.id
  store.previewAnime = null
}

function render() {
  wrapper = mount(AnimeDetail, {
    global: {
      stubs: {
        ContentPanel: passthrough,
        EpisodeHoverPreview: true,
        FranchiseMap: true, CreatorExplorer: true, SubtitleAvailability: true,
        CounterpartRow: true, ContextMenu: true, Icon: true, Spinner: true,
        EmptyState: true, ErrorState: true, FolderPicker: true,
        AnimeRelocationModal: true, AnimeNumberingModal: true, SubtitleManagerButton: true,
        Teleport: true,
      },
    },
  })
  return wrapper
}

it('43 · serializa el alta, libera el bloqueo y no promueve otra ficha', async () => {
  const first = anime({ id: 'preview-a', al_id: 42, title: 'Primera' })
  const other = anime({ id: 'preview-b', al_id: 43, title: 'Otra' })
  store.previewAnime = first
  let finish
  api.post.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const w = render()

  const add = w.get('[data-tip="Añadir a Mi Anime"]')
  await add.trigger('click')
  expect(add.element.disabled).toBe(true)
  expect(add.attributes('aria-busy')).toBe('true')
  expect(add.text()).toContain('Añadiendo…')
  await store.addToLibrary(first)
  expect(api.post).toHaveBeenCalledTimes(1)

  store.previewAnime = other
  finish({ ok: true, id: 'library-a', entry: { id: 'library-a', al_id: 42, title: 'Primera' } })
  await flushPromises()
  expect(store.previewAnime.title).toBe('Otra')
  expect(store.addingAnime[42]).toBeUndefined()
})

it('43 · libera el alta fallida y avisa sin sustituir la ficha', async () => {
  const entry = anime({ id: 'preview-fail', al_id: 44, title: 'Fallida' })
  store.previewAnime = entry
  api.post.mockRejectedValueOnce(new Error('offline'))
  const w = render()
  await w.get('[data-tip="Añadir a Mi Anime"]').trigger('click')
  await flushPromises()
  expect(store.addingAnime[44]).toBeUndefined()
  expect(store.previewAnime.title).toBe('Fallida')
  expect(ui.toast).toHaveBeenCalledWith('Error al añadir a biblioteca', 'error')
})

it('44 · reanuda el siguiente episodio reproducible y conserva Torrents cuando no queda ninguno', async () => {
  const entry = anime({ id: 'own-44', episodes: [
    { num: 1, in_local: true, watched: true },
    { num: 2, in_local: true, watched: false },
  ] })
  openLibrary(entry)
  const play = vi.spyOn(store, 'play').mockResolvedValue()
  const torrents = vi.spyOn(store, 'openTorrents').mockImplementation(() => {})
  const w = render()
  expect(w.get('.mbtn--play').text()).toContain('Ep 2')
  await w.get('.mbtn--play').trigger('click')
  expect(play).toHaveBeenCalledWith(entry, entry.episodes[1])

  wrapper.unmount()
  const finished = anime({ id: 'own-44b', episodes: [{ num: 1, in_local: true, watched: true }] })
  openLibrary(finished)
  const second = render()
  expect(second.find('.mbtn--play').exists()).toBe(false)
  await second.get('.dhero__mgmt button').trigger('click')
  expect(torrents).toHaveBeenCalledWith(finished)
})

it('45 · guarda los estados elegidos, cierra el menú y revierte con aviso si falla', async () => {
  const entry = anime({ id: 'own-45' })
  openLibrary(entry)
  const w = render()
  const choose = async label => {
    await w.get('.dstatus__btn').trigger('click')
    const option = w.findAll('[role="option"]').find(item => item.text().trim() === label)
    await option.trigger('click')
    expect(w.find('.dstatus__menu').exists()).toBe(false)
    await flushPromises()
  }

  await choose('Completado')
  expect(entry.status).toBe('completed')
  expect(api.post).toHaveBeenCalledWith('/api/anime/library/own-45/status', { status: 'completed' })
  await choose('Sin estado')
  expect(entry.status).toBe('')

  api.post.mockRejectedValueOnce(new Error('offline'))
  await choose('Viendo')
  expect(entry.status).toBe('')
  expect(ui.toast).toHaveBeenCalledWith('No se pudo cambiar el estado', 'error')
})

it('46 · separa episodios vistos de descargados y muestra discos y tamaño', () => {
  openLibrary(anime({ id: 'own-46', total_episodes: 5, downloaded_count: 4,
    disk_size: 1_073_741_824, storage_disks: ['D:'], download_disks: ['E:'],
    episodes: [
      { num: 1, ep_type: 'episode', watched: true, in_local: true },
      { num: 2, ep_type: 'episode', watched: false, in_local: true },
      { num: 0, ep_type: 'batch', watched: true, in_local: true },
      { num: 3, ep_type: 'special', watched: true, in_local: true },
    ],
  }))
  const w = render()
  expect(w.get('.dhero__count').text()).toContain('1 / 5 vistos')
  expect(w.get('.dhero__sub').text()).toContain('4 descargados')
  const disks = w.findAll('.dhero__disk').map(node => node.text()).join(' ')
  expect(disks).toContain('D:')
  expect(disks).toContain('E:')
  expect(disks).toContain('1.00 GB')
})

it('47 · genera episodios de reserva sin descargarlos y mantiene la búsqueda de torrents', async () => {
  openLibrary(anime({ id: 'own-47', total_episodes: 2, episodes: [] }))
  const torrents = vi.spyOn(store, 'openTorrents').mockImplementation(() => {})
  const w = render()
  const cards = w.findAllComponents(EpisodeCard)
  expect(cards).toHaveLength(2)
  expect(cards.map(card => card.props('ep'))).toEqual([
    expect.objectContaining({ num: 1, in_local: false, in_qbt: false, watched: false }),
    expect.objectContaining({ num: 2, in_local: false, in_qbt: false, watched: false }),
  ])
  expect(w.findAll('.ep--missing')).toHaveLength(2)
  await w.findAll('.ep--missing')[0].get('.ep__thumb').trigger('click')
  expect(store.openTorrents).toHaveBeenCalledWith(expect.objectContaining({ id: 'own-47' }), 1)
  await w.get('.dhero__mgmt').findAll('button').find(button => button.text().includes('Torrents')).trigger('click')
  expect(torrents).toHaveBeenCalledWith(expect.objectContaining({ id: 'own-47' }))
})

it('48 · amplía episodios principales y mantiene especiales separados en cuadrícula y lista', async () => {
  const main = Array.from({ length: 72 }, (_, i) => ({ num: i + 1, ep_type: 'episode', in_local: true }))
  const specials = [
    { num: 1, ep_type: 'special', title: 'OVA 1', in_local: true },
    { num: 2, ep_type: 'special', title: 'Movie 2', in_local: true },
  ]
  openLibrary(anime({ id: 'own-48', total_episodes: 72, episodes: [...main, ...specials] }))
  const w = render()
  const grids = w.findAll('.epgrid')
  expect(grids[0].findAllComponents(EpisodeCard)).toHaveLength(70)
  expect(w.get('section[aria-label="OVA y OAD"]').findAllComponents(EpisodeCard)).toHaveLength(1)
  expect(w.get('section[aria-label="Películas"]').findAllComponents(EpisodeCard)).toHaveLength(1)

  await w.get('.epmore button').trigger('click')
  expect(w.findAll('.epgrid')[0].findAllComponents(EpisodeCard)).toHaveLength(72)
  const keys = w.findAllComponents(EpisodeCard).map(card => card.vm.$.vnode.key)
  expect(keys).toContain('1')
  expect(keys).toContain('sp-1')
  expect(new Set(keys).size).toBe(keys.length)

  await w.get('[aria-label="Lista"]').trigger('click')
  expect(w.findAllComponents(EpisodeRow)).toHaveLength(74)
  expect(w.get('section[aria-label="OVA y OAD"]').findAllComponents(EpisodeRow)).toHaveLength(1)
  expect(w.get('section[aria-label="Películas"]').findAllComponents(EpisodeRow)).toHaveLength(1)
})
