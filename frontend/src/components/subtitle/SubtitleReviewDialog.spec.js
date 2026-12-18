// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import Review from './SubtitleReviewDialog.vue'
vi.mock('@/lib/api',()=>({api:{get:vi.fn(),post:vi.fn()}}))
it('shows timed bilingual rows and activates only on an explicit choice',async()=>{
 api.get.mockResolvedValue({source:[{start:'00:01',end:'00:03',text:'Hello'}],active:null,versions:[{id:'0',label:'Nueva',rows:[{start:'00:01',end:'00:03',text:'Hola'}]}]})
 api.post.mockResolvedValue({active:'0'})
 const w=mount(Review,{props:{job:'abc'},attachTo:document.body});await flushPromises()
 expect(api.post).not.toHaveBeenCalled()
 expect(document.body.textContent).toContain('Hello');expect(document.body.textContent).toContain('Hola')
 const activate=[...document.querySelectorAll('button')].find(b=>b.textContent==='Usar esta versión');activate.click();await flushPromises()
 expect(api.post).toHaveBeenCalledWith('/api/subtitle/review/abc/activate',{version:'0'})
 expect(w.emitted('activated')).toHaveLength(1);w.unmount()
})
