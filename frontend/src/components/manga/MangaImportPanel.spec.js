// @vitest-environment happy-dom
import {createPinia} from 'pinia'
import {mount,flushPromises} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import {api} from '@/lib/api'
import {useWorkshopStore} from '@/stores/workshop'
import Panel from './MangaImportPanel.vue'
vi.mock('@/lib/api',()=>({api:{get:vi.fn().mockResolvedValue([]),post:vi.fn()}}))
vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()})
it('blocks confirmation until the current impact is known and has no collisions',async()=>{
 vi.useFakeTimers()
 const pinia=createPinia(),s=useWorkshopStore(pinia),commit=vi.spyOn(s,'commit').mockResolvedValue(false)
 const w=mount(Panel,{props:{target:'Obra'},global:{plugins:[pinia]}})
 api.post.mockResolvedValueOnce({counts:{new:0,existing:1,conflict:0,invalid:0},rows:[{token:'a',title:'Obra',chapter:'1',status:'existing'}]})
 const file={token:'a',filename:'Tomo.cbz',title:'Obra',count:1,cover:null,chapters:[{chapter:'1',start:0,count:1}],busy:false};s.stagedFiles=[file];s.staged=s.stagedFiles[0]
 await w.vm.$nextTick();expect(w.get('.dz__go').element.disabled).toBe(true)
 await vi.advanceTimersByTimeAsync(310);await flushPromises();expect(w.get('.dz__go').element.disabled).toBe(true)
 api.post.mockResolvedValueOnce({counts:{new:1,existing:0,conflict:0,invalid:0},rows:[{token:'a',title:'Obra',chapter:'2',status:'new'}]})
 s.staged.chapters[0].chapter='2';await vi.advanceTimersByTimeAsync(310);await flushPromises()
 expect(w.get('.dz__go').element.disabled).toBe(false);await w.get('.dz__go').trigger('click');expect(commit).toHaveBeenCalledOnce()
 w.unmount();vi.useRealTimers()
})
