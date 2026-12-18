// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'
import { api } from '@/lib/api'
import Select from '@/components/ui/Select.vue'
import SourceComparison from './SourceComparison.vue'
vi.mock('@/lib/api', () => ({ api: { post: vi.fn() } }))
const sources = [{ sourceId: 'a', mangaId: '1', sourceName: 'A' }, { sourceId: 'b', mangaId: '2', sourceName: 'B' }]
describe('source comparison', () => {
  it('loads only on demand and permits independent page selection with shared zoom', async () => {
    api.post.mockReset().mockResolvedValueOnce({ urls: ['/a1','/a2'] }).mockResolvedValueOnce({ urls: ['/b1'] })
    const w = mount(SourceComparison, { props: { title: 'manga', sources } })
    expect(api.post).not.toHaveBeenCalled()
    await w.find('form').trigger('submit'); await flushPromises()
    expect(api.post.mock.calls[0][1]).toMatchObject({ chapter: '1', source: { mangaId: '1' } })
    await w.find('input[type="range"]').setValue('2')
    expect(w.findAll('img').every(img => img.attributes('style').includes('200%'))).toBe(true)
    w.findAllComponents(Select)[0].vm.$emit('update:modelValue', 1)
    await w.vm.$nextTick()
    expect(w.findAll('img').map(img => img.attributes('src'))).toEqual(['/a2', '/b1'])
    expect(w.text()).toContain('no confirma')
    await w.setProps({ title: 'otro' })
    expect(w.findAll('img')).toHaveLength(0)
    w.unmount()
  })
  it('reports a failure separately from missing pages', async () => {
    api.post.mockReset().mockRejectedValue(new Error('offline'))
    const w = mount(SourceComparison, { props: { title: 'manga', sources } })
    await w.find('form').trigger('submit'); await flushPromises()
    expect(w.text()).toContain('No se pudo preparar')
    expect(w.text()).not.toContain('no tiene ese capítulo')
    w.unmount()
  })
})

it('mantiene las páginas visibles mientras carga otro capítulo y permite desvincular el desplazamiento', async () => {
  api.post.mockReset().mockResolvedValue({ urls: ['/page'], number: '1' })
  const w = mount(SourceComparison, { props: { title: 'manga', sources } })
  await w.find('form').trigger('submit'); await flushPromises()
  const panes = w.findAll('.source-comparison__viewport')
  for (const [i, pane] of panes.entries()) {
    Object.defineProperties(pane.element, { scrollHeight: { value: i ? 2200 : 1000 }, clientHeight: { value: 200 }, scrollWidth: { value: 200 }, clientWidth: { value: 200 } })
  }
  panes[0].element.scrollTop = 200; await panes[0].trigger('scroll')
  expect(panes[1].element.scrollTop).toBe(500)
  await w.get('input[type="checkbox"]').setValue(false)
  panes[0].element.scrollTop = 400; await panes[0].trigger('scroll')
  expect(panes[1].element.scrollTop).toBe(500)
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  api.post.mockReturnValue(pending)
  await w.find('form').trigger('submit')
  expect(w.findAll('.source-comparison__viewport img')).toHaveLength(2)
  finish({ urls: ['/new'], number: '2' }); await flushPromises()
  expect(w.findAll('.source-comparison__viewport img')[0].attributes('src')).toBe('/new')
  w.unmount()
})

it('cancela las dos solicitudes de páginas cuando se cierra la comparación', async () => {
  const pending = []
  api.post.mockReset().mockImplementation((path, body, options) => new Promise((resolve, reject) => {
    pending.push({ signal: options?.signal, resolve })
    options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  }))
  const wrapper = mount(SourceComparison, { props: { title: 'manga', sources } })
  await wrapper.get('form').trigger('submit')
  expect(pending).toHaveLength(2)
  wrapper.unmount()
  const cancelled = pending.every(request => request.signal?.aborted)
  pending.forEach(request => request.resolve({ urls: [] }))
  await flushPromises()
  expect(cancelled).toBe(true)
})
