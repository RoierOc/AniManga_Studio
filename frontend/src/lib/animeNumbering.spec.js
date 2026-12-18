import { expect, it } from 'vitest'
import { numberingOffset } from './animeMatchReview'

it('aplica el desfase al rango seleccionado sin tocar especiales ni otros episodios', () => {
  const files = [{ id: 'a', episode: 25, season: null, ep_type: 'episode' }, { id: 'b', episode: 26, season: null, ep_type: 'episode' },
    { id: 'c', episode: 25, season: null, ep_type: 'special' }]
  expect(numberingOffset(files, ['a', 'b', 'c'], {}, 25, 26, 1)).toEqual({
    a: { episode: 1, season: null, ep_type: 'episode' }, b: { episode: 2, season: null, ep_type: 'episode' },
  })
  expect(files[0].episode).toBe(25)
  expect(() => numberingOffset(files, ['a'], {}, 25, 26, 0)).toThrow()
})
