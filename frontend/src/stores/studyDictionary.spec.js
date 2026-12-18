// @vitest-environment happy-dom
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Storage } from 'happy-dom'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn(), get: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(() => () => {}) }))
import { api } from '@/lib/api'
import { useLanguageStudyStore } from './languageStudy'

beforeEach(() => { vi.stubGlobal('localStorage', new Storage()); setActivePinia(createPinia()); vi.clearAllMocks() })
afterEach(() => vi.unstubAllGlobals())
const token = { text: '食べ', lemma: '食べる', normalized: '食べる', reading: 'たべ', dictionary_reading: 'たべる', known: true }

it('no consulta el estado de nuevo por cada frase y permite actualizarlo explícitamente', async () => {
  const { useStudyDictionaryStore } = await import('./studyDictionary')
  const store = useStudyDictionaryStore()
  api.get.mockResolvedValue({ ready: true, version: 'v1' })
  await store.loadStatus(); await store.loadStatus()
  expect(api.get).toHaveBeenCalledTimes(1)
  await store.loadStatus(true)
  expect(api.get).toHaveBeenCalledTimes(2)
})

it('reutiliza análisis y conserva el texto sin aceptar resultados inválidos', async () => {
  const { useStudyDictionaryStore } = await import('./studyDictionary')
  const store = useStudyDictionaryStore(); store.status = { ready: true, version: 'v1' }
  api.post.mockResolvedValue({ version: 'v1', tokens: [token] })
  const [a, b] = await Promise.all([store.analyze('食べ'), store.analyze('食べ')])
  expect(a).toEqual([token]); expect(b).toEqual([token]); expect(api.post).toHaveBeenCalledTimes(1)
  api.post.mockResolvedValue({ tokens: [{ ...token, text: 'wrong' }] })
  expect(await store.analyze('別')).toBeNull()
})

it('descarta respuestas de otra pista y distingue ausencia de fallo', async () => {
  const { useStudyDictionaryStore } = await import('./studyDictionary')
  const study = useLanguageStudyStore(); study.active = true; study.language = 'ja'; study.primaryId = 'ja'
  const store = useStudyDictionaryStore(); store.status = { ready: true, version: 'v1' }
  let resolve; api.post.mockReturnValue(new Promise(r => { resolve = r }))
  const loading = store.inspect('食べ', 0, token, 'line')
  study.primaryId = 'new'; resolve({ token, entries: [] }); await loading
  expect(store.selected).toBeNull(); expect(store.entries).toEqual([])
  api.post.mockResolvedValue({ token, entries: [] }); await store.inspect('食べ', 0, token, 'line')
  expect(store.error).toBe(''); expect(store.entries).toEqual([])
  api.post.mockRejectedValue(new Error('Servidor caído')); await store.inspect('食べ', 0, token, 'another')
  expect(store.error).toBe('Servidor caído')
})

it('evita preparar dos veces y reintenta la preparación que falló', async () => {
  const { useStudyDictionaryStore } = await import('./studyDictionary')
  const store = useStudyDictionaryStore()
  api.post.mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValue({})
  api.get.mockResolvedValue({ ready: true, version: 'v2' })
  await Promise.all([store.prepare(), store.prepare()])
  expect(api.post).toHaveBeenCalledTimes(1)
  expect(store.setupError).toBe('Sin conexión')
  await store.retrySetup()
  expect(api.post).toHaveBeenCalledTimes(2)
  expect(store.status.ready).toBe(true)
})

it('consultar una palabra no descarta el análisis de la siguiente frase', async () => {
  const { useStudyDictionaryStore } = await import('./studyDictionary')
  const store = useStudyDictionaryStore()
  store.status = { ready: true, version: 'v1' }
  api.post.mockResolvedValueOnce({ tokens: [token] })
  const pending = store.analyze(token.text)
  store.dismiss()
  expect(await pending).toEqual([token])
  expect(store.tokens[token.text]).toEqual([token])
})
