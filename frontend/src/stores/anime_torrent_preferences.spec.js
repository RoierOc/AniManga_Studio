// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAnimeStore } from './anime'
import { api } from '@/lib/api'
import { readTorrentPrefs, writeTorrentPrefs, TORRENT_PREF_DEFAULTS } from '@/lib/animeTorrentPrefs'

vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ hiddenModeActive: false, pushNav: vi.fn(), toast: vi.fn() }) }))

beforeEach(() => {
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  })
  setActivePinia(createPinia())
})

it('recuerda filtros entre aperturas y no los arrastra a otra serie', async () => {
  const store = useAnimeStore()
  store.hidePreview = vi.fn()
  store._resolveTorrentVariants = vi.fn(async () => ['Serie'])
  store._nyaaMultiFetch = vi.fn(async () => [])
  const a = { al_id: 42, title: 'Serie', total_episodes: 12 }
  await store.openTorrents(a)
  store.setTorrentPreference('lang', 'esp')
  store.setTorrentPreference('quality', '1080p')
  store.setTorrentPreference('group', 'Fansub')
  store.closeTorrents()
  await store.openTorrents({ al_id: 7, title: 'Otra serie' })
  expect(store.flt).toMatchObject(TORRENT_PREF_DEFAULTS)
  await store.openTorrents({ ...a, id: 'library:42' })
  expect(store.flt).toMatchObject({ lang: 'esp', quality: '1080p', group: 'Fansub' })
  store.resetTorrentPreferences()
  await store.openTorrents(a)
  expect(store.flt).toMatchObject(TORRENT_PREF_DEFAULTS)
})

it('separa AniList, MAL y biblioteca oculta', () => {
  writeTorrentPrefs({ al_id: 42 }, { lang: 'esp', group: 'A' })
  writeTorrentPrefs({ mal_id: 42 }, { lang: 'eng', group: 'B' })
  writeTorrentPrefs({ al_id: 42 }, { lang: 'other', group: 'C' }, true)
  expect(readTorrentPrefs({ al_id: 42 }).group).toBe('A')
  expect(readTorrentPrefs({ mal_id: 42 }).group).toBe('B')
  expect(readTorrentPrefs({ al_id: 42 }, true).group).toBe('C')
})

it('un almacenamiento dañado o bloqueado no impide aplicar el filtro', () => {
  const bad = { getItem: () => '{bad', setItem: () => { throw new Error('Bloqueado') } }
  expect(readTorrentPrefs({ al_id: 42 }, false, bad)).toEqual(TORRENT_PREF_DEFAULTS)
  expect(writeTorrentPrefs({ al_id: 42 }, { lang: 'esp' }, false, bad)).toBe(false)
  const store = useAnimeStore()
  store.torrentAnime = { al_id: 42 }
  vi.stubGlobal('localStorage', bad)
  store.setTorrentPreference('quality', '1080p')
  expect(store.flt.quality).toBe('1080p')
})

it('encuentra batches multi mediante el alias de franquicia sin sufijo de temporada', async () => {
  const store = useAnimeStore()
  store.torrentVariants = ['Yahari Ore no Seishun Love Come wa Machigatteiru. Zoku', 'My Teen Romantic Comedy SNAFU TOO!', 'やはり俺の青春ラブコメはまちがっている。続', 'Oregairu Zoku', 'Oregairu 2']
  store.torrentAllVariants = [...store.torrentVariants]
  const batch = { info_hash: 'batch', title: '[Valenciano] Oregairu (S1+S2+S3) [Multi-Sub]', episode: 0, seeders: 24 }
  const get = vi.spyOn(api, 'get').mockImplementation(async path => {
    const params = new URL(path, 'http://localhost').searchParams
    return params.get('q') === 'Oregairu multi' && params.get('category') === '1_0'
      ? [batch, { title: 'Otra temporada - 02 [Multi-Sub]', episode: 2, info_hash: 'other-season' }] : []
  })
  try {
    const torrents = await store._nyaaMultiFetch(store.torrentVariants, store._buildExtraQueries())
    expect(torrents).toContainEqual(batch)
    expect(torrents).toHaveLength(1)
  } finally { get.mockRestore() }
})

