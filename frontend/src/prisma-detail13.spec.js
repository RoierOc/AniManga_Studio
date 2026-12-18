// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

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
  const { computed } = await import("vue")
  return { useAmbientVideo: (_video, _viewport, enabled) => computed(enabled) }
})
vi.mock('@/lib/useModal', async () => {
  const { ref } = await import('vue')
  return { modalDepth: ref(0) }
})
vi.mock('@/stores/animeUpscale', () => ({ useAnimeUpscaleStore: () => mocks.upscale }))

import AnimeDetail from '@/views/anime/AnimeDetail.vue'
import { useSubBatchStore } from '@/stores/subbatch'
import EpisodeCard from '@/components/anime/EpisodeCard.vue'
import EpisodeRow from '@/components/anime/EpisodeRow.vue'
import { useAnimeStore } from '@/stores/anime'
import { useUiStore } from '@/stores/ui'

const passthrough = defineComponent({ template: '<div><slot /></div>' })
const FolderPickerStub = defineComponent({
  props: { open: Boolean, title: String },
  emits: ['update:open'],
  template: '<div v-if="open" data-test="folder-picker"><span>{{ title }}</span><button @click="$emit(\'update:open\', false)">Cerrar</button></div>',
})

let pinia
let store
let ui
let wrappers = []

function anime(overrides = {}) {
  return {
    id: 'own-13', al_id: 13, mal_id: 130, title: 'Serie de prueba', format: 'TV',
    status: 'watching', total_episodes: 0, downloaded_count: 0, disk_size: 0,
    episodes: [], genres: [], ...overrides,
  }
}

function openLibrary(entry) {
  store.library = [entry]
  store.detailId = entry.id
  store.previewAnime = null
}

function render() {
  const wrapper = mount(AnimeDetail, {
    attachTo: document.body,
    global: {
      plugins: [pinia],
      stubs: {
        ContentPanel: passthrough, EpisodeHoverPreview: true, CreatorExplorer: true,
        SubtitleAvailability: true, CounterpartRow: true, Icon: true,
        FolderPicker: FolderPickerStub, AnimeRelocationModal: true,
        AnimeNumberingModal: true, SubtitleManagerButton: true,
      },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}

function discard(wrapper) {
  wrapper.unmount()
  wrappers = wrappers.filter(item => item !== wrapper)
}

async function clickButton(wrapper, label) {
  const button = wrapper.findAll('button').find(item => item.text().trim().includes(label))
  expect(button, `botón «${label}»`).toBeTruthy()
  await button.trigger('click')
}

async function openManagement(wrapper) {
  await wrapper.get('button[aria-label="Mantenimiento"]').trigger('click')
  await flushPromises()
  const menu = document.body.querySelector('[role="menu"][aria-label="Mantenimiento del anime"]')
  expect(menu).toBeTruthy()
  return menu
}

async function clickMenuItem(menu, label) {
  const item = [...menu.querySelectorAll('[role="menuitem"]')]
    .find(button => button.textContent.trim() === label)
  expect(item, `opción «${label}»`).toBeTruthy()
  item.click()
  await flushPromises()
}

async function openCardMenu(wrapper, episode) {
  const card = wrapper.findAllComponents(EpisodeCard).find(item => item.props('ep').num === episode)
  expect(card, `tarjeta del episodio ${episode}`).toBeTruthy()
  await card.trigger('contextmenu', { clientX: 32, clientY: 32 })
  await flushPromises()
  const menu = document.body.querySelector('[role="menu"][aria-label="Acciones"]')
  expect(menu).toBeTruthy()
  return menu
}

async function chooseType(wrapper, episode, label, list = false) {
  if (list) {
    const row = wrapper.findAllComponents(EpisodeRow).find(item => item.props('ep').num === episode)
    expect(row, `fila del episodio ${episode}`).toBeTruthy()
    await row.get('[data-tip="Cambiar tipo de episodio"]').trigger('click')
  } else {
    await clickMenuItem(await openCardMenu(wrapper, episode), 'Cambiar tipo de episodio')
  }
  const option = [...document.body.querySelectorAll('.ctx-backdrop button')]
    .find(button => button.textContent.trim() === label)
  expect(option, `tipo «${label}»`).toBeTruthy()
  option.click()
  await flushPromises()
}

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
    clear: () => values.clear(),
  })
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
  document.body.innerHTML = ''
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()
  mocks.api.get.mockResolvedValue([])
  mocks.api.post.mockResolvedValue({})
  mocks.api.del.mockResolvedValue({})
  mocks.upscale.refrescar.mockResolvedValue()
  store = useAnimeStore(pinia)
  ui = useUiStore(pinia)
  ui.toast = vi.fn()
  store.epMeta = {}
  store.epMetaNeedsTmdb = {}
})

