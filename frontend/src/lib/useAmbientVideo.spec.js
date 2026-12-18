// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { useAmbientVideo } from './useAmbientVideo'
import { modalDepth, useModal } from './useModal'
it('pausa por diálogo, fuera de vista y cierre sin perder el instante ni dejar observadores', async () => {
  let callback
  let hidden = false
  const visibility = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class { constructor(fn) { callback = fn } observe() {} disconnect = disconnect })
  const element = { pause: vi.fn(), play: vi.fn().mockResolvedValue(), currentTime: 14 }
  const video = ref(element), viewport = ref(document.createElement('div')), enabled = ref(true), dialog = ref(false)
  const component = defineComponent({ setup() { useModal(dialog, () => { dialog.value = false }); useAmbientVideo(video, viewport, () => enabled.value && !modalDepth.value); return () => h('div') } })
  const wrapper = mount(component)
  await nextTick()
  expect(element.play).toHaveBeenCalled()
  dialog.value = true; await nextTick()
  expect(modalDepth.value).toBe(1)
  expect(element.pause).toHaveBeenCalled()
  element.play.mockClear()
  dialog.value = false; await nextTick()
  expect(element.play).toHaveBeenCalled()
  callback([{ target: viewport.value, isIntersecting: false }]); await nextTick()
  element.play.mockClear()
  enabled.value = false; await nextTick()
  callback([{ target: viewport.value, isIntersecting: true }]); await nextTick()
  expect(element.play).not.toHaveBeenCalled()
  enabled.value = true; await nextTick()
  expect(element.play).toHaveBeenCalled()
  hidden = true; document.dispatchEvent(new Event('visibilitychange')); await nextTick()
  element.play.mockClear()
  expect(element.pause).toHaveBeenCalled()
  hidden = false; document.dispatchEvent(new Event('visibilitychange')); await nextTick()
  expect(element.play).toHaveBeenCalled()
  expect(element.currentTime).toBe(14)
  wrapper.unmount()
  expect(disconnect).toHaveBeenCalled()
  expect(modalDepth.value).toBe(0)
  visibility.mockRestore()
  vi.unstubAllGlobals()
})
