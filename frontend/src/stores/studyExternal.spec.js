// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Storage } from 'happy-dom'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
vi.mock('@/lib/nativeBridge', () => ({ send: vi.fn(() => true), onMessage: vi.fn(() => () => {}) }))
import { api } from '@/lib/api'
import { useLanguageStudyStore } from './languageStudy'
import { useStudyExternalStore } from './studyExternal'
beforeEach(() => { vi.stubGlobal('localStorage', new Storage()); setActivePinia(createPinia()); vi.clearAllMocks() })
afterEach(() => vi.unstubAllGlobals())

describe('búsqueda de pistas de estudio', () => {
  it('envía idioma e identidad y conserva resultados y fallos por proveedor', async () => {
    const study = useLanguageStudyStore(); study.active = true; study.ready = true; study.session = 'one'; study.episode = { anime_id: '7', episode: 1 }; study.language = 'ja'
    const external = useStudyExternalStore()
    api.post.mockResolvedValue({ results: [{ id: 'x', language: 'ja', title: 'Example.ja.srt', source: 'jimaku' }], sources: [{ source: 'opensubtitles', status: 'error' }] })
    await external.search()
    expect(api.post).toHaveBeenCalledWith('/api/language-study/search', { anime_id: '7', episode: 1, language: 'ja', refresh: false }, expect.anything())
    expect(external.results[0].id).toBe('x'); expect(external.sources[0].status).toBe('error')
  })
  it('descarta respuestas de otra sesión y aborta al cerrar', async () => {
    const study = useLanguageStudyStore(); study.active = true; study.ready = true; study.session = 'one'; study.episode = { anime_id: '7', episode: 1 }
    const external = useStudyExternalStore()
    let resolve; api.post.mockReturnValue(new Promise(r => { resolve = r }))
    const searching = external.search(); const signal = api.post.mock.calls[0][2].signal
    study.close(); resolve({ results: [{ id: 'old' }], sources: [] }); await searching
    expect(signal.aborted).toBe(true); expect(external.results).toEqual([])
    expect(external.searching).toBe(false)
  })
})

it('reintenta solo la descarga fallida y olvida el resultado al cambiar de idioma', async () => {
  const study = useLanguageStudyStore()
  study.active = true; study.ready = true; study.language = 'ja'
  const external = useStudyExternalStore()
  external.results = [{ id: 'track' }]
  api.post.mockRejectedValue(new Error('Sin conexión'))
  await external.download('track')
  await external.retry()
  expect(api.post.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('/api/language-study/download'))
  study.language = 'en'
  await external.retry()
  expect(api.post.mock.calls.at(-1)[0]).toBe('/api/language-study/search')
})
