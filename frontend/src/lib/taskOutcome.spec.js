import { expect,it } from 'vitest'
import { taskOutcome } from './taskOutcome'
it('counts actual successful episodes rather than attempts and permits retry only with retained inputs',()=>{
 const raw={total:3,done:3,can_retry:true,items:[{status:'done'},{status:'skipped'},{status:'error',episode:3,message:'Sin fuente'}]}
 expect(taskOutcome('subtitle_batch','done',raw)).toEqual({completed:2,total:3,unit:'episodios',failed:['E3: Sin fuente'],failedEpisodes:[],retry:'pending'})
 expect(taskOutcome('download','error',{total:12,progress:8}).retry).toBeNull()
 expect(taskOutcome('export','error',{}).retry).toBe('export')
})

it('preserves the identity of failed episodes even when different seasons share a number', () => {
 const failed = { anime_id: 'season-2', episode: 5, episode_key: 's02e005', status: 'error' }
 const raw = { items: [{ ...failed, anime_id: 'season-1', status: 'done' }, failed] }
 expect(taskOutcome('subtitle_batch', 'error', raw).failedEpisodes).toEqual([{
  animeId: 'season-2', episode: 5, episodeKey: 's02e005', epType: undefined,
  seriesId: undefined, episodeId: undefined, season: undefined,
 }])
 expect(taskOutcome('subtitle_batch', 'error', { items: [{ episode: 5, status: 'error' }] }).failedEpisodes).toEqual([])
})