afterEach(() => {
  vi.useRealTimers()
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('data-theme')
})

it('fila 8: añade una obra externa y habilita estado y acciones de biblioteca', async () => {
  const preview = anime({ id: 'preview-8', al_id: 8, title: 'Obra externa' })
  const owned = anime({ id: 'own-8', al_id: 8, title: 'Obra externa', status: 'plan_to_watch' })
  store.previewAnime = preview
  mocks.api.get.mockImplementation(async path => path === '/api/anime/library' ? [owned] : [])
  mocks.api.post.mockImplementation(async path => path === '/api/anime/library/add'
    ? { ok: true, id: owned.id, entry: owned } : {})
  const wrapper = render()

  await wrapper.get('[data-tip="Añadir a Mi Anime"]').trigger('click')
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/add', expect.objectContaining({ al_id: 8, title: 'Obra externa' }))
  expect(store.detailId).toBe(owned.id)
  expect(store.previewAnime).toBeNull()
  expect(wrapper.get('.dstatus__btn').exists()).toBe(true)

  await wrapper.get('.dstatus__btn').trigger('click')
  await wrapper.findAll('[role="option"]').find(option => option.text().trim() === 'Completado').trigger('click')
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/own-8/status', { status: 'completed' })
  const torrents = vi.spyOn(store, 'openTorrents').mockImplementation(() => {})
  await clickButton(wrapper, 'Torrents')
  expect(torrents).toHaveBeenCalledWith(expect.objectContaining({ id: 'own-8' }))
})

it('fila 11: abre fichas relacionadas desde mapa y lista de franquicia', async () => {
  const current = anime({ id: 'own-11', al_id: 1100, title: 'Original' })
  openLibrary(current)
  store.franchise[1100] = [
    { al_id: 1100, title: 'Original', is_current: true },
    { al_id: 1101, title: 'Secuela' },
    { al_id: 1102, title: 'Derivada' },
  ]
  store.franchiseLinks[1100] = []
  const wrapper = render()
  await clickButton(wrapper, 'Relacionados')

  expect(wrapper.find('.fmap__route').exists()).toBe(true)
  await wrapper.get('button[aria-label="2. Abrir Secuela"]').trigger('click')
  await flushPromises()
  expect(store.previewAnime).toMatchObject({ al_id: 1101, title: 'Secuela' })

  store.previewAnime = null
  store.detailId = current.id
  await nextTick()
  await clickButton(wrapper, 'Relacionados')
  await clickButton(wrapper, 'Lista')
  await wrapper.get('.fran__row[aria-label="Abrir Derivada"]').trigger('click')
  await flushPromises()
  expect(store.previewAnime).toMatchObject({ al_id: 1102, title: 'Derivada' })
  store.previewAnime = null
  store.detailId = current.id
  await nextTick()
  expect(wrapper.get('.dtab.is-on').text()).toContain('Relacionados')
  expect(wrapper.get('.fran__modes [aria-pressed=true]').text()).toBe('Lista')
})

