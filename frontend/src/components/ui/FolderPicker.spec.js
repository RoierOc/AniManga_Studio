// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import Picker from './FolderPicker.vue'
vi.mock('@/lib/api',()=>({api:{get:vi.fn()}}))
it('shows real drive capacity and never selects a loading or failed destination',async()=>{
 api.get.mockResolvedValueOnce({path:'',win_path:'',parent:null,items:[{path:'/mnt/e',name:'E:',is_drive:true,free:1000,total:2000}]}).mockResolvedValueOnce({path:'/mnt/e',win_path:'E:\\',parent:'',items:[],free:1000,total:2000})
 const w=mount(Picker,{props:{open:true},attachTo:document.body});await flushPromises()
 expect(document.body.textContent).toContain('libres de')
 document.querySelector('.picker__item').click();await flushPromises()
 expect(document.body.textContent).toContain('disponibles')
 document.querySelector('.picker__use').click();expect(w.emitted('pick')[0][0].path).toBe('/mnt/e');w.unmount()
})

it('sube al padre y reintenta el destino fallido sin permitir confirmar la carpeta anterior', async () => {
  const parent = { path: '/media', parent: '', items: [{ name: 'Anime', path: '/media/Anime' }] }
  const child = { path: '/media/Anime', parent: parent.path, items: [] }
  let reject
  api.get.mockResolvedValueOnce(parent)
    .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    .mockResolvedValueOnce(child).mockResolvedValueOnce(parent)
  const w = mount(Picker, { props: { open: true }, global: { stubs: { Teleport: true } } })
  try {
    await flushPromises()
    await w.get('.picker__item').trigger('click')
    const use = () => w.get('.picker__use').element
    expect(use().disabled).toBe(true)
    reject(new Error('Disco ocupado'))
    await flushPromises()
    expect(use().disabled).toBe(true)
    use().click()
    expect(w.emitted('pick')).toBeUndefined()
    await w.findAll('button').find(b => b.text().includes('Reintentar')).trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/api/anime/browse?path=%2Fmedia%2FAnime')
    await w.get('.picker__up').trigger('click')
    await flushPromises()
    expect(api.get).toHaveBeenLastCalledWith('/api/anime/browse?path=%2Fmedia')
    expect(w.get('.picker__use').element.disabled).toBe(false)
    await w.get('.picker__use').trigger('click')
    expect(w.emitted('pick')[0][0].path).toBe(parent.path)
  } finally { w.unmount() }
})