it('muestra episodios disponibles aunque el total sea desconocido y el filtro de idioma no encuentre pistas', () => {
  const store = useAnimeStore()
  store.torrentAnime = { total_episodes: 0, episodes: [{ num: 1 }] }
  store.flt.lang = 'esp'
  store.torrents = [{ title: '[SubsPlease] Serie - 02 [English]', episode: 2, seeders: 10 }]
  expect(store.groupedEpisodes.map(g => g.episode)).toEqual([1, 2])
  store.torrentAnime.total_episodes = 1
  expect(store.groupedEpisodes.map(g => g.episode)).toEqual([1])
})

it('un batch sin palabra batch aparece tras verificar el inventario sin añadirlo a qBittorrent', async () => {
  const store = useAnimeStore()
  store.torrentAnime = { al_id: 21460, title: 'Sound! Euphonium 2', total_episodes: 13 }
  store.torrentVariants = ['Hibike! Euphonium 2']
  store.torrentAllVariants = [...store.torrentVariants]
  const hash = 'a'.repeat(40)
  const batch = { info_hash: hash, title: '[MTBB] Sound! Euphonium S2 (BD 1080p)',
    torrent_url: 'https://nyaa.si/download/1694734.torrent', episode: -1, seeders: 86 }
  const get = vi.spyOn(api, 'get').mockImplementation(async path => {
    if (path.includes('/inspect/')) return { kind: 'batch', episode_count: 13, video_count: 13 }
    return new URL(path, 'http://localhost').searchParams.get('q') === 'Hibike! Euphonium S2' ? [batch] : []
  })
  const post = vi.spyOn(api, 'post').mockImplementation(() => { throw new Error('No debe añadir torrents') })
  try {
    store.torrents = await store._nyaaMultiFetch(store.torrentVariants, store._buildExtraQueries())
    store.flt.ep = 'batch'
    expect(store.filteredTorrents).toEqual([])
    await store._inspectTorrentContent()
    expect(store.filteredTorrents).toHaveLength(1)
    expect(store.groupedEpisodes.map(group => group.episode)).toEqual([0])
    expect(store.torrents[0].episode_count).toBe(13)
    expect(store.torrentContentProgress).toEqual({ done: 1, total: 1, failed: 0 })
    expect(post).not.toHaveBeenCalled()
  } finally { get.mockRestore(); post.mockRestore() }
})

it('cerrar el panel descarta una inspección tardía', async () => {
  const store = useAnimeStore()
  store.torrents = [{ title: 'Paquete', info_hash: 'a'.repeat(40), episode: -1,
    torrent_url: 'https://nyaa.si/download/1.torrent', seeders: 1 }]
  let resolve
  const get = vi.spyOn(api, 'get').mockImplementation(() => new Promise(done => { resolve = done }))
  try {
    const pending = store._inspectTorrentContent()
    store.closeTorrents()
    resolve({ kind: 'batch', episode_count: 2 })
    await pending
    expect(store.torrents[0].episode).toBe(-1)
    expect(store.torrentContentLoading).toBe(false)
    expect(store.torrentContentProgress).toBeNull()
  } finally { get.mockRestore() }
})

it('un resultado sin clasificar abre la selección antes de permitir cualquier descarga', async () => {
  const store = useAnimeStore()
  const unknown = { title: 'Paquete sin comprobar', episode: -1 }
  store.openBatchSelector = vi.fn(async () => 'selector')
  expect(await store.addToQbt(unknown)).toBe('selector')
  expect(store.openBatchSelector).toHaveBeenCalledWith(unknown)
})
