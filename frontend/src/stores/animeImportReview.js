import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/lib/api'

export const useAnimeImportReviewStore = defineStore('animeImportReview', () => {
  const current = ref(null), loading = ref(false), error = ref(''), report = ref(null)
  let generation = 0, commit = null
  function close() { generation++; current.value = null; commit = null; loading.value = false; report.value = null }
  async function load() {
    const mine = ++generation
    loading.value = true; error.value = ''; report.value = null
    try {
      const result = await api.post('/api/anime/scan/review', { folder: current.value.folder, anilist_id: current.value.anime.al_id || current.value.anime.id })
      if (mine === generation) report.value = result
    } catch (e) { if (mine === generation) error.value = e.message }
    finally { if (mine === generation) loading.value = false }
  }
  async function open(folder, anime, save) {
    current.value = { folder, anime }; commit = save
    await load()
  }
  async function save(review) {
    if (loading.value || !commit) return
    loading.value = true; error.value = ''
    const mine = generation
    try {
      const saved = await commit(review, current.value.anime)
      if (mine !== generation) return
      if (saved) close()
      else error.value = 'No se pudo añadir la carpeta. Revisa el aviso y vuelve a intentar.'
    } catch (e) { if (mine === generation) error.value = e.message }
    finally { if (mine === generation) loading.value = false }
  }
  return { current, loading, error, report, open, close, load, save }
})
