import { computed, ref, watch } from 'vue'

// Una elección por entrada. Conservar el id permite actualizar portada y progreso
// sin cambiar de obra al llegar los géneros o al reordenarse la biblioteca.
export function useReadingHero(items, recent, manga, selected, random = Math.random) {
  const failed = ref(new Set())
  const pinned = ref(null)
  const discover = random() < 0.4
  const seed = random()
  const pool = computed(() => items.value.filter(m =>
    m.cover && m.kind !== 'novel' && !manga.pendingDelete.includes(m.id) && !failed.value.has(m.cover)))

  watch(pool, list => {
    if (list.some(m => m.id === pinned.value)) return
    const reading = recent.value.find(r => list.some(m => m.id === r.id))
    const choices = reading && list.length > 1 ? list.filter(m => m.id !== reading.id) : list
    pinned.value = (!discover && reading ? reading : choices[Math.floor(seed * choices.length)])?.id
  }, { immediate: true })

  const featured = computed(() => {
    const list = pool.value
    const work = list.find(m => m.id === selected.value) || list.find(m => m.id === pinned.value)
    if (!work) return null
    const progress = manga.progress[work.id]
    return progress?.lastChapter != null && progress.ts ? { ...work, _resume: progress } : work
  })
  return { featured, rejectCover: cover => failed.value.add(cover) }
}
