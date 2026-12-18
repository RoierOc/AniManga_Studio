import { expect, it } from 'vitest'
import { buildSimilarityReference, similarityReasons } from './animeSimilarity'

it('conserva rasgos reales y explica coincidencias sin inventar porcentajes', () => {
  const reference = buildSimilarityReference({ al_id: 1, title: 'Referencia', genres: ['Drama'], total_episodes: 24 },
    [{ name: 'Mystery', rank: 90 }, { name: 'School', rank: 20 }])
  expect(reference.tags).toEqual([{ name: 'Mystery', rank: 90 }])
  expect(reference.episodes).toBe(24)
  expect(similarityReasons(reference, { genres: ['Drama'], tags: [{ name: 'Mystery', rank: 80 }], episodes: 12 }, 60))
    .toEqual({ genres: ['Drama'], tags: ['Mystery'], shorter: true })
  expect(similarityReasons(reference, { genres: ['Comedy'], tags: [{ name: 'Mystery', rank: 10 }] }, 60))
    .toEqual({ genres: [], tags: [], shorter: false })
})