it('fila 12: conserva reproducir y visto al alternar cuadrícula y lista', async () => {
  const ep = { num: 1, filename: 'ep1.mkv', in_local: true, watched: false }
  const entry = anime({ id: 'own-12', episodes: [ep], total_episodes: 1 })
  openLibrary(entry)
  const play = vi.spyOn(store, 'play').mockResolvedValue()
  const wrapper = render()

  const card = wrapper.findComponent(EpisodeCard)
  await card.get('.ep__thumb').trigger('click')
  expect(play).toHaveBeenCalledWith(entry, ep)
  await clickMenuItem(await openCardMenu(wrapper, 1), 'Marcar como visto')
  expect(ep.watched).toBe(true)

  await wrapper.get('button[aria-label="Lista"]').trigger('click')
  const row = wrapper.findComponent(EpisodeRow)
  await row.get('.eprow__thumb').trigger('click')
  await row.get('[data-tip="No visto"]').trigger('click')
  await flushPromises()
  expect(play).toHaveBeenLastCalledWith(entry, ep)
  expect(ep.watched).toBe(false)
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/own-12/watched', expect.objectContaining({ episode: 1 }))
})

it('fila 49: busca episodios ausentes y muestra progreso sin iniciar descargas', async () => {
  const entry = anime({ id: 'own-49', episodes: [
    { num: 1, filename: 'incomplete.mkv', in_qbt: true, progress: 38, file_index: 1, in_local: false },
    { num: 2, filename: 'missing.mkv', in_local: false, in_qbt: false },
  ] })
  openLibrary(entry)
  const torrents = vi.spyOn(store, 'openTorrents').mockImplementation(() => {})
  const play = vi.spyOn(store, 'play').mockResolvedValue()
  const wrapper = render()

  const cards = wrapper.findAllComponents(EpisodeCard)
  expect(cards.find(item => item.props('ep').num === 1).get('.ep__thumb').element.disabled).toBe(true)
  expect(cards.find(item => item.props('ep').num === 1).get('.ep__dlbar').exists()).toBe(true)
  await cards.find(item => item.props('ep').num === 2).get('.ep__thumb').trigger('click')
  expect(torrents).toHaveBeenCalledWith(entry, 2)
  expect(play).not.toHaveBeenCalled()

  await wrapper.get('button[aria-label="Lista"]').trigger('click')
  const rows = wrapper.findAllComponents(EpisodeRow)
  const downloading = rows.find(item => item.props('ep').num === 1)
  const missing = rows.find(item => item.props('ep').num === 2)
  expect(downloading.get('.eprow__status').text()).toContain('Descargando 38%')
  expect(downloading.get('.eprow__thumb').element.disabled).toBe(true)
  await missing.get('.eprow__searchbtn').trigger('click')
  expect(torrents).toHaveBeenLastCalledWith(entry, 2)
})

it('fila 51: conserva información, descripción, visto y reserva sin descripción en ambas vistas', async () => {
  const first = { num: 1, filename: 'ep1.mkv', in_local: true, watched: false }
  const second = { num: 2, filename: 'ep2.mkv', in_local: true, watched: false }
  const entry = anime({ id: 'own-51', mal_id: 5151, episodes: [first, second] })
  openLibrary(entry)
  store.epMeta[entry.id] = { 1: { title: 'Episodio uno', overview: 'Descripción completa del episodio.' } }
  mocks.api.get.mockImplementation(async path => path.startsWith('/api/anime/media_info/')
    ? { video: { width: 1920, height: 1080, codec: 'AV1' }, container: 'mkv', duration_seconds: 3600, size_bytes: 1024, audio_tracks: [], subtitle_tracks: [] }
    : path.startsWith('/api/anime/episode_info/') ? {} : [])
  const wrapper = render()

  await clickMenuItem(await openCardMenu(wrapper, 1), 'Información del archivo')
  await flushPromises()
  expect(document.body.querySelector('[role="dialog"]').textContent).toContain('1920 × 1080')
  document.body.querySelector('[role="dialog"] [aria-label="Cerrar"]').click()
  await nextTick()

  await clickMenuItem(await openCardMenu(wrapper, 1), 'Descripción')
  expect(wrapper.findAllComponents(EpisodeCard).find(item => item.props('ep').num === 1).text()).toContain('Descripción completa del episodio.')
  await clickMenuItem(await openCardMenu(wrapper, 2), 'Descripción')
  await flushPromises()
  expect(wrapper.findAllComponents(EpisodeCard).find(item => item.props('ep').num === 2).text()).toContain('Sin descripción disponible')
  await clickMenuItem(await openCardMenu(wrapper, 2), 'Ocultar descripción')
  await clickMenuItem(await openCardMenu(wrapper, 2), 'Marcar como visto')
  expect(second.watched).toBe(true)

  await wrapper.get('button[aria-label="Lista"]').trigger('click')
  const rows = wrapper.findAllComponents(EpisodeRow)
  await rows.find(item => item.props('ep').num === 1).get('[data-tip="Información del archivo"]').trigger('click')
  await flushPromises()
  expect(document.body.querySelector('[role="dialog"]').textContent).toContain('Información del archivo')
  document.body.querySelector('[role="dialog"] [aria-label="Cerrar"]').click()
  await rows.find(item => item.props('ep').num === 2).get('[data-tip="Descripción"]').trigger('click')
  await flushPromises()
  expect(rows.find(item => item.props('ep').num === 2).text()).toContain('Sin descripción disponible')
  await rows.find(item => item.props('ep').num === 2).get('[data-tip="No visto"]').trigger('click')
  await flushPromises()
  expect(second.watched).toBe(false)
})

