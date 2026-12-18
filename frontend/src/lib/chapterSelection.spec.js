import { expect, it } from 'vitest'
import { chapterSelection } from './chapterSelection'
it('separates actual local and remote chapters and ignores stale selection', () => {
  expect(chapterSelection([{ chapter: 1 }, { chapter: '2', _mdChapterId: 'md' }, { chapter: '3', _covMulti: true }], new Set(['1','2','3','old']))).toEqual({ all:['1','2','3'], local:['1'], remote:['2','3'] })
})
