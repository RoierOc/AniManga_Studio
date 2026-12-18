// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { seasonQueries, inspectTorrentContent } from './animeTorrentContent'

it('busca variantes de la misma temporada sin depender de batch o multi', () => {
  expect(seasonQueries(['Hibike! Euphonium 2', 'Sound! Euphonium 2'])).toEqual([
    'Hibike! Euphonium S2', 'Hibike! Euphonium S02', 'Sound! Euphonium S2', 'Sound! Euphonium S02',
  ])
  expect(seasonQueries(['Serie 3rd Season'])).toContain('Serie S3')
  expect(seasonQueries(['Serie S02'])).toContain('Serie 2')
  expect(seasonQueries(['86', 'Serie 2024', 'Serie Part 2'])).toEqual([])
})

function row(id, episode = -1) {
  return { info_hash: String(id).padStart(40, 'a'), torrent_url: `https://nyaa.si/download/${id}.torrent`, episode, seeders: 5 }
}

it('reclasifica por contenido sin modificar idioma ni peso ni solicitar episodios conocidos', async () => {
  const rows = [row(1), row(2), row(3, 4)]
  const update = vi.fn()
  const get = vi.fn(async path => path.includes('/1?')
    ? { kind: 'batch', episode_count: 13, video_count: 13 }
    : { kind: 'episode', episode: 2, video_count: 1 })
  await inspectTorrentContent(rows, { get, update })
  expect(get).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenCalledWith(rows[0], expect.objectContaining({ episode: 0, content_kind: 'batch', content_status: 'verified' }))
  expect(update).toHaveBeenCalledWith(rows[1], expect.objectContaining({ episode: 2, content_kind: 'episode' }))
  expect(rows[0].episode).toBe(-1)
})

it('mantiene paquetes ambiguos seleccionables y errores sin clasificar', async () => {
  const rows = [row(1), row(2)]
  const patches = []
  await inspectTorrentContent(rows, {
    get: async path => { if (path.includes('/2?')) throw new Error('offline'); return { kind: 'package', video_count: 3 } },
    update: (row, patch) => patches.push(patch),
  })
  expect(patches).toContainEqual(expect.objectContaining({ episode: 0, content_kind: 'package' }))
  expect(patches).toContainEqual({ content_status: 'unavailable' })
})

it('limita la concurrencia y no aplica respuestas al cancelar', async () => {
  const controller = new AbortController()
  const resolvers = []
  const get = vi.fn(() => new Promise(resolve => resolvers.push(resolve)))
  const update = vi.fn()
  const pending = inspectTorrentContent([row(1), row(2), row(3)], { get, update, signal: controller.signal })
  expect(get).toHaveBeenCalledTimes(2)
  controller.abort()
  resolvers.forEach(resolve => resolve({ kind: 'batch' }))
  await pending
  expect(get).toHaveBeenCalledTimes(2)
  expect(update).not.toHaveBeenCalled()
})

it('no consulta URLs externas ni hashes inválidos', async () => {
  const get = vi.fn()
  await inspectTorrentContent([{ ...row(1), torrent_url: 'https://example.com/download/1.torrent' },
    { ...row(2), info_hash: 'invalid' }], { get, update: vi.fn() })
  expect(get).not.toHaveBeenCalled()
})

it('informa avance real incluyendo fallos y excluyendo resultados ya verificados', async () => {
  const reports = []
  const resolvers = []
  const pending = inspectTorrentContent([row(1), row(2), { ...row(3), content_status: 'verified' }], {
    get: () => new Promise((resolve, reject) => resolvers.push({ resolve, reject })),
    update: vi.fn(), progress: state => reports.push(state),
  })
  expect(reports).toEqual([{ done: 0, total: 2, failed: 0 }])
  resolvers[1].reject(new Error('sin conexión'))
  await vi.waitFor(() => expect(reports.at(-1)).toEqual({ done: 1, total: 2, failed: 1 }))
  resolvers[0].resolve({ kind: 'batch', episode_count: 13 })
  await pending
  expect(reports.at(-1)).toEqual({ done: 2, total: 2, failed: 1 })
})

it('no publica progreso de una comprobación cancelada', async () => {
  const controller = new AbortController()
  const progress = vi.fn()
  let resolve
  const pending = inspectTorrentContent([row(1)], {
    get: () => new Promise(done => { resolve = done }), update: vi.fn(), progress, signal: controller.signal,
  })
  controller.abort()
  resolve({ kind: 'batch' })
  await pending
  expect(progress.mock.calls.map(([state]) => state)).toEqual([{ done: 0, total: 1, failed: 0 }])
})
