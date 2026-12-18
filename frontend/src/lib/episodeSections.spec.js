import { expect, it } from 'vitest'
import { specialEpisodeSections } from './episodeSections'
it('agrupa solo tipos explícitos y conserva identidad, numeración y orden de las entregas', () => {
  const episodes = [{ num: 8, title: 'Bonus OVA 2' }, { num: 2, title: 'Entrevista' }, { num: 4, title: 'Movie - Extra' }, { num: 1, title: 'OAD 1' }]
  const groups = specialEpisodeSections(episodes)
  expect(groups.map(group => group.label)).toEqual(['OVA y OAD', 'Especiales y extras', 'Películas'])
  expect(groups[0].items).toEqual([episodes[0], episodes[3]])
  expect(groups[1].items[0]).toBe(episodes[1])
  expect(specialEpisodeSections([])).toEqual([])
})