it('fila 52: corrige tipo por nombre de archivo, recarga y avisa si falla', async () => {
  const episodes = [1, 2, 3].map(num => ({ num, filename: `ep${num}.mkv`, in_local: true, watched: false }))
  const entry = anime({ id: 'own-52', episodes: [...episodes] })
  let persisted = [...episodes]
  openLibrary(entry)
  mocks.api.get.mockImplementation(async path => path === '/api/anime/library'
    ? [{ ...entry, episodes: persisted }] : [])
  mocks.api.post.mockImplementation(async (path, body) => {
    if (!path.endsWith('/ep_override')) return {}
    if (body.filename === 'ep3.mkv') throw new Error('offline')
    persisted = body.type === 'hidden'
      ? persisted.filter(ep => ep.filename !== body.filename)
      : persisted.map(ep => ep.filename === body.filename ? { ...ep, ep_type: body.type } : ep)
    return {}
  })
  const wrapper = render()

  await chooseType(wrapper, 1, 'Marcar como especial')
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/own-52/ep_override', { filename: 'ep1.mkv', type: 'special' })
  expect(mocks.api.get).toHaveBeenCalledWith('/api/anime/library')
  expect(store.detail.episodes.find(ep => ep.filename === 'ep1.mkv').ep_type).toBe('special')

  await wrapper.get('button[aria-label="Lista"]').trigger('click')
  await chooseType(wrapper, 2, 'Ocultar', true)
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/own-52/ep_override', { filename: 'ep2.mkv', type: 'hidden' })
  expect(store.detail.episodes.some(ep => ep.filename === 'ep2.mkv')).toBe(false)

  await wrapper.get('button[aria-label="Cuadrícula"]').trigger('click')
  await chooseType(wrapper, 3, 'Marcar como episodio')
  expect(ui.toast).toHaveBeenCalledWith('No se pudo cambiar el tipo', 'error')
})

it('fila 56: ofrece carpeta local solo con AniList y conserva las demás acciones propias', async () => {
  const withId = anime({ id: 'own-56a', al_id: 560 })
  openLibrary(withId)
  const wrapper = render()
  let menu = await openManagement(wrapper)
  await clickMenuItem(menu, 'Añadir carpeta local')
  expect(wrapper.find('[data-test="folder-picker"]').text()).toContain('Añadir carpeta local a Serie de prueba')
  await wrapper.get('[data-test="folder-picker"] button').trigger('click')

  discard(wrapper)
  const withoutId = anime({ id: 'own-56b', al_id: null })
  openLibrary(withoutId)
  const second = render()
  menu = await openManagement(second)
  const labels = [...menu.querySelectorAll('[role="menuitem"]')].map(item => item.textContent.trim())
  expect(labels).not.toContain('Añadir carpeta local')
  expect(labels).toEqual(expect.arrayContaining(['Enlazar torrent de qBittorrent', 'Cambiar portada o fondo', 'Eliminar de Mi Anime']))
})

