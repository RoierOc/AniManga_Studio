// Auto-organización de tomos (MangaDex volumes → CBZ por tomo).
//
// La parte frágil es el MAPEO volumen→capítulos locales y el LOTE:
//   - un tomo con rango debe seleccionar solo los caps locales dentro del rango;
//   - volumePlan() no debe repetir un capítulo en dos tomos (dedup);
//   - exportAllVolumes() debe encolar UNA exportación por tomo con caps y saltar los vacíos.
// Todo aislado: api mockeada, sin red.
import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useMangaStore } from './manga'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn(), del: vi.fn().mockResolvedValue({}) },
}))
vi.mock('@/lib/sse', () => ({ onSSE: vi.fn() }))

if (typeof globalThis.localStorage === 'undefined') {
  const m = new Map()
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() }
}

function withChapters(nums) {
  const s = useMangaStore()
  s.current = { id: 'T', name: 'T' }
  s.chapters = nums.map(n => ({ chapter: String(n) }))
  return s
}

beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })

describe('mapeo de tomo → capítulos locales', () => {
  it('el tomo parcial solo selecciona capítulos asociados, no inventa los intermedios', () => {
    const s = withChapters([73, 73.5, 74])
    expect(s._mapVolumeToLocal({ volume: '9', chapters: ['73', '74'], coveragePartial: true }).selected).toEqual(['73', '74'])
  })
  it('selecciona solo los caps locales dentro del rango del tomo', () => {
    const s = withChapters([1, 2, 3, 4, 5])
    s.mdex.volumes = [{ volume: '1', label: 'Tomo 1', chapters: ['1', '2', '3'] }]
    const { selected } = s._mapVolumeToLocal(s.mdex.volumes[0])
    expect(selected.sort()).toEqual(['1', '2', '3'])
  })
})

describe('volumePlan()', () => {
  it('reparte caps entre tomos sin repetir ninguno (dedup)', () => {
    const s = withChapters([1, 2, 3, 4])
    s.mdex.volumes = [
      { volume: '1', label: 'Tomo 1', chapters: ['1', '2'] },
      { volume: '2', label: 'Tomo 2', chapters: ['3', '4'] },
    ]
    const plan = s.volumePlan()
    expect(plan.map(t => t.label)).toEqual(['Tomo 1', 'Tomo 2'])
    const all = plan.flatMap(t => t.chapters)
    expect(new Set(all).size).toBe(all.length)      // sin duplicados
    expect(all.sort()).toEqual(['1', '2', '3', '4'])
  })

  it('omite tomos sin capítulos descargados', () => {
    const s = withChapters([1, 2])
    s.mdex.volumes = [
      { volume: '1', label: 'Tomo 1', chapters: ['1', '2'] },
      { volume: '2', label: 'Tomo 2', chapters: ['9', '10'] },   // ninguno local
    ]
    const plan = s.volumePlan()
    expect(plan.map(t => t.label)).toEqual(['Tomo 1'])
  })
})

describe('exportAllVolumes()', () => {
  it('una selección vacía no equivale a exportar todos', async () => {
    const s = withChapters([1])
    s.mdex.volumes = [{ volume: '1', chapters: ['1'] }]
    expect((await s.exportAllVolumes({ volumes: [] })).queued).toBe(0)
    expect(api.post).not.toHaveBeenCalled()
  })

  it('no encola el manga equivocado si cambia la ficha mientras se obtiene la portada', async () => {
    const s = withChapters([1])
    s.mdex.volumes = [{ volume: '1', chapters: ['1'] }]
    s.mdex.covers = [{ volume: '1', url: 'portada' }]
    api.post.mockImplementation(async url => {
      if (url === '/api/mangadex/cover_b64') { s.current = { id: 'otra', name: 'Otra' }; return { b64: 'datos' } }
      return { task_id: 'x' }
    })
    expect((await s.exportAllVolumes({ volumes: ['1'] })).queued).toBe(0)
    expect(api.post.mock.calls.filter(c => c[0] === '/api/export/start')).toHaveLength(0)
  })

  it('solo exporta los tomos elegidos y conserva las exclusiones explícitas durante el lote', async () => {
    api.post.mockResolvedValue({ task_id: 'x' })
    const s = withChapters([1, 2, 3, 4])
    s.mdex.volumes = [
      { volume: '1', chapters: ['1', '2'] },
      { volume: '2', chapters: ['3', '4'] },
    ]
    s.excludedPages = ['otra.jpg']
    const result = await s.exportAllVolumes({ volumes: ['2'], excludePages: ['color.jpg'], coverPerVolume: false, codec: 'webp', quality: 100 })
    expect(result).toEqual({ queued: 1, planned: 1 })
    const calls = api.post.mock.calls.filter(c => c[0] === '/api/export/start')
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toMatchObject({ chapters: ['3', '4'], exclude_pages: ['color.jpg'], codec: 'webp', quality: 100 })
  })

  it('encola una exportación por tomo con sus capítulos', async () => {
    api.post.mockResolvedValue({ task_id: 'x' })
    const s = withChapters([1, 2, 3, 4])
    s.mdex.volumes = [
      { volume: '1', label: 'Tomo 1', chapters: ['1', '2'] },
      { volume: '2', label: 'Tomo 2', chapters: ['3', '4'] },
    ]
    const r = await s.exportAllVolumes({ coverPerVolume: false })
    expect(r).toEqual({ queued: 2, planned: 2 })
    const exportCalls = api.post.mock.calls.filter(c => c[0] === '/api/export/start')
    expect(exportCalls.length).toBe(2)
    expect(exportCalls[0][1].chapters).toEqual(['1', '2'])
    expect(exportCalls[0][1].volume_name).toBe('Tomo 1')
  })

  it('no encola nada si ningún tomo tiene caps locales', async () => {
    api.post.mockResolvedValue({ task_id: 'x' })
    const s = withChapters([1])
    s.mdex.volumes = [{ volume: '5', label: 'Tomo 5', chapters: ['50'] }]
    const r = await s.exportAllVolumes({ coverPerVolume: false })
    expect(r.queued).toBe(0)
    expect(api.post).not.toHaveBeenCalledWith('/api/export/start', expect.anything())
  })
})

