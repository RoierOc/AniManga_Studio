// @vitest-environment happy-dom
import {mount,flushPromises} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import {api} from '@/lib/api'
import Cleanup from './StorageCleanup.vue'
vi.mock('@/lib/api',()=>({api:{post:vi.fn()}}))
it('cleans only selected categories and reports actual bytes and partial failures',async()=>{
 api.post.mockResolvedValue({ok:false,freed:20,errors:['busy']})
 const w=mount(Cleanup,{props:{totals:{image_cache:100,stream_cache:200,export_orphan:300}}})
 expect(api.post).not.toHaveBeenCalled();await w.findAll('input')[0].setValue(true)
 await w.get('button').trigger('click');await flushPromises()
 expect(api.post).toHaveBeenCalledTimes(1);expect(api.post).toHaveBeenCalledWith('/api/storage/purge',{target:'image_cache'})
 expect(w.text()).toContain('20 B');expect(w.text()).toContain('No se pudieron retirar todos');expect(w.emitted('finished')).toHaveLength(1);w.unmount()
})