it('fila 58: cambia pestaña y portada con bloqueo, permite cerrar y confirma el restablecimiento', async () => {
  const entry = anime({ id: 'own-58', cover: '/poster-current.jpg', banner: '/banner-current.jpg' })
  openLibrary(entry)
  mocks.api.get.mockImplementation(async path => {
    if (path.endsWith('/cover_options')) return { current: entry.cover, options: [
      { url: entry.cover, label: 'Portada actual', source: 'anilist' },
      { url: '/poster-new.jpg', label: 'Portada nueva', source: 'tmdb' },
    ] }
    if (path.includes('/backdrop_options?target=banner_detail')) return { current: entry.banner, options: [
      { url: entry.banner, label: 'Fondo actual', source: 'anilist' },
      { url: '/banner-new.jpg', label: 'Fondo nuevo', source: 'tmdb' },
    ] }
    if (path === '/api/anime/library') return [entry]
    return []
  })
  const wrapper = render()
  let menu = await openManagement(wrapper)
  await clickMenuItem(menu, 'Cambiar portada o fondo')
  await flushPromises()
  expect(document.body.querySelector('.bmodal--covers .coveropt.is-current').textContent).toContain('Portada actual')
  document.body.querySelector('.bmodal--covers .bmodal__x').click()
  await nextTick()
  expect(store.coverPicker).toBeNull()

  menu = await openManagement(wrapper)
  await clickMenuItem(menu, 'Cambiar portada o fondo')
  await flushPromises()
  const detailBackdropTab = [...document.body.querySelectorAll('.pickertabs button')]
    .find(button => button.textContent.trim() === 'Fondo de esta página')
  expect(detailBackdropTab).toBeTruthy()
  detailBackdropTab.click()
  await flushPromises()
  expect(store.coverPicker.tab).toBe('banner_detail')
  expect(document.body.querySelector('.bmodal--covers .coveropt.is-current').textContent).toContain('Fondo actual')

  let finishSave
  mocks.api.post.mockImplementation(path => path.endsWith('/backdrop')
    ? new Promise(resolve => { finishSave = resolve }) : Promise.resolve({}))
  const newCover = [...document.body.querySelectorAll('.bmodal--covers .coveropt')]
    .find(button => button.textContent.includes('Fondo nuevo'))
  newCover.click()
  await nextTick()
  expect(store.coverSaving).toBe(true)
  expect(store.coverPicker.tab).toBe('banner_detail')
  expect(document.body.querySelector('.bmodal--covers .coveropt').disabled).toBe(true)
  finishSave({})
  await flushPromises()
  expect(store.coverPicker).toBeNull()
  expect(ui.toast).toHaveBeenCalledWith('Fondo actualizado', 'ok')

  menu = await openManagement(wrapper)
  await clickMenuItem(menu, 'Restablecer portadas')
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/own-58/reset_cover', {})
  expect(ui.toast).toHaveBeenCalledWith('Portadas restablecidas', 'ok')
})

