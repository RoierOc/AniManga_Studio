// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'
import { api } from '@/lib/api'
import Preview from './TranslationResultPreview.vue'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
describe('translation result preview', () => {
  it('uses real preserved/result pairs and labels the translated image correctly', async () => {
    api.get.mockResolvedValue({ pairs: [{ before: '/original', after: '/translated' }] })
    const w = mount(Preview, { props: { title: 'Manga', chapter: '1' } }); await flushPromises()
    expect(w.get('img[alt="Traducción"]').attributes('src')).toBe('/translated')
    expect(w.get('img[alt="Original"]').attributes('src')).toBe('/original')
    w.unmount()
  })
  it('separates absent originals from server errors', async () => {
    api.get.mockResolvedValue({ pairs: [], reason: 'original_unavailable' })
    const w = mount(Preview, { props: { title: 'Manga', chapter: '1' } }); await flushPromises()
    expect(w.text()).toContain('No hay una copia original')
    api.get.mockRejectedValue(new Error('offline'))
    await w.setProps({ chapter: '2' }); await flushPromises()
    expect(w.text()).toContain('No se pudo cargar')
    expect(w.text()).not.toContain('No hay una copia original')
    w.unmount()
  })
  it('ignores a late result after changing chapter', async () => {
    let finish
    api.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValueOnce({ pairs: [], reason: 'not_translated' })
    const w = mount(Preview, { props: { title: 'Manga', chapter: '1' } })
    await w.setProps({ chapter: '2' }); await flushPromises()
    finish({ pairs: [{ before: '/old', after: '/old-result' }] }); await flushPromises()
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('aún no tiene traducción')
    w.unmount()
  })
})
