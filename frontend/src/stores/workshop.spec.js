import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
const { upload, post, get } = vi.hoisted(() => ({ upload: vi.fn(), post: vi.fn(), get: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: { upload, post, get } }))
vi.mock('./ui', () => ({ useUiStore: () => ({ toast: vi.fn() }) }))
import { useWorkshopStore } from './workshop'
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks(); get.mockResolvedValue([]) })
it('reviews all dropped files and imports them into the chosen existing manga', async () => {
  upload.mockResolvedValueOnce({ token: 'a', filename: 'one.cbz', suggestedTitle: 'Alias', chapters: [{ chapter: '38', start: 0, count: 1 }] })
    .mockResolvedValueOnce({ token: 'b', filename: 'two.cbz', suggestedTitle: 'Alias', chapters: [{ chapter: '39', start: 0, count: 1 }] })
  const store = useWorkshopStore()
  await store.analyzeFiles([new File(['a'], 'one.cbz'), new File(['b'], 'two.cbz')], 'Original')
  expect(store.stagedFiles).toHaveLength(2)
  expect(store.stagedFiles.map(f => f.title)).toEqual(['Original', 'Original'])
  post.mockResolvedValue({ title: 'Original', chapter_count: 2 })
  await store.commit()
  expect(post.mock.calls[0][1].files.map(f => [f.token, f.title])).toEqual([['a', 'Original'], ['b', 'Original']])
  expect(store.stagedFiles).toHaveLength(0)
})
it('retains the whole review when the server rejects a conflict', async () => {
  const store = useWorkshopStore()
  store.stagedFiles = [{ token: 'a', title: 'Original', chapters: [{ chapter: '38' }] }]
  store.staged = store.stagedFiles[0]
  post.mockRejectedValue({ body: JSON.stringify({ error: 'Capítulo repetido' }) })
  await store.commit()
  expect(store.stagedFiles).toHaveLength(1)
  expect(store.importError).toBe('Capítulo repetido')
})
it('does not resurrect a cancelled analysis after its upload finishes', async () => {
  let resolve
  upload.mockReturnValue(new Promise(done => { resolve = done }))
  const store = useWorkshopStore()
  const running = store.analyzeFiles([new File(['a'], 'one.cbz')], 'Original')
  store.cancelStaged()
  resolve({ token: 'a', chapters: [{ chapter: '38' }] })
  await running
  expect(store.staged).toBeNull()
  expect(store.stagedFiles).toHaveLength(0)
  expect(store.analyzing).toBe(false)
})
it('keeps content detection attached to its file when switching the review', async () => {
  let resolve
  post.mockReturnValue(new Promise(done => { resolve = done }))
  const store = useWorkshopStore()
  store.stagedFiles = [{ token: 'a', title: 'Original', chapters: [], busy: false }, { token: 'b', title: 'Original', chapters: [], busy: false }]
  store.staged = store.stagedFiles[0]
  const running = store.anchor(38)
  store.selectFile(store.stagedFiles[1])
  resolve({ method: 'anchored', chapters: [{ chapter: '38' }] })
  await running
  expect(store.stagedFiles[0].chapters).toEqual([{ chapter: '38' }])
  expect(store.staged.chapters).toEqual([])
  expect(store.stagedFiles[0].busy).toBe(false)
})