it('fila 60: retira sin borrar archivos, deshace y comunica el fallo', async () => {
  const entry = anime({ id: 'own-60', title: 'Serie propia', al_id: 600 })
  let present = true
  openLibrary(entry)
  mocks.api.get.mockImplementation(async path => path === '/api/anime/library' ? (present ? [entry] : []) : [])
  mocks.api.del.mockImplementation(async () => { present = false })
  mocks.api.post.mockImplementation(async path => {
    if (path !== '/api/anime/library/add') return {}
    present = true
    return { ok: true, id: entry.id, entry }
  })
  const wrapper = render()

  await clickMenuItem(await openManagement(wrapper), 'Eliminar de Mi Anime')
  await flushPromises()
  expect(mocks.api.del).toHaveBeenCalledWith('/api/anime/library/own-60', { body: { delete_files: false } })
  const removed = ui.toast.mock.calls.find(([message]) => message === '«Serie propia» quitada de la biblioteca')
  expect(removed?.[2]).toBe(7000)
  expect(removed?.[3]).toMatchObject({ label: 'Deshacer' })
  await removed[3].fn()
  await flushPromises()
  expect(mocks.api.post).toHaveBeenCalledWith('/api/anime/library/add', expect.objectContaining({ al_id: 600 }))
  expect(store.library).toContainEqual(expect.objectContaining({ id: 'own-60' }))

  store.detailId = entry.id
  mocks.api.del.mockRejectedValueOnce(new Error('offline'))
  await clickMenuItem(await openManagement(render()), 'Eliminar de Mi Anime')
  expect(ui.toast).toHaveBeenCalledWith('No se pudo eliminar', 'error')
})

it('fila 62: muestra sinopsis remota o local y abre el explorador desde un tag', async () => {
  const entry = anime({ id: 'own-62', al_id: 62, synopsis: 'Sinopsis local de reserva.' })
  openLibrary(entry)
  store.fullSyn[62] = ''
  store.tags[62] = [{ name: 'Magic', rank: 88 }]
  const wrapper = render()
  await clickButton(wrapper, 'Detalles')
  expect(wrapper.get('.dinfo__syn').text()).toBe('Sinopsis local de reserva.')

  store.fullSyn[62] = 'Sinopsis remota completa y sin recorte.'
  await nextTick()
  expect(wrapper.get('.dinfo__syn').text()).toBe('Sinopsis remota completa y sin recorte.')
  await wrapper.get('.chip').trigger('click')
  await flushPromises()
  const browse = mocks.api.get.mock.calls.map(([path]) => path).find(path => path.startsWith('/api/anime/browse_tag?'))
  expect(new URL(browse, 'http://app.test').searchParams.get('tag')).toBe('Magic')
  expect(new URL(browse, 'http://app.test').searchParams.get('al_id')).toBe('62')
  expect(store.tagBrowse).toBe('Magic')
})

it('fila 63: distingue carga, error, umbral vacío, reintento y apertura de resultado', async () => {
  const entry = anime({ id: 'own-63', al_id: 63 })
  openLibrary(entry)
  store.tags[63] = [{ name: 'Aventura', rank: 80 }]
  let rejectFirst
  let calls = 0
  mocks.api.get.mockImplementation(path => {
    if (!path.startsWith('/api/anime/browse_tag?')) return Promise.resolve([])
    calls++
    if (calls === 1) return new Promise((_, reject) => { rejectFirst = reject })
    if (calls === 2) return Promise.resolve([])
    return Promise.resolve([{ al_id: 630, title: 'Resultado de aventura' }])
  })
  const wrapper = render()
  await clickButton(wrapper, 'Detalles')
  await wrapper.get('.chip').trigger('click')
  await nextTick()
  expect(store.tagBrowseState).toBe('loading')
  expect(document.body.querySelector('.bmodal .center')).toBeTruthy()

  rejectFirst(new Error('AniList desconectado'))
  await flushPromises()
  expect(document.body.querySelector('.empty-state__title').textContent).toBe('No se pudo consultar AniList.')
  const retry = [...document.body.querySelectorAll('.empty-state__action button')]
    .find(button => button.textContent.includes('Reintentar'))
  retry.click()
  await flushPromises()
  expect(document.body.querySelector('.empty-state__title').textContent).toContain('Sin resultados para')

  const rank = [...document.body.querySelectorAll('.bmodal__rank button')]
    .find(button => button.textContent.trim() === '90%+')
  rank.click()
  await flushPromises()
  const request = mocks.api.get.mock.calls.map(([path]) => path)
    .filter(path => path.startsWith('/api/anime/browse_tag?')).at(-1)
  expect(new URL(request, 'http://app.test').searchParams.get('min_rank')).toBe('90')
  const result = document.body.querySelector('[aria-label="Abrir Resultado de aventura"]')
  expect(result).toBeTruthy()
  result.click()
  await flushPromises()
  expect(store.previewAnime).toMatchObject({ al_id: 630, title: 'Resultado de aventura' })
  expect(store.tagBrowse).toBeNull()
})

