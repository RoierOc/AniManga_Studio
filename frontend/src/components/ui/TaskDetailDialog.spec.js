// @vitest-environment happy-dom
import { createPinia } from 'pinia'
import { mount,flushPromises } from '@vue/test-utils'
import { expect,it,vi } from 'vitest'
import { useUiStore } from '@/stores/ui'
import { useAnimeStore } from "@/stores/anime"
import { useMangaStore } from '@/stores/manga'
import Details from './TaskDetailDialog.vue'
vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()})
it('shows partial completion and only exposes safe retries',async()=>{
 const pinia=createPinia(),ui=useUiStore(pinia),m=useMangaStore(pinia)
 ui.activityTask={id:'test',kind:'download',title:'Manga',label:'Cap. 1',status:'error',outcome:{total:10,completed:8,unit:'páginas',failed:[],retry:null}}
 const w=mount(Details,{global:{plugins:[pinia]},attachTo:document.body});await flushPromises()
 expect(document.body.textContent).toContain('8 de 10 páginas completados')
 expect(document.body.textContent).toContain('2 pendientes')
 expect(document.body.textContent).not.toContain('Reintentar solo')
 ui.activityTask={...ui.activityTask,kind:'export',outcome:{retry:'export'}}
 const retry=vi.spyOn(m,'retryExport').mockResolvedValue(null);await flushPromises()
 ;[...document.querySelectorAll('button')].find(b=>b.textContent==='Volver a crear el archivo').click();await flushPromises()
 expect(retry).toHaveBeenCalledWith('test');expect(document.body.textContent).toContain('No se pudo volver')
 expect(ui.activityTask).not.toBeNull();w.unmount()
})

it('opens the library anime identified by the failed job, even with another season in the library', async () => {
 const pinia = createPinia(), ui = useUiStore(pinia), anime = useAnimeStore(pinia)
 anime.library = [{ id: 's1', episodes: [{ num: 5 }] }, { id: 's2', episodes: [{ num: 5 }] }]
 const go = vi.spyOn(ui, 'goto').mockResolvedValue()
 const open = vi.spyOn(anime, 'openDetail').mockResolvedValue()
 ui.activityTask = { id: 'failed', status: 'error', isAnime: true, animeId: 's2', episode: 5, episodeKey: 's02e005' }
 const wrapper = mount(Details, { global: { plugins: [pinia] }, attachTo: document.body })
 const jump = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Ir al episodio 5')
 jump.click()
 await flushPromises()
 expect(go).toHaveBeenCalledWith('anime', { push: false, matchMode: true })
 expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 's2' }))
 expect(ui.taskTarget).toMatchObject({ id: 's2', episodeKey: 's02e005', view: 'anime' })
 wrapper.unmount()
})
