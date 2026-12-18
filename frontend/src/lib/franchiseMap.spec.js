import { expect, it } from 'vitest'
import { franchiseLane, franchiseConnections } from './franchiseMap'

it('separa formatos y derivados usando relaciones reales, sin inventar orden recomendado', () => {
  const links = [{ from: 1, to: 2, type: 'SEQUEL' }, { from: 1, to: 3, type: 'SIDE_STORY' }]
  expect(franchiseLane({ al_id: 2, format: 'TV' }, links)).toBe('series')
  expect(franchiseLane({ al_id: 3, format: 'TV' }, links)).toBe('extras')
  expect(franchiseLane({ al_id: 4, format: 'MOVIE' }, links)).toBe('films')
  expect(franchiseConnections(1, links, [{ al_id: 2, title: 'Segunda' }, { al_id: 3, title: 'Extra' }]))
    .toEqual([{ id: 2, title: 'Segunda', label: 'Secuela' }, { id: 3, title: 'Extra', label: 'Historia paralela' }])
})
