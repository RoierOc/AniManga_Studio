import { expect, it } from 'vitest'
import { batchMatches, batchFolders } from './animeBatchSelection'

it('agrupa por carpeta y numera dentro de la temporada seleccionada', () => {
  const files = [
    { id: 0, name: 'Batch/Season 1/S01E01.mkv', season: 1, episode: 1, is_video: true },
    { id: 1, name: 'Batch/Season 2/S02E01.mkv', season: 2, episode: 1, is_video: true },
    { id: 2, name: 'Batch/Season 2/S02E02.mkv', season: 2, episode: 2, is_video: true },
  ]
  expect(batchFolders(files).map(group => group.name)).toEqual(['Batch/Season 1', 'Batch/Season 2'])
  expect(batchMatches(files, [1, 2], 2)).toEqual({
    1: { season: null, episode: 1, ep_type: 'episode' },
    2: { season: null, episode: 2, ep_type: 'episode' },
  })
  expect(() => batchMatches(files, [0, 1], 2)).toThrow(/temporada/)
})

it('normaliza la numeración absoluta de una temporada completa, incluso al elegir sólo un capítulo', () => {
  const files = [76, 77, 78].map((episode, id) => ({
    id, name: `Season 4/${episode}.mkv`, season: 4, episode, is_video: true,
  }))
  expect(batchMatches(files, [1], 3)[1].episode).toBe(2)
  expect(() => batchMatches([{ ...files[0], episode: null }], [0], 3)).toThrow(/número/)
})

it('mantiene 25 episodios y tres extras separados al seleccionar toda una temporada', () => {
  const files = Array.from({ length: 25 }, (_, id) => ({ id, name: `Season 02/Show Season 02 - ${id + 1} (${id + 26}).mkv`,
    season: 2, episode: id + 1, is_video: true, ep_type: 'episode' }))
  files.push(...['16.5 (41.5)', 'NCED EP 18', 'NCED EP 25'].map((name, i) => ({
    id: 25 + i, name: `Season 02/${name}.mkv`, season: 2, episode: i + 1,
    source_ep_type: 'special', ep_type: 'episode', is_video: true,
  })))
  const matches = batchMatches(files, files.map(f => f.id), 25)
  expect(Object.values(matches).filter(m => m.ep_type === 'episode').map(m => m.episode)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
  expect(Object.values(matches).filter(m => m.ep_type === 'special').map(m => m.episode)).toEqual([1, 2, 3])
})

it('sigue rechazando dos versiones reales del mismo episodio', () => {
  expect(() => batchMatches([
    { id: 0, is_video: true, season: 1, episode: 24, name: '24 (English).mkv' },
    { id: 1, is_video: true, season: 1, episode: 24, name: '24 (Japanese).mkv' },
  ], [0, 1], 25)).toThrow(/repetidos/)
})

it('identifica por archivo los conflictos para que no queden ocultos en el selector', () => {
  try {
    batchMatches([
      { id: 1, name: 'Show - 11.mkv', season: 1, episode: 11, is_video: true },
      { id: 2, name: 'Show - 11v2.mkv', season: 1, episode: 11, is_video: true },
    ], [1, 2], 12)
    throw new Error('Debía detectar el duplicado')
  } catch (error) {
    expect(error.issues).toEqual({ 1: 'Asociación duplicada', 2: 'Asociación duplicada' })
  }
})

it('conserva las asociaciones confirmadas de la ficha sin mezclar temporadas por sus alias', () => {
  const files = [76, 77, 78].map((episode, id) => ({
    id, name: `Season 4/Show - ${episode}.mkv`, source_season: 4, source_episode: episode,
    season: null, episode: id + 1, ep_type: 'episode', assigned: true, is_video: true,
  }))
  expect(batchMatches(files, [1], 12)[1]).toEqual({ season: null, episode: 2, ep_type: 'episode' })
})
