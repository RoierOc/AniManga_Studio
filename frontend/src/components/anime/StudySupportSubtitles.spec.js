// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { Storage } from 'happy-dom'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import StudySupportSubtitles from './StudySupportSubtitles.vue'
beforeEach(() => vi.stubGlobal('localStorage', new Storage()))
afterEach(() => vi.unstubAllGlobals())

describe('ayuda española sobre vídeo nativo', () => {
  it('no deja cajas vacías y muestra simultáneos como texto seguro multilínea', async () => {
    const wrapper = mount(StudySupportSubtitles, { props: { segments: [] }, global: { plugins: [createPinia()] } })
    expect(wrapper.find('[lang="es"]').exists()).toBe(false)
    await wrapper.setProps({ segments: [
      { id: 'a', text: 'Dos\nlíneas' }, { id: 'b', text: '<img src=x onerror=alert(1)>' },
    ] })
    expect(wrapper.get('[lang="es"]').text()).toContain('Dos\nlíneas')
    expect(wrapper.get('[lang="es"]').text()).toContain('<img src=x onerror=alert(1)>')
    expect(wrapper.find('img').exists()).toBe(false)
    await wrapper.setProps({ segments: [] })
    expect(wrapper.find('[lang="es"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
