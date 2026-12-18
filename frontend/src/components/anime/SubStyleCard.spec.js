// @vitest-environment happy-dom
import { createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { useAnimeStore } from '@/stores/anime'
import Style from './SubStyleCard.vue'
vi.stubGlobal('localStorage',{getItem:()=>null,setItem:vi.fn(),removeItem:vi.fn()})
it('previews bright scenes and two lines and persists vertical placement',async()=>{
 const pinia=createPinia(),store=useAnimeStore(pinia)
 vi.spyOn(store,'loadSubFonts').mockResolvedValue([]);vi.spyOn(store,'_applyNativeSubStyle').mockResolvedValue()
 const w=mount(Style,{global:{plugins:[pinia]}})
 await w.findAll('button').find(b=>b.text()==='Claro').trigger('click')
 expect(w.find('.ss__prev--light').exists()).toBe(true)
 expect(w.find('.ss__line br').exists()).toBe(true)
 await w.get('input[aria-label="Posición vertical de subtítulos"]').setValue(50)
 expect(store.nativeSubStyle.position).toBe('50')
 expect(w.find('.ss__line').attributes('style')).toContain('top: 50%')
 expect(w.vm.previewStyle.fontSize).toMatch(/cqh$/)
 w.unmount()
})