it('fila 64: abre y cierra listas y recomendaciones y muestra el estado sin relacionados', async () => {
  const entry = anime({ id: 'own-64', al_id: 64 })
  const listResult = { al_id: 640, title: 'Anime de la lista' }
  const recommendation = { al_id: 641, title: 'Recomendación' }
  openLibrary(entry)
  store.franchise[64] = [{ al_id: 64, title: entry.title, is_current: true }]
  store.stacks[64] = [{ id: 'stack-64', name: 'Favoritos MAL' }]
  store.recs[64] = [recommendation]
  mocks.api.get.mockImplementation(async path => path.includes('/stacks/browse/stack-64')
    ? { stack: { id: 'stack-64', name: 'Favoritos MAL' }, items: [listResult] } : [])
  const wrapper = render()
  await clickButton(wrapper, 'Relacionados')

  await wrapper.get('.chip--stack').trigger('click')
  await flushPromises()
  expect(document.body.textContent).toContain('Anime de la lista')
  document.body.querySelector('.bmodal__x').click()
  await nextTick()
  expect(store.stackBrowse).toBeNull()

  await wrapper.get('.chip--stack').trigger('click')
  await flushPromises()
  document.body.querySelector('[aria-label="Abrir Anime de la lista"]').click()
  await flushPromises()
  expect(store.previewAnime).toMatchObject({ al_id: 640, title: 'Anime de la lista' })
  expect(store.stackBrowse).toBeNull()

  store.previewAnime = null
  store.detailId = entry.id
  await nextTick()
  await clickButton(wrapper, 'Relacionados')
  await wrapper.get('.recgrid--suggestions [aria-label="Abrir Recomendación"]').trigger('click')
  await flushPromises()
  expect(store.previewAnime).toMatchObject({ al_id: 641, title: 'Recomendación' })

  const noRelated = anime({ id: 'own-64-empty', al_id: 6400, title: 'Sin relaciones' })
  store.library.push(noRelated)
  store.franchise[6400] = [{ al_id: 6400, title: noRelated.title, is_current: true }]
  store.stacks[6400] = []
  store.recs[6400] = []
  store.previewAnime = null
  store.detailId = noRelated.id
  await nextTick()
  await clickButton(wrapper, 'Relacionados')
  expect(wrapper.find('.dinfo__none').text()).toBe('Sin relacionados todavía.')
})

function localSeries(extra = {}) {
  return anime({ episodes: [{ num: 1, in_local: true, local_path: '/demo.mkv', ...extra }] })
}

it('fila 53: búsqueda, progreso, cancelación, reinyección y reintento de ES', async () => {
  const a = localSeries()
  openLibrary(a)
  const key = store.subKey(a, a.episodes[0])
  store.subFetching = key
  const cancel = vi.spyOn(store, 'cancelTranslate').mockResolvedValue()
  const translate = vi.spyOn(store, 'translateSubs').mockResolvedValue()
  const wrapper = render()
  expect(wrapper.get('.ep__subtag').text()).toContain('Buscando')
  store.subFetching = null
  store.subTasks[key] = { status: 'translating', progress: 67 }
  await nextTick()
  expect(wrapper.get('.ep__subtag').text()).toContain('67%')
  await clickMenuItem(await openCardMenu(wrapper, 1), 'Traduciendo… 67%')
  expect(cancel).toHaveBeenCalledOnce()
  for (const [status, label] of [['done', 'Cambiar / re-inyectar ES'], ['error', 'Subtítulos en español']]) {
    store.subTasks[key] = { status }
    await clickMenuItem(await openCardMenu(wrapper, 1), label)
  }
  expect(translate).toHaveBeenCalledTimes(2)
})

