// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import EpisodeMatchTable from './EpisodeMatchTable.vue'
import { matchIssues } from '@/lib/animeMatchReview'

it('muestra el duplicado y permite corregir el episodio sin cambiar el archivo', async () => {
  const files = [1, 2].map(id => ({ id, name: `${id}.mkv`, is_video: true, size: 10, episode: 1, season: null, ep_type: 'episode' }))
  const wrapper = mount(EpisodeMatchTable, { props: { files, selected: [1, 2], edits: {} }, global: { stubs: { Icon: true } } })
  expect(wrapper.findAll('.matches__issue')).toHaveLength(2)
  await wrapper.get('[aria-label="Episodio de 2.mkv"]').setValue('2')
  const edits = wrapper.emitted('update:edits')[0][0]
  await wrapper.setProps({ edits })
  expect(wrapper.findAll('.matches__issue')).toHaveLength(0)
  expect(files[1].name).toBe('2.mkv')
  expect(edits['2'].episode).toBe(2)
  wrapper.unmount()
})

it('distingue temporadas y especiales y rechaza un vídeo sin identificar', () => {
  const files = [{ id: 1, is_video: true, episode: 1, season: 1, ep_type: 'episode' },
    { id: 2, is_video: true, episode: 1, season: 2, ep_type: 'episode' },
    { id: 3, is_video: true, episode: 1, season: 1, ep_type: 'special' },
    { id: 4, is_video: true, episode: null, season: null, ep_type: 'episode' }]
  expect(matchIssues(files, [1, 2, 3], {})).toEqual({})
  expect(matchIssues(files, [4], {})).toEqual({ 4: 'Indica el episodio' })
})
