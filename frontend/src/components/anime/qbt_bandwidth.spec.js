// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import QbtBandwidth from './QbtBandwidth.vue'
import { api } from '@/lib/api'

vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/stores/ui', () => ({ useUiStore: () => ({ toast: vi.fn() }) }))

it('convierte MiB/s y permite restaurar el límite original', async () => {
  const original = 4 * 1024 * 1024
  api.get.mockResolvedValue({ limit_bytes: original })
  api.post.mockResolvedValueOnce({ limit_bytes: 1024 * 1024, previous_limit_bytes: original })
    .mockResolvedValueOnce({ limit_bytes: original, previous_limit_bytes: 1024 * 1024 })
  const wrapper = mount(QbtBandwidth, { global: { stubs: { Icon: true, ErrorState: true } } })
  await flushPromises()
  await wrapper.get('input').setValue('1')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/anime/qbt/bandwidth', { limit_bytes: 1024 * 1024 })
  await wrapper.findAll('button').find(button => button.text() === 'Restaurar anterior').trigger('click')
  await flushPromises()
  expect(api.post).toHaveBeenLastCalledWith('/api/anime/qbt/bandwidth', { limit_bytes: original })
  expect(wrapper.get('input').element.value).toBe('4')
  wrapper.unmount()
})
