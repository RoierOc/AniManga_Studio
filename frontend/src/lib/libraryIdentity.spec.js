import { expect, it } from 'vitest'
import { reactive } from 'vue'
import { retainLibraryIdentity } from './libraryIdentity'

it('conserva la biblioteca reactiva y sus registros si los datos son iguales, aunque cambie el orden de las claves', () => {
  const previous = reactive([{ id: 'a', cover: 'one', episodes: [{ num: 1, watched: false }] }])
  const incoming = [{ episodes: [{ watched: false, num: 1 }], cover: 'one', id: 'a' }]
  expect(retainLibraryIdentity(previous, incoming)).toBe(previous)
})

it('reemplaza cualquier registro modificado sin perder cambios anidados ni campos eliminados', () => {
  const previous = [{ id: 'a', episodes: [{ num: 1, watched: false, local_path: '/old' }] }, { id: 'b', cover: 'same' }]
  const incoming = [{ id: 'a', episodes: [{ num: 1, watched: true }] }, { id: 'b', cover: 'same' }]
  const next = retainLibraryIdentity(previous, incoming)
  expect(next[0]).toBe(incoming[0])
  expect(next[0].episodes[0]).not.toHaveProperty('local_path')
  expect(next[1]).toBe(previous[1])
})

it('respeta altas, bajas y cambios de orden sin mutar la respuesta ni mantener series eliminadas', () => {
  const previous = [{ id: 'a' }, { id: 'b' }]
  expect(retainLibraryIdentity(previous, [{ id: 'b' }, { id: 'a' }])).toEqual([previous[1], previous[0]])
  const incoming = [{ id: 'b' }, { id: 'c' }]
  const result = retainLibraryIdentity(previous, incoming)
  expect(result[0]).toBe(previous[1])
  expect(result[1]).toBe(incoming[1])
  expect(previous).toEqual([{ id: 'a' }, { id: 'b' }])
  expect(retainLibraryIdentity(previous, [])).toEqual([])
})
