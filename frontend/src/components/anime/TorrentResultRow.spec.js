// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Row from './TorrentResultRow.vue'
const torrent = { title: '[Group] Series Name - 03 [1080p][HEVC][Multi-Sub]', group: 'Group', quality: '1080p', size: '1.4 GiB', seeders: 0, leechers: 3, episode: 3, isSpanish: true, view_url: 'https://nyaa.si/view/123' }
it('separa los datos de comparación y conserva el nombre técnico íntegro', () => {
  const w = mount(Row, { props: { torrent } })
  expect(w.get('h3').text()).toBe('Series Name')
  expect(w.findAll('dt').map(x => x.text())).toEqual(['Resolución', 'Idioma', 'Tamaño', 'Semillas'])
  expect(w.findAll('dd').map(x => x.text())).toEqual(['1080p', 'ES / Multi', '1.4 GiB', '0'])
  expect(w.get('.torrent-result__group').text()).toContain('HEVC')
  expect(w.get('details').text()).toContain(torrent.title)
  expect(w.get('a').attributes('href')).toBe(torrent.view_url)
  expect(w.emitted('add')).toBeUndefined()
  w.unmount()
})
it('mantiene la selección de archivos de batch bajo una acción explícita', async () => {
  const batch = { ...torrent, episode: 0, content_kind: 'batch', episode_count: 12 }
  const w = mount(Row, { props: { torrent: batch } })
  expect(w.text()).toContain('12 episodios detectados')
  const action = w.get('button')
  expect(action.text()).toContain('Elegir archivos')
  await action.trigger('click'); expect(w.emitted('add')[0]).toEqual([batch])
  await w.setProps({ added: true })
  expect(w.get('button').attributes('disabled')).toBeDefined()
  expect(w.get('button').text()).toContain('Añadido')
  w.unmount()
})
it('no inventa datos ausentes y conserva los avisos de contenido sin comprobar', () => {
  const w = mount(Row, { props: { torrent: { title: 'Una versión', episode: -1, content_status: 'unavailable' } } })
  expect(w.findAll('dd').map(x => x.text())).toEqual(['—', 'Sin indicar', '—', '—'])
  expect(w.text()).toContain('Contenido sin comprobar')
  w.unmount()
})
