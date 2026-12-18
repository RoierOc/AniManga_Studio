import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn().mockResolvedValue({}), del: vi.fn() },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))

if (typeof globalThis.localStorage === 'undefined') {
  const m = new Map()
  globalThis.localStorage = {
    getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k), clear: () => m.clear(),
  }
}

import { useAnimeStore } from './anime'

let store

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
  vi.clearAllMocks()
  api.get.mockResolvedValue([])
  store = useAnimeStore()
})

afterEach(() => {
  store.stopQbtPolling()
  vi.useRealTimers()
})

describe('sondeo compartido de qBittorrent', () => {
  it('mantiene un solo ciclo para Descargas y lo detiene al salir', async () => {
    await store.startQbtPolling()
    await store.startQbtPolling()
    expect(api.get).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5000)
    expect(api.get).toHaveBeenCalledTimes(2)

    store.stopQbtPolling()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('actualiza por índice sin recargar toda la biblioteca', async () => {
    store.library = [{ id: 'anime', episodes: [
      { num: 1, in_qbt: true, progress: 20, info_hash: 'batch', file_index: 4 },
      { num: 2, in_qbt: true, progress: 10, info_hash: 'batch', file_index: 5 },
    ] }]
    api.get.mockResolvedValueOnce([{ hash: 'batch', progress: 85, file_progress: { 4: 25 } }])

    await store._applyQbtProgress(await store.loadQbt())

    expect(api.get.mock.calls).toEqual([['/api/anime/qbt/list?files=batch']])
    expect(store.library[0].episodes.map(ep => ep.progress)).toEqual([25, 10])
  })

  it('al completar un archivo solo hidrata la serie afectada', async () => {
    const other = { id: 'other', episodes: [] }
    store.library = [{ id: 'anime', episodes: [{
      num: 1, in_qbt: true, progress: 90, info_hash: 'batch', file_index: 4,
    }] }, other]
    api.get.mockResolvedValueOnce([{ id: 'anime', episodes: [{
      num: 1, in_local: true, progress: 100, local_path: '/anime/ep01.mkv',
    }] }])

    await store._applyQbtProgress([{ hash: 'batch', progress: 70, file_progress: { 4: 100 } }])

    expect(api.get.mock.calls).toEqual([['/api/anime/library?id=anime']])
    expect(store.library[0].episodes[0].local_path).toBe('/anime/ep01.mkv')
    expect(store.library[1]).toEqual(other)
  })

  it('no duplica una petición de lista que todavía está en vuelo', async () => {
    let finish
    api.get.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const first = store.loadQbt()
    const second = store.loadQbt()

    expect(api.get).toHaveBeenCalledTimes(1)
    finish([{ hash: 'one' }])
    await Promise.all([first, second])
    expect(store.qbtTorrents).toEqual([{ hash: 'one' }])
  })
})

it('una respuesta de lista inválida no se interpreta como una cola vacía', async () => {
  api.get.mockResolvedValueOnce({ error: 'Sin respuesta' })
  expect(await store.loadQbt()).toBeNull()
  expect(store.qbtError).toBeTruthy()
  api.get.mockResolvedValueOnce([])
  expect(await store.loadQbt()).toEqual([])
  expect(store.qbtError).toBe('')
})

it('actualiza la ficha abierta y deja de sondear tras recibir el archivo local', async () => {
  store.detailId = 'serie'
  store.library = [{ id: 'serie', episodes: [{ num: 2, in_qbt: true, info_hash: 'uno', progress: 0 }] }]
  api.get.mockResolvedValueOnce([{ hash: 'uno', progress: 47 }])
    .mockResolvedValueOnce([{ hash: 'uno', progress: 100 }])
    .mockResolvedValueOnce([{ id: 'serie', episodes: [{ num: 2, progress: 100, in_local: true, local_path: '02.mkv' }] }])
  store._ensureDlPolling()
  await vi.advanceTimersByTimeAsync(1500)
  expect(store.detail.episodes[0].progress).toBe(47)
  await vi.advanceTimersByTimeAsync(1500)
  expect(store.detail.episodes[0].local_path).toBe('02.mkv')
  expect(api.get).toHaveBeenLastCalledWith('/api/anime/library?id=serie')
  expect(vi.getTimerCount()).toBe(0)
})

it('publica la caché de inicio antes de terminar la verificación de episodios', async () => {
  const pending = Promise.withResolvers()
  const anime = { id: '1', episodes: [] }
  api.get.mockImplementation(async path => {
    if (path.endsWith('?startup=1')) return { cached: [anime] }
    if (path.endsWith('?startup=refresh')) return pending.promise
    return []
  })
  await store.loadLibrary()
  expect(store.loading).toBe(false)
  expect(store.library).toEqual([anime])
  expect(api.get).toHaveBeenCalledWith('/api/anime/library?startup=refresh')
  pending.resolve([{ ...anime, episodes: [{ num: 1, in_local: true }] }])
  await vi.advanceTimersByTimeAsync(0)
  expect(store.library[0].episodes).toHaveLength(1)
})

it('una verificación anterior no pisa un episodio recién descargado', async () => {
  const pending = Promise.withResolvers()
  const anime = { id: '1', episodes: [] }
  api.get.mockImplementation(async path => {
    if (path.endsWith('?startup=1')) return { cached: [anime] }
    if (path.endsWith('?startup=refresh')) return pending.promise
    if (path === '/api/anime/library') return [{ ...anime, episodes: [{ num: 2, in_local: true }] }]
    return []
  })
  await store.loadLibrary()
  await store.loadLibrary(true)
  pending.resolve([anime])
  await vi.advanceTimersByTimeAsync(0)
  expect(store.library[0].episodes[0].num).toBe(2)
})
