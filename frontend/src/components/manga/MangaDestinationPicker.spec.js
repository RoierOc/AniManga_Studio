// @vitest-environment happy-dom
import {mount,flushPromises} from '@vue/test-utils'
import {it,expect,vi} from 'vitest'
import {api} from '@/lib/api'
import Picker from './MangaDestinationPicker.vue'
vi.mock('@/lib/api',()=>({api:{get:vi.fn()}}))
it('resolves the automatic disk and shows its exact final folder',async()=>{
 api.get.mockResolvedValue({target:'e'})
 const w=mount(Picker,{props:{title:'Manga',roots:[{id:'e',label:'Disco E',manga:'/mnt/e/Manga',online:true,free:1000,total:2000}]}});await flushPromises()
 expect(w.text()).toContain('Carpeta final: E:\\Manga\\Manga')
 expect(w.text()).toContain('libres')
 await w.findAll('input')[1].setValue(true)
 expect(w.emitted('update:modelValue')[0]).toEqual(['e']);w.unmount()
})
