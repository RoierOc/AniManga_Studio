import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSubBatchStore } from './subbatch'
import { useMangaStore } from './manga'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({}) } }))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))
const running = { batch_id: 'b', title: 'Show', status: 'running', total: 3, done: 1, current_progress: 50, items: [{ episode: 1, status: 'done' }] }
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  setActivePinia(createPinia()); vi.clearAllMocks()
})
describe('subtítulos · ciclo de vida global', () => {
  it('sigue el avance estando cerrado y vuelve al trabajo sin escanear', () => {
    const s = useSubBatchStore(); const m = useMangaStore()
    s.batchId = 'b'; s.batch = running; s.running = true; s.close()
    m.subtitleBatches = { b: { ...running, done: 2 } }; s.syncBatches(m.subtitleBatches)
    expect(s.open).toBe(false); expect(s.batch.done).toBe(2)
    s.openFor({ title: 'Show', items: [{ episode: 1 }] })
    expect(s.batchId).toBe('b'); expect(s.open).toBe(true)
    expect(api.post).not.toHaveBeenCalled()
  })
  it('un error de seguimiento no declara detenida una traducción real', async () => {
    const s = useSubBatchStore(); s.batchId = 'b'; s.batch = running; s.running = true
    api.get.mockRejectedValueOnce(new Error('sin conexión'))
    await s.refreshBatch()
    expect(s.running).toBe(true); expect(s.followError).toBeTruthy()
  })
  it('un escaneo antiguo no reemplaza la selección de otra serie', async () => {
    const s = useSubBatchStore(); let resolve
    api.post.mockImplementationOnce(() => new Promise(r => { resolve = r }))
    s.openFor({ title: 'Old', items: [{ episode: 1 }] })
    api.post.mockResolvedValueOnce({ episodes: [{ episode: 2, file_present: true, recommended: 'process' }] })
    s.openFor({ title: 'New', items: [{ episode: 2 }] })
    await Promise.resolve(); resolve({ episodes: [{ episode: 1 }] }); await Promise.resolve()
    expect(s.episodes[0].episode).toBe(2)
  })
})
it('una respuesta de inicio tardía no cambia el panel de otra serie', async () => {
  const s = useSubBatchStore(); let resolve
  s.title = 'Old'; s.items = [{ episode: 1 }]; s.selected = new Set([1])
  api.post.mockImplementationOnce(() => new Promise(r => { resolve = r }))
  const start = s.start()
  s.title = 'New'; s.scanSequence++
  resolve({ batch_id: 'late' }); await start
  expect(s.title).toBe('New'); expect(s.batchId).toBe('')
  expect(useMangaStore().subtitleBatches.late.title).toBe('Old')
})
it('el panel en ejecución solo muestra los episodios incluidos en el trabajo', () => {
  const s = useSubBatchStore(); s.episodes = [{ episode: 1 }, { episode: 2 }]
  s.batchId = 'b'; s.batch = { ...running, items: [{ episode: 2, status: 'processing' }] }
  expect(s.filas.map(e => e.episode)).toEqual([2])
})

it('reintenta el trabajo pendiente sin volver a enviar los episodios completados', async () => {
  const s = useSubBatchStore(); s.title = 'Show'; s.batchId = 'old'
  s.batch = { batch_id: 'old', status: 'done', can_retry: true, items: [{ episode: 2, status: 'done' }, { episode: 4, status: 'error' }] }
  api.post.mockResolvedValueOnce({ batch: { batch_id: 'retry', status: 'running', items: [{ episode: 4, status: 'pending' }] } })
  await s.retryFailed()
  expect(api.post).toHaveBeenCalledWith('/api/subtitle/batch/old/retry', {})
  expect(s.batchId).toBe('retry')
  expect(s.filas.map(i => i.episode)).toEqual([4])
})

it('una consulta antigua no devuelve a ejecución un lote terminado por Actividad', async () => {
  const s = useSubBatchStore(), m = useMangaStore()
  m.subtitleBatches = { b: running }
  s.batchId = 'b'
  api.get.mockResolvedValueOnce(running)
  const pending = s.refreshBatch()
  m.subtitleBatches = { b: { ...running, status: 'done', done: 3 } }
  s.syncBatches(m.subtitleBatches)
  await pending
  expect(s.running).toBe(false)
  expect(m.subtitleBatches.b.status).toBe('done')
})

it('un reintento tardío se sigue en Actividad sin reemplazar otra ficha', async () => {
  const s = useSubBatchStore()
  s.title = 'Show'; s.batchId = 'original'; s.batch = { can_retry: true }
  api.post.mockResolvedValueOnce({ batch: running })
  const pending = s.retryFailed()
  s.openFor({ title: 'Otra serie', items: [{ episode: 4 }] })
  await pending
  expect(s.batchId).toBe('')
  expect(s.title).toBe('Otra serie')
  expect(useMangaStore().subtitleBatches.b.title).toBe('Show')
})

it('reabrir desde Actividad no mezcla archivos ni decisiones de la ficha anterior', () => {
  const s = useSubBatchStore()
  s.items = [{ episode: 1, anime_id: 'otra' }]
  s.choices = { 1: { kind: 'track', sub_index: 2 } }
  s.force = true; s.followError = 'anterior'
  s.reopen('b', 'Show')
  expect(s.items).toEqual([])
  expect(s.choices).toEqual({})
  expect(s.force).toBe(false)
  expect(s.followError).toBe('')
})

it('reintentar en segundo plano conserva el panel cerrado y los archivos correctos', async () => {
  const s = useSubBatchStore()
  s.batchId = 'old'; s.batch = { can_retry: true }; s.title = 'Show'
  s.items = [{ episode: 1, anime_id: 'show' }]
  api.post.mockResolvedValueOnce({ batch: running })
  const pending = s.retryFailed()
  s.close()
  await pending
  expect(s.open).toBe(false)
  expect(s.jobItems.b).toEqual(s.items)
})
