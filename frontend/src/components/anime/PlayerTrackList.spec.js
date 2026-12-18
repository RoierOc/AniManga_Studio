// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import Tracks from './PlayerTrackList.vue'
it('identifica audio por idioma y datos reales y conserva selección por índice', async () => {
  const w = mount(Tracks, { props: { kind: 'audio', compact: true, selected: 1, tracks: [
    { lang: 'jpn', title: 'Japanese original', codec: 'flac' }, { lang: 'spa', title: 'Doblaje español', codec: 'aac', channels: 2 },
  ] } })
  const buttons = w.findAll('button')
  expect(buttons).toHaveLength(2)
  expect(buttons[0].text()).toContain('Japonés')
  expect(buttons[1].text()).toContain('AAC')
  expect(buttons[1].attributes('aria-pressed')).toBe('true')
  expect(buttons[1].attributes('aria-label')).toContain('2 canales')
  await buttons[0].trigger('click')
  expect(w.emitted('select')[0]).toEqual([0])
  expect(w.text()).not.toContain('Sin subtítulos')
  w.unmount()
})
it('mantiene los metadatos completos de subtítulos sin ensanchar una fila compacta', () => {
  const w = mount(Tracks, { props: { compact: true, tracks: [{ lang: 'eng', title: 'Un nombre de archivo muy largo.ass', codec: 'ass', external: true }] } })
  expect(w.classes()).toContain('player-tracks--compact')
  const row = w.findAll('button')[1]
  expect(row.attributes('data-tip')).toContain('Archivo externo')
  expect(row.attributes('data-tip')).toContain('Un nombre de archivo muy largo.ass')
  w.unmount()
})
it('no inventa canales ni procedencia cuando faltan metadatos', () => {
  const w = mount(Tracks, { props: { kind: 'audio', compact: true, tracks: [{}] } })
  expect(w.text()).toContain('Idioma no indicado')
  expect(w.text()).not.toContain('canales')
  expect(w.text()).not.toContain('Incrustado')
  w.unmount()
})
