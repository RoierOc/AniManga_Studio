import { describe, expect, it } from 'vitest'
import { nextTick, reactive, ref } from 'vue'
import { useReadingHero } from './useReadingHero'

function setup(roll) {
  const items = ref([{ id: 1, cover: 'a' }, { id: 2, cover: 'b' }, { id: 3, cover: 'c' }])
  const recent = ref([items.value[0]])
  const manga = reactive({ progress: { 1: { ts: 1, lastChapter: 0 } }, pendingDelete: [] })
  const selected = ref(null)
  const draws = [roll, .999]
  return { items, selected, manga, ...useReadingHero(items, recent, manga, selected, () => draws.shift()) }
}

describe('HERO de lectura', () => {
  it('permite continuar incluso desde el capítulo cero y respeta la selección manual', () => {
    const { featured, selected } = setup(.4)
    expect(featured.value._resume.lastChapter).toBe(0)
    selected.value = 2
    expect(featured.value.id).toBe(2)
    expect(featured.value._resume).toBeUndefined()
  })

  it('redescubre obras y conserva su progreso fuera del riel al refrescar', async () => {
    const { items, featured, manga } = setup(.39)
    expect(featured.value.id).toBe(3)
    items.value.reverse()
    manga.progress[3] = { ts: 2, lastChapter: 18 }
    await nextTick()
    expect(featured.value._resume.lastChapter).toBe(18)
  })

  it('descarta portadas fallidas, novelas, pendientes de borrado y obras sin imagen', async () => {
    const { items, featured, manga, rejectCover } = setup(.8)
    items.value.push({ id: 4, cover: 'd', kind: 'novel' }, { id: 5 })
    manga.pendingDelete.push(3)
    rejectCover('a')
    await nextTick()
    expect(featured.value.id).toBe(2)
    rejectCover('b')
    await nextTick()
    expect(featured.value).toBeNull()
    items.value[0].cover = 'nueva'
    await nextTick()
    expect(featured.value.id).toBe(1)
  })
})
