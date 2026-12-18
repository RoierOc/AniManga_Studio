import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useNovelsStore } from './novels'

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
}))
vi.mock('@/stores/ui', () => ({
  useUiStore: () => ({ toast: vi.fn() }),
}))

const values = new Map()
vi.stubGlobal('localStorage', {
  getItem: (key) => values.has(key) ? values.get(key) : null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
})

describe('estados del lector de novelas', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    values.clear()
    api.get.mockReset()
    api.post.mockReset()
  })

  it('solo confirma la lectura cuando se guarda y permite reintentar si falla', async () => {
    const s = useNovelsStore()
    s.novel = { path: '/obra', cover: '/cover' }
    s.reader = { novelId: 'novel:src:/obra', title: 'Obra', pluginId: 'src', chapterIndex: 0, chapterName: 'Uno' }
    api.post.mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce({ success: true })
    await s.markChapterRead()
    expect(s.reader.read).not.toBe(true)
    await s.markChapterRead()
    expect(s.reader.read).toBe(true)
    expect(api.post).toHaveBeenLastCalledWith('/api/history/novel', expect.objectContaining({
      id: 'novel:src:/obra', path: '/obra', chapterIndex: 0,
    }))
  })

  it('conserva la biblioteca anterior y declara el fallo al refrescar', async () => {
    const s = useNovelsStore()
    s.library = [{ id: 'n1', title: 'Novela' }]
    api.get.mockRejectedValue(new Error('sidecar offline'))

    await s.loadLibrary()

    expect(s.library).toEqual([{ id: 'n1', title: 'Novela' }])
    expect(s.libraryError).toBe('sidecar offline')
  })

  it('expone el fallo de la ficha para que la vista pueda reintentar', async () => {
    const s = useNovelsStore()
    api.post.mockRejectedValue(new Error('timeout de fuente'))

    await s.openNovel('skynovels', '/obra', 'Obra')

    expect(s.novel).toBeNull()
    expect(s.novelError).toBe('timeout de fuente')
    expect(s.novelLoading).toBe(false)
  })

  it('recuerda qué capítulo falló y limpia el estado al reintentarlo', async () => {
    const s = useNovelsStore()
    s.novel = { title: 'Obra', pluginId: 'src', path: '/obra', chapters: [{ path: '/cap-1', name: 'Uno' }] }
    s.reader = { novelId: 'n1', title: 'Obra', pluginId: 'src', chapterIndex: -1, chapterName: '' }
    api.post
      .mockRejectedValueOnce(new Error('capítulo temporalmente inaccesible'))
      .mockResolvedValueOnce({ html: '<p>Texto</p>', text: 'Texto', words: 1, minutes: 1 })

    await s.goChapter(0)
    expect(s.chapterError).toBe('capítulo temporalmente inaccesible')
    expect(s.chapterErrorIndex).toBe(0)

    await s.goChapter(0)
    expect(s.chapterError).toBe('')
    expect(s.chapterErrorIndex).toBeNull()
    expect(s.reader.chapterIndex).toBe(0)
  })

  it('hidrata el punto remoto más reciente sin sobrescribirlo con el local viejo', async () => {
    const s = useNovelsStore()
    s.progress = { n1: { title: 'Obra', chapterIndex: 1, at: 100 } }
    api.get.mockResolvedValue({ n1: { title: 'Obra', chapterIndex: 4, at: 400 } })

    await s.hydrateProgress()

    expect(s.progress.n1.chapterIndex).toBe(4)
    expect(api.post).not.toHaveBeenCalled()
  })

  it('sube al servidor el progreso local que todavía no conocía', async () => {
    const s = useNovelsStore()
    s.progress = { n1: { title: 'Obra', chapterIndex: 4, at: 400 } }
    api.get.mockResolvedValue({ n1: { title: 'Obra', chapterIndex: 1, at: 100 } })
    api.post.mockResolvedValue({ n1: { title: 'Obra', chapterIndex: 4, at: 400 } })

    await s.hydrateProgress()

    expect(api.post).toHaveBeenCalledWith('/api/novels/progress', s.progress)
    expect(s.progress.n1.chapterIndex).toBe(4)
  })
})
