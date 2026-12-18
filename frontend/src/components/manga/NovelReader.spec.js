// @vitest-environment happy-dom
import { it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { useNovelsStore } from '@/stores/novels'
import NovelReader from './NovelReader.vue'

it('deja Espacio disponible para activar los botones del lector', () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const pinia = createPinia()
  const novels = useNovelsStore(pinia)
  novels.reader = { title: 'Novela', chapterName: 'Uno', chapterIndex: 0 }
  novels.novel = { chapters: [{ name: 'Uno' }] }
  const wrapper = mount(NovelReader, { attachTo: document.body, global: { plugins: [pinia] } })
  const button = document.querySelector('.nr__end-cta')
  const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
  button.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  wrapper.unmount()
  vi.unstubAllGlobals()
})
