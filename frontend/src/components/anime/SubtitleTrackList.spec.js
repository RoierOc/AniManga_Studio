// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import SubtitleTrackList from './SubtitleTrackList.vue'
describe('subtitle track list', () => {
  it('shows real origin, language and selection without guessing a provider from a filename', async () => {
    const w = mount(SubtitleTrackList, { props: { selected: 1, tracks: [{ lang: 'eng', external: false }, { lang: 'spa', external: true, title: 'Luna-Max.ass', codec: 'ass' }] } })
    const buttons = w.findAll('button')
    expect(buttons[1].text()).toContain('Inglés')
    expect(buttons[1].text()).toContain('Incrustado')
    expect(buttons[2].text()).toContain('Archivo externo')
    expect(buttons[2].attributes('aria-pressed')).toBe('true')
    await buttons[0].trigger('click')
    expect(w.emitted('select')[0]).toEqual([-1])
  })
  it('does not label unknown origins as embedded', () => {
    const w = mount(SubtitleTrackList, { props: { tracks: [{ title: 'Sin metadatos' }] } })
    expect(w.text()).toContain('Origen no indicado')
    expect(w.text()).toContain('Idioma no indicado')
  })
})
