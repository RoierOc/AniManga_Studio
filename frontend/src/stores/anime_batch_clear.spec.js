import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useUiStore } from './ui'
import { useAnimeStore } from './anime'
import { confirmDownloadSpace } from '@/lib/animeDownloadSpace'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({}), del: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
vi.mock('@/lib/animeDownloadSpace', () => ({ confirmDownloadSpace: vi.fn().mockResolvedValue(true) }))

if (typeof globalThis.localStorage === 'undefined') {
  const values = new Map()
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  }
}

describe('liberación por lote de Mi Anime', () => {
  it('cancelar mientras se identifica la ficha no prepara ni descarga el batch', async () => {
    const store = useAnimeStore()
    store.qbt.connected = true
    store.torrentAnime = { title: 'Serie' }
    let finish
    store._ensureAnimeLibrary = () => new Promise(resolve => { finish = resolve })
    const pending = store.openBatchSelector({ info_hash: 'a'.repeat(40) })
    store.closeBatchSelector()
    finish({ id: '42' })
    await pending
    expect(api.post).not.toHaveBeenCalled()
    expect(store.batchSelector).toBeNull()
  })
  it('cancelar el aviso no añade el torrent ni aplica una selección de lote', async () => {
    const store = useAnimeStore()
    store.qbt.connected = true
    store.torrentAnime = { title: 'Serie' }
    confirmDownloadSpace.mockResolvedValueOnce(false)
    await store.addToQbt({ episode: 1, info_hash: 'cancelled', size_bytes: 200 })
    expect(api.post).not.toHaveBeenCalled()
    expect(store.addingHashes).toEqual([])
    store.batchSelector = { hash: 'a'.repeat(40), animeId: '1', status: 'ready', torrent: {}, files: [] }
    confirmDownloadSpace.mockResolvedValueOnce(false)
    await store.applyBatchSelection([1])
    expect(api.post).not.toHaveBeenCalled()
    expect(store.batchSelector.status).toBe('ready')
  })
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('explica por qué se bloqueó la limpieza sin anunciar éxito', async () => {
    const store = useAnimeStore()
    const ui = useUiStore()
    ui.confirm = vi.fn(async () => true)
    ui.toast = vi.fn()
    store.loadLibrary = vi.fn()
    api.post.mockRejectedValueOnce(new Error('La carpeta está compartida con otra ficha'))
    await store.clearEpisodes({ id: '42', title: 'Serie' })
    expect(ui.toast).toHaveBeenCalledWith('La carpeta está compartida con otra ficha', 'error', 8000)
    expect(store.loadLibrary).not.toHaveBeenCalled()
  })

  it('confirma una vez, libera cada serie y recarga una sola vez', async () => {
    vi.useFakeTimers()
    try {
      const store = useAnimeStore()
      const ui = useUiStore()
      store.loadLibrary = vi.fn().mockResolvedValue(undefined)
      const pending = store.clearEpisodesBatch([
        { id: 'a/1', title: 'Serie A' },
        { id: 'b', title: 'Serie B' },
        { id: 'novel', title: 'Duplicada' },
        { id: 'a/1', title: 'Duplicada' },
      ])

      expect(ui.confirmDlg.title).toBe('¿Liberar 3 series?')
      ui.resolveConfirm(true)
      expect(await pending).toBe(true)
      expect(api.post).toHaveBeenCalledTimes(3)
      expect(api.post).toHaveBeenNthCalledWith(1, '/api/anime/library/a%2F1/clear_episodes', {
        remove_from_qbt: true, delete_files: true,
      })
      expect(store.loadLibrary).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('pausa una selección de torrents y refresca sólo al final', async () => {
    const store = useAnimeStore()
    store.loadQbt = vi.fn().mockResolvedValue(undefined)
    store.loadLibrary = vi.fn().mockResolvedValue(undefined)

    const result = await store.qbtActionBatch('pause', ['h1', 'h1', 'h2'])

    expect(result).toEqual({ total: 2, successful: 2, failed: 0 })
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post).toHaveBeenNthCalledWith(1, '/api/anime/qbt/action', {
      action: 'pause', hash: 'h1|h2', delete_files: false,
    })
    expect(store.loadQbt).toHaveBeenCalledOnce()
    expect(store.loadLibrary).toHaveBeenCalledOnce()
  })

  it('mantiene marcado el torrent agregado tras el refresco tardío de biblioteca', async () => {
    vi.useFakeTimers()
    try {
      const store = useAnimeStore()
      store.qbt.connected = true
      store.torrentAnime = { al_id: 42, title: 'Serie de prueba' }
      store.loadLibrary = vi.fn().mockResolvedValue(undefined)
      api.post.mockResolvedValueOnce({ ok: true }).mockResolvedValue({})

      await store.addToQbt({ episode: 3, info_hash: 'abc123', title: 'Serie de prueba 03' })
      expect(store.isAdded('abc123')).toBe(true)

      await vi.advanceTimersByTimeAsync(3000)

      expect(store.isAdded('abc123')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('restablece y recarga las imágenes de la ficha seleccionada', async () => {
    const store = useAnimeStore()
    const anime = { id: '42', title: 'Serie A' }
    store.library = [anime]
    store.epMeta['42'] = { 1: { still: 'old-still' } }
    store.loadLibrary = vi.fn().mockResolvedValue(undefined)
    store.loadEpMeta = vi.fn().mockResolvedValue(undefined)
    api.post.mockResolvedValue({ ok: true })

    await store.resetAnimeCovers(anime)

    expect(api.post).toHaveBeenCalledWith('/api/anime/library/42/reset_cover', {})
    expect(store.loadLibrary).toHaveBeenCalledOnce()
    expect(store.loadLibrary).toHaveBeenCalledWith(true)
    expect(store.epMeta['42']).toBeUndefined()
    expect(store.loadEpMeta).toHaveBeenCalledWith(anime)
  })

  it('quita el marcador optimista cuando se elimina ese torrent desde la app', async () => {
    const store = useAnimeStore()
    store.addedHashes = ['abc123', 'otro']
    store.loadQbt = vi.fn().mockResolvedValue(undefined)
    store.loadLibrary = vi.fn().mockResolvedValue(undefined)

    await store.qbtAction('delete', 'ABC123')

    expect(store.addedHashes).toEqual(['otro'])
  })
})

describe('selecciones sucesivas del mismo torrent', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('descarta metadatos de una temporada cerrada aunque el hash coincida', async () => {
    const store = useAnimeStore()
    store.qbt.connected = true
    store._ensureAnimeLibrary = async anime => anime
    const torrent = { info_hash: 'a'.repeat(40) }
    const response = Promise.withResolvers()
    const started = Promise.withResolvers()
    api.get.mockImplementationOnce(() => { started.resolve(); return response.promise })
    store.torrentAnime = { id: '1' }
    const first = store.openBatchSelector(torrent)
    await started.promise
    store.closeBatchSelector()
    store.torrentAnime = { id: '2' }
    api.get.mockResolvedValueOnce({ files: [{ id: 2 }] })
    await store.openBatchSelector(torrent)
    response.resolve({ files: [{ id: 1 }] })
    await first
    expect(store.batchSelector).toMatchObject({ animeId: '2', files: [{ id: 2 }] })
  })

  it('una confirmación tardía no envía los archivos de la selección anterior', async () => {
    const store = useAnimeStore()
    const confirm = Promise.withResolvers()
    confirmDownloadSpace.mockReturnValueOnce(confirm.promise)
    const batch = { hash: 'same', status: 'ready', torrent: {} }
    store.batchSelector = { ...batch, animeId: '1' }
    const old = store.applyBatchSelection([0])
    store.closeBatchSelector()
    store.batchSelector = { ...batch, animeId: '2' }
    confirm.resolve(true)
    await old
    expect(api.post).not.toHaveBeenCalled()
    expect(store.batchSelector.animeId).toBe('2')
  })
})

it('aísla consultas de enlaces y exploración de carpetas al salir', async () => {
  setActivePinia(createPinia())
  const store = useAnimeStore()
  let finish
  api.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const old = store.openLinkTorrent()
  api.get.mockRejectedValueOnce(new Error('Sin conexión'))
  await store.openLinkTorrent()
  finish([{ hash: 'old' }]); await old
  expect(store.linkTorrent.error).toBe('Sin conexión')
  expect(store.linkTorrent.list).toEqual([])
  api.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const browse = store.browse('/a')
  store.closeBrowser()
  finish({ path: '/a' }); await browse
  expect(store.scan.browseOpen).toBe(false)
})
