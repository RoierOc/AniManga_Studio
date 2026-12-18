// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import VolumeResultPreview from './VolumeResultPreview.vue'
describe('volume result preview', () => {
  it('shows the sanitized archive name and actual selection', () => {
    const w = mount(VolumeResultPreview, { props: { name: 'Obra: Tomo 2!', chapters: ['4','5'], format: 'cbr', codec: 'webp', quality: 95, excluded: 2 } })
    expect(w.find('h4').text()).toBe('Obra Tomo 2.cbr')
    expect(w.text()).toContain('2 capítulos')
    expect(w.text()).toContain('2 páginas excluidas')
    expect(w.find('details').text()).toContain('4 · 5')
  })
  it('has an honest empty state and a placeholder without a cover', () => {
    const w = mount(VolumeResultPreview)
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('Selecciona capítulos')
    expect(w.find('details').exists()).toBe(false)
  })
})
