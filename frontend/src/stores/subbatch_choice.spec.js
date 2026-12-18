/* Elegir la fuente episodio a episodio en el lote de subtítulos.
 *
 * El lote decidía solo (premade→IA) y no había forma de decirle "de este episodio quiero ESTA
 * fuente". Ahora se reutiliza el mismo selector del clic derecho → Traducir en modo `onPick`.
 * Lo que se fija aquí es la costura: que la elección viaje al backend PEGADA a su episodio y no a
 * otro, y que reinyectar mande `force`. Un cruce ahí traduciría la pista de otro capítulo, y el
 * fallo sería mudo (sale un subtítulo, pero el que no es).
 */
import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.fn().mockResolvedValue({ batch_id: 'b1' })
vi.mock('@/lib/api', () => ({
  api: { get: vi.fn().mockResolvedValue({}), post: (...a) => post(...a), del: vi.fn() },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn(), onStatus: vi.fn() }))

if (typeof globalThis.localStorage === 'undefined') {
  const m = new Map()
  globalThis.localStorage = {
    getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k), clear: () => m.clear(),
  }
}

import { useSubBatchStore } from './subbatch'
import { useAnimeStore } from './anime'

const ITEMS = [
  { episode: 1, season: 1, path: '/v/ep1.mkv', titles: ['Show'] },
  { episode: 2, season: 1, path: '/v/ep2.mkv', titles: ['Show'] },
]

function seed() {
  const s = useSubBatchStore()
  s.items = ITEMS
  s.episodes = ITEMS.map(i => ({ ...i, file_present: true, es_status: 'sidecar', has_es: true, source_langs: ['eng'] }))
  s.selected = new Set()
  return s
}

describe('lote de subtítulos: fuente elegida a mano', () => {
  beforeEach(() => { setActivePinia(createPinia()); post.mockClear().mockResolvedValue({ batch_id: 'b1' }) })

  it('la elección viaja PEGADA a su episodio, no a los demás', async () => {
    const s = seed()
    s.choices = { 2: { kind: 'track', sub_index: 3 } }
    s.selected = new Set([1, 2])

    await s.start()
    const enviados = post.mock.calls[0][1].items
    expect(enviados.find(i => i.episode === 1).choice).toBeUndefined()
    expect(enviados.find(i => i.episode === 2).choice).toEqual({ kind: 'track', sub_index: 3 })
  })

  it('reinyectar manda force (sin él el worker los saltaría por "ya tiene español")', async () => {
    const s = seed()
    s.selectRedo()
    expect(s.force).toBe(true)
    expect([...s.selected]).toEqual([1, 2])
    await s.start()
    expect(post.mock.calls[0][1].force).toBe(true)
  })

  it('elegir fuente selecciona ese episodio y sólo ese', async () => {
    const s = seed()
    const anime = useAnimeStore()
    // El selector real sale a la red; aquí se simula que el usuario pulsa una fuente.
    anime.translateSubs = vi.fn(async (a, ep, opts) => opts.onPick({ kind: 'premade', info: { source: 'subdivx' } }))

    await s.pickSource(2)
    expect(s.choices[2]).toEqual({ kind: 'premade', info: { source: 'subdivx' } })
    expect([...s.selected]).toEqual([2])
    // y se le pasa el episodio correcto al selector
    expect(anime.translateSubs.mock.calls[0][1]).toMatchObject({ num: 2, local_path: '/v/ep2.mkv' })
  })

  it('quitar la elección devuelve el episodio a la política del lote', () => {
    const s = seed()
    s.choices = { 1: { kind: 'premade' }, 2: { kind: 'track', sub_index: 0 } }
    s.clearChoice(1)
    expect(s.choices).toEqual({ 2: { kind: 'track', sub_index: 0 } })
  })
})

it('Solo IA abre las pistas locales sin buscar en la web y descarta fuentes externas previas', async () => {
  setActivePinia(createPinia())
  const s = seed(), anime = useAnimeStore()
  s.policy = 'solo_ia'
  s.choices = { 1: { kind: 'premade', info: { source: 'subdivx' } } }
  s.selected = new Set([1])
  anime.translateSubs = vi.fn()
  await s.pickSource(1)
  expect(anime.translateSubs.mock.calls[0][2].policy).toBe('solo_ia')
  post.mockClear()
  await s.start()
  expect(post.mock.calls[0][1].items[0].choice).toBeUndefined()
})

it('translateSubs Solo IA pide solo pistas incrustadas y conserva el selector manual', async () => {
  setActivePinia(createPinia())
  const { api } = await import('@/lib/api')
  api.get.mockResolvedValue({ tracks: [{ sub_index: 3, language: 'eng' }], translation: { label: 'IA' } })
  const anime = useAnimeStore(), onPick = vi.fn()
  await anime.translateSubs({ id: '11771', title: 'Kuroko' }, { num: 1 }, { policy: 'solo_ia', onPick })
  expect(new URL(api.get.mock.calls.at(-1)[0], 'http://local').searchParams.get('policy')).toBe('solo_ia')
  expect(anime.subTrackModal).toMatchObject({ policy: 'solo_ia', tracks: [{ sub_index: 3 }], onPick })
})

it('el escaneo sustituye los items obsoletos por la selección autoritativa del backend', async () => {
  setActivePinia(createPinia())
  const s = seed()
  post.mockResolvedValueOnce({ items: [ITEMS[0]], episodes: [{ ...ITEMS[0], file_present: true, recommended: 'process' }] })
  await s.runScan()
  expect(s.items).toEqual([ITEMS[0]])
  post.mockClear()
  await s.start()
  expect(post.mock.calls[0][1].items).toEqual([ITEMS[0]])
})

it('Solo IA permite abrir el selector sin pistas y comunica ese estado sin búsquedas alternativas', async () => {
  setActivePinia(createPinia())
  const { api } = await import('@/lib/api')
  api.get.mockResolvedValueOnce({ tracks: [], external_tracks: [], spanish_tracks: [] })
  const anime = useAnimeStore()
  await anime.translateSubs({ id: '11771' }, { num: 1 }, { policy: 'solo_ia', onPick: vi.fn() })
  expect(anime.subTrackModal).toMatchObject({ policy: 'solo_ia', tracks: [] })
})
