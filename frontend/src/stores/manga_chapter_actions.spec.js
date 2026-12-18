import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { useMangaStore } from './manga'
import { api } from '@/lib/api'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn(), post: vi.fn() } }))
vi.mock('@/lib/sse', () => ({ onStatus: vi.fn() }))
vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })
it('marks an explicit mixed selection once without toggling already read chapters', () => {
  const s = useMangaStore(); s.current = { id:'A' }
  vi.spyOn(s,'_persistProgress').mockImplementation(() => {})
  vi.spyOn(s,'_forgetRemote').mockImplementation(() => {})
  s.setChaptersRead(['1','2'],true); s.setChaptersRead(['2','3'],true)
  expect(s.progress.A.read).toEqual({1:true,2:true,3:true})
  s.setChaptersRead(['2'],false)
  expect(s.progress.A.read).toEqual({1:true,3:true})
  expect(s._forgetRemote).toHaveBeenCalledWith({chapters:{A:['2']}})
})
it('keeps failed deletions and does not delete chapters from a newly opened work', async () => {
  const s = useMangaStore(); s.current={id:'A'}; s.chapters=[{chapter:'1'},{chapter:'2'}]
  vi.spyOn(s,'_forgetChapterProgress').mockImplementation(() => {})
  api.post.mockImplementationOnce(async()=> {s.current={id:'B'};s.chapters=[{chapter:'1'}]}).mockRejectedValueOnce(new Error('offline'))
  expect(await s.deleteChapters(['1','2'])).toEqual(['2'])
  expect(api.post.mock.calls.map(c=>c[1].title)).toEqual(['A','A'])
  expect(s.chapters).toEqual([{chapter:'1'}])
})
