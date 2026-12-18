// @vitest-environment happy-dom
import {mount,flushPromises} from '@vue/test-utils'
import {expect,it,vi} from 'vitest'
import Menu from './ContextMenu.vue'
it('section headings are not actions; keyboard navigation skips disabled items',async()=>{
 const action=vi.fn(),w=mount(Menu,{props:{open:true,items:[{section:'Organización'},{label:'Primero',action},{label:'No disponible',disabled:true},{section:'Archivos'},{label:'Borrar',danger:true,action}]},attachTo:document.body})
 await flushPromises()
 const buttons=[...document.querySelectorAll('.cm button')]
 expect(document.activeElement).toBe(buttons[0])
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));expect(document.activeElement).toBe(buttons[2])
 expect(document.querySelectorAll('.cm__section')).toHaveLength(2)
 buttons[0].click();expect(action).toHaveBeenCalledOnce();expect(w.emitted('update:open')[0]).toEqual([false]);w.unmount()
})