it('fila 54: disponibilidad sin archivos y lote con fuentes locales y torrent', async () => {
  openLibrary(anime({ episodes: [{ num: 1 }] }))
  const open = vi.spyOn(useSubBatchStore(), 'openFor').mockImplementation(() => {})
  const wrapper = render()
  const manage = () => wrapper.getComponent({ name: 'SubtitleManagerButton' }).vm.$emit('open')
  const availability = { name: 'SubtitleAvailability' }
  manage()
  await nextTick()
  wrapper.getComponent(availability).vm.$emit('close')
  await nextTick()
  expect(wrapper.findComponent(availability).exists()).toBe(false)
  expect(open).not.toHaveBeenCalled()
  store.library[0].episodes = [...localSeries().episodes, { num: 2, info_hash: 'abc', ep_type: 'special' }]
  await nextTick()
  manage()
  expect(open.mock.calls[0][0].items).toEqual(expect.arrayContaining([
    expect.objectContaining({ episode: 1, local_path: '/demo.mkv', episode_key: expect.anything() }),
    expect.objectContaining({ episode: 2, info_hash: 'abc', ep_type: 'special', episode_key: expect.anything() }),
  ]))
  wrapper.getComponent({ name: 'SubtitleManagerButton' }).vm.$emit('availability')
  await nextTick()
  wrapper.getComponent(availability).vm.$emit('manage')
  await nextTick()
  expect(open).toHaveBeenCalledTimes(2)
  expect(wrapper.findComponent(availability).exists()).toBe(false)
})

it('fila 55: calidad, cancelación y retorno al original desde la tarjeta', async () => {
  const a4k = mocks.upscale
  const previous = { ...a4k }
  try {
    Object.assign(a4k, { disponible: true, calidades: [{ id: 'h', etiqueta: 'Alta' }],
      minutos: () => 4, hornear: vi.fn(), descartar: vi.fn() })
    for (const [job, ep, label] of [
      [null, {}, 'Escalar · Alta (~4 min)'],
      [{ estado: 'cola', id: 'queued' }, {}, 'En cola para escalar'],
      [{ estado: 'horneando', porcentaje: 60, id: 'active' }, {}, 'Escalando… 60%'],
      [null, { a4k: true, original_path: '/original.mkv' }, 'Volver al original (borra el escalado)'],
    ]) {
      a4k.trabajoDe = () => job
      openLibrary(localSeries(ep))
      const wrapper = render()
      await clickMenuItem(await openCardMenu(wrapper, 1), label)
      discard(wrapper)
    }
    expect(a4k.hornear).toHaveBeenCalledWith('/demo.mkv', 'h')
    expect(a4k.cancelar.mock.calls).toEqual([['queued'], ['active']])
    expect(a4k.descartar).toHaveBeenCalledWith('/original.mkv')
  } finally { Object.assign(a4k, previous) }
})

it('fila 65: respeta movimiento reducido, reproductor y resultados tardíos o fallidos', async () => {
  vi.useFakeTimers()
  let reduced = true
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  openLibrary(localSeries())
  const wrapper = render()
  const tick = () => vi.advanceTimersByTimeAsync(2600)
  await tick()
  const preview = '/api/anime/preview'
  expect(mocks.api.post.mock.calls.some(([path]) => path === preview)).toBe(false)
  reduced = false
  let resolve
  mocks.api.post.mockImplementation(path => path === preview ? new Promise(done => { resolve = done }) : {})
  store.nativePlayer = {}
  store.library.push({ ...localSeries(), id: 'next' })
  store.detailId = 'next'
  await tick()
  expect(resolve).toBeUndefined()
  store.nativePlayer = null
  await tick()
  expect(resolve).toBeTypeOf('function')
  store.detailId = 'own-13'
  await nextTick()
  resolve({ url: '/wrong.mp4' })
  mocks.api.post.mockRejectedValue(new Error('offline'))
  await tick()
  expect(wrapper.find('.dhero__video').exists()).toBe(false)
  expect(wrapper.get('.dhero').exists()).toBe(true)
})
