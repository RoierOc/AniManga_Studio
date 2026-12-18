import { describe, expect, it } from 'vitest'
import { unreadMangaUpdates } from './mangaReadingUpdates'

const item = { available_chapters: Array.from({ length: 10 }, (_, i) => String(i + 1)), follow_anchor: null, latest_available: '10' }
describe('capítulos nuevos según lectura', () => {
  it('incluye atrasados, pero no considera leídos los capítulos descargados', () => {
    expect(unreadMangaUpdates(item, { read: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i + 1), true])) })).toEqual(['9', '10'])
    expect(unreadMangaUpdates(item, { read: {}, lastChapter: '10' })).toEqual([])
  })
  it('retira inmediatamente el aviso al marcar todo como leído', () => {
    expect(unreadMangaUpdates(item, { read: Object.fromEntries(item.available_chapters.map(ch => [ch, true])) })).toEqual([])
  })
  it('la última lectura disponible o el ancla previa permiten seguir la obra con huecos', () => {
    expect(unreadMangaUpdates({ ...item, follow_anchor: '9' }, { read: { '009': true } })).toEqual(['10'])
    expect(unreadMangaUpdates(item, { read: { '10': true } })).toEqual([])
  })
  it('cuenta solo del 76 al 100 aunque los primeros 49 no estén marcados', () => {
    const available_chapters = Array.from({ length: 100 }, (_, i) => String(i + 1))
    const read = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [String(i + 50), true]))
    expect(unreadMangaUpdates({ available_chapters }, { read })).toEqual(available_chapters.slice(75))
    expect(read['1']).toBeUndefined()
  })
  it('ignora marcas ajenas al catálogo de la fuente', () => {
    expect(unreadMangaUpdates(item, { read: { '99': true } })).toEqual([])
  })
  it('no revive marcas deshechas utilizando la copia del servidor', () => {
    expect(unreadMangaUpdates({ ...item, follow_anchor: '9', read_chapters: ['9'] }, { read: { '9': false } })).toEqual([])
  })
})
