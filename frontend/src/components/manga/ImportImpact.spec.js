// @vitest-environment happy-dom
import {mount} from '@vue/test-utils'
import {it,expect} from 'vitest'
import Impact from './ImportImpact.vue'
it('shows the full impact and clearly distinguishes a check failure from no conflicts',async()=>{
 const w=mount(Impact,{props:{data:{counts:{new:1,existing:1,conflict:1,invalid:0},rows:[{token:'a',title:'Obra',chapter:'1',status:'existing'}]}}})
 expect(w.text()).toContain('1 nuevo');expect(w.text()).toContain('Ya descargado');expect(w.text()).toContain('No se reemplazarán')
 await w.setProps({error:'Sin conexión',data:null});expect(w.text()).toContain('No se pudo comprobar');w.unmount()
})

it('puts conflicts first and lets the user jump to the right archive and segment', async () => {
 const rows = [
  { token: 'a', title: 'Obra', chapter: '37', status: 'new' },
  { token: 'b', title: 'Obra', chapter: '38', status: 'conflict' },
  { token: 'a', title: 'Obra', chapter: '38', status: 'conflict' },
 ]
 const w = mount(Impact, { props: {
  data: { counts: { new: 1, existing: 0, conflict: 2, invalid: 0 }, rows },
  files: [{ token: 'a', filename: 'Tomo 4.cbz' }, { token: 'b', filename: 'Tomo 5.cbz' }],
 } })
 const items = w.findAll('li')
 expect(items[0].text()).toContain('Tomo 5.cbz')
 expect(items[2].text()).toContain('37')
 await items[1].get('button').trigger('click')
 expect(w.emitted('edit')).toEqual([['a', 1]])
 w.unmount()
})