// El nombre del tomo ES el nombre del fichero exportado: "Tomo 1.cbz" suelto no dice de qué obra
// es, y dos series distintas se pisan el nombre en la carpeta de destino.
describe('_tomoName: el CBZ lleva el nombre de la obra', () => {
  it('antepone la obra al tomo', () => {
    const s = withChapters([1])
    s.current = { id: 'Witch Hat Atelier', name: 'Witch Hat Atelier' }
    expect(s._tomoName({ volume: '1' })).toBe('Witch Hat Atelier - Tomo 1')
  })

  it('no la repite si la etiqueta de MangaDex ya la trae', () => {
    const s = withChapters([1])
    s.current = { id: 'Witch Hat Atelier', name: 'Witch Hat Atelier' }
    expect(s._tomoName({ volume: '1', label: 'Witch Hat Atelier Vol. 1' })).toBe('Witch Hat Atelier Vol. 1')
  })

  it('sin obra conocida, deja el tomo tal cual', () => {
    const s = withChapters([1])
    s.current = {}
    expect(s._tomoName({ volume: '3' })).toBe('Tomo 3')
  })

  it('el lote automático exporta con el nombre completo', () => {
    const s = withChapters([1, 2])
    s.current = { id: 'Witch Hat Atelier', name: 'Witch Hat Atelier' }
    s.mdex.volumes = [{ volume: '1', chapters: ['1', '2'] }]
    expect(s.volumePlan()[0].label).toBe('Witch Hat Atelier - Tomo 1')
  })
})

/* Las portadas de MangaDex inventan tomos: `loadMdexVolumes` añade un chip por cada portada cuyo
 * volumen no esté en el mapa. Las ediciones francesas y alemanas se numeran «1.1», «3.1», «12.1»
 * → chips de tomo que no casan con ningún capítulo. */
describe('portadas en otros idiomas no inventan tomos', () => {
  it('complementa con MangaUpdates cuando MangaDex no tiene capítulos y conserva cobertura parcial', async () => {
    const s = withChapters([1, 2])
    s.resolveMdexId = async () => null
    api.get.mockResolvedValue({ volumes: [{ volume: '1', chapters: ['1', '2'], source: 'mangaupdates', coveragePartial: true }], source: { status: 'ok' } })
    await s.loadMdexVolumes()
    expect(s.mdex.evidenceStatus).toBe('ok')
    expect(s.volumePlan()[0]).toMatchObject({ chapters: ['1', '2'], coveragePartial: true, complete: false })
  })

  it('un fallo de MangaUpdates conserva los rangos de MangaDex y muestra el error', async () => {
    const s = withChapters([1])
    s.resolveMdexId = async () => 'X'
    api.get.mockImplementation(async url => {
      if (url.includes('/volume_metadata?')) throw new Error('sin red')
      if (url.includes('/volumes/')) return [{ volume: '1', chapters: ['1'] }]
      return []
    })
    await s.loadMdexVolumes()
    expect(s.mdex.evidenceStatus).toBe('error')
    expect(s.mdex.evidenceError).toContain('conservan')
    expect(s.volumePlan()[0].complete).toBe(true)
  })

  it('descarta las portadas fr/de antes de derivar tomos', async () => {
    const s = withChapters([1, 2])
    s.mdex.id = 'X'
    s.resolveMdexId = async () => 'X'
    api.get.mockImplementation((url) => {
      if (url.includes('/volumes/')) return Promise.resolve([{ volume: '1', label: 'Tomo 1', chapters: ['1', '2'], count: 2 }])
      if (url.includes('/covers/')) return Promise.resolve([
        { id: 'a', volume: '1', locale: 'es', url: 'u1' },
        { id: 'b', volume: '1.1', locale: 'fr', url: 'u2' },
        { id: 'c', volume: '3.1', locale: 'de', url: 'u3' },
      ])
      return Promise.resolve([])
    })
    await s.loadMdexVolumes()
    expect(s.mdex.volumes.map(v => v.volume)).toEqual(['1'])
  })

  it('pide el mapa de tomos filtrado por idioma', async () => {
    const s = withChapters([1])
    s.resolveMdexId = async () => 'X'
    api.get.mockResolvedValue([])
    await s.loadMdexVolumes()
    const pedido = api.get.mock.calls.map(c => c[0]).find(u => u.includes('/volumes/'))
    // Sin `lang`, `aggregate` declara capítulos de CUALQUIER idioma y el tomo sale «5/6».
    expect(pedido).toContain('lang=')
  })
})
