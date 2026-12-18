// @vitest-environment happy-dom
import {mount} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import Select from '@/components/ui/Select.vue'
import Selector from './SourceSelector.vue'
vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn()})
it('filters names and languages without changing selection; favorites persist independently',async()=>{
 const w=mount(Selector,{props:{sources:[{id:'es',name:'Fuente española',lang:'es'},{id:'en',name:'English source',lang:'en'}],selected:['en']}})
 w.findComponent(Select).vm.$emit('update:modelValue','es');await w.vm.$nextTick()
 expect(w.text()).not.toContain('English source');expect(w.emitted('toggle')).toBeUndefined();expect(w.props('selected')).toEqual(['en'])
 await w.get('[aria-label="Guardar favorita: Fuente española"]').trigger('click')
 expect(localStorage.setItem).toHaveBeenCalledWith('source-favorites-v1','["es"]')
 expect(w.emitted('toggle')).toBeUndefined()
 await w.find('input').setValue('no existe');expect(w.text()).toContain('No hay fuentes con esos filtros');w.unmount()
})
