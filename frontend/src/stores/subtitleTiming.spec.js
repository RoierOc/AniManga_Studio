// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSubtitleTimingStore } from './subtitleTiming'
import { useAnimeStore } from './anime'
import { api } from '@/lib/api'
import { send } from '@/lib/nativeBridge'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(), isNative: () => true }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))
const storage = new Map()
vi.stubGlobal('localStorage', { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) })
const prepared = { key: 'key', anchors: [], timing: { speed: 1, delay: 0 }, segments: [{ id: 'a', start: 10, end: 12, text: 'Hola' }, { id: 'b', start: 110, end: 112, text: 'Adiós' }] }
beforeEach(() => {
  setActivePinia(createPinia()); vi.clearAllMocks()
  useAnimeStore().nativePlayer = { anime: { id: 'test' }, ep: { num: 1 }, subTracks: [{ index: 0, external: false }], sid: 1, subSync: .5, subSpeed: 1, pos: 12, paused: true }
  api.post.mockResolvedValue(prepared)
})
it('previsualiza y cancela restaurando el ajuste de entrada, sin guardar', async () => {
  const store = useSubtitleTimingStore(), anime = useAnimeStore()
  await store.open(); store.mark(); store.preview()
  expect(anime.nativePlayer.subSync).toBe(2)
  store.cancel()
  expect(anime.nativePlayer.subSync).toBe(.5)
  expect(api.post).toHaveBeenCalledTimes(1)
})
it('guarda solo tras confirmación y conserva la identidad de la pista', async () => {
  const store = useSubtitleTimingStore(), anime = useAnimeStore()
  await store.open(); store.mark()
  api.post.mockResolvedValue({ key: 'key', timing: { speed: 1, delay: 2 }, anchors: store.anchors })
  await store.save()
  expect(api.post.mock.lastCall[0]).toBe('/api/subtitle/timing/save')
  expect(anime.nativePlayer.subTracks[0].timing).toEqual({ speed: 1, delay: 2 })
  expect(store.visible).toBe(false)
})
it('ignora respuestas tardías y no restaura ajustes sobre otro episodio', async () => {
  let resolve
  api.post.mockImplementation(() => new Promise(r => { resolve = r }))
  const store = useSubtitleTimingStore(), anime = useAnimeStore()
  const opening = store.open()
  anime.nativePlayer = { sid: 1, subSync: 7 }
  store.cancel(); resolve(prepared); await opening
  expect(store.segments).toEqual([])
  expect(anime.nativePlayer.subSync).toBe(7)
  expect(send).not.toHaveBeenCalled()
})
it('rechaza el guardado si la extracción falló y mantiene el error visible', async () => {
  api.post.mockRejectedValue(new Error('No se pudo extraer'))
  const store = useSubtitleTimingStore()
  await store.open(); await store.save()
  expect(store.error).toBe('No se pudo extraer')
  expect(api.post).toHaveBeenCalledTimes(1)
})
it('no permite guardar una segunda referencia incompleta y admite reintentar un fallo de guardado', async () => {
  const store = useSubtitleTimingStore()
  await store.open(); store.mark(); store.addSecond()
  expect(store.canSave).toBe(false)
  store.removeSecond()
  api.post.mockRejectedValueOnce(new Error('Disco no disponible'))
  await store.save()
  expect(store.error).toBe('Disco no disponible')
  expect(store.canSave).toBe(true)
  api.post.mockResolvedValueOnce({ key: 'key', timing: { speed: 1, delay: 2 }, anchors: store.anchors })
  await store.save(); expect(store.visible).toBe(false)
})
it('el borrado del ajuste es explícito y se previsualiza sin modificar la pista', async () => {
  const store = useSubtitleTimingStore()
  await store.open()
  expect(store.canSave).toBe(false)
  store.reset(); expect(store.canSave).toBe(true)
})
it('marca con el tiempo confirmado por el motor al pausar, no con el último contador', async () => {
  const { onMessage } = await import('@/lib/nativeBridge')
  let receive
  onMessage.mockImplementation(fn => { receive = fn; return () => {} })
  const store = useSubtitleTimingStore(), anime = useAnimeStore()
  await store.open(); anime.nativePlayer.paused = false
  const marking = store.mark()
  expect(store.anchors).toHaveLength(0)
  receive({ event: 'time', paused: true, pos: 12.432 })
  await marking
  expect(store.anchors[0].video_time).toBe(12.432)
  expect(store.marking).toBe(false)
})
it('descarta la pausa tardía si se quitó el ajuste antes de confirmarla', async () => {
  const { onMessage } = await import('@/lib/nativeBridge')
  let receive
  onMessage.mockImplementation(fn => { receive = fn; return () => {} })
  const store = useSubtitleTimingStore()
  await store.open()
  useAnimeStore().nativePlayer.paused = false
  const pending = store.mark()
  store.reset()
  receive({ event: 'time', paused: true, pos: 12 })
  await pending
  expect(store.anchors).toEqual([])
  expect(store.resetting).toBe(true)
  expect(store.canSave).toBe(true)
})
