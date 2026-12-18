import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useLanguageStudyStore } from './languageStudy'

export const useStudyExternalStore = defineStore('studyExternal', () => {
  const study = useLanguageStudyStore()
  const searching = ref(false), downloading = ref(''), error = ref(''), results = ref([]), sources = ref([]), searched = ref(false)
  let controller, revision = 0, failedId = ''
  function reset() {
    controller?.abort(); revision++; failedId = ''
    searching.value = false; downloading.value = ''; error.value = ''; results.value = []; sources.value = []; searched.value = false
  }
  watch(() => [study.session, study.language], reset, { flush: 'sync' })
  async function search(refresh = false) {
    if (!study.active || !study.ready || searching.value || downloading.value) return
    controller?.abort(); controller = new AbortController()
    const current = ++revision
    failedId = ''; searching.value = true; error.value = ''; searched.value = false
    try {
      const data = await api.post('/api/language-study/search', { ...study.episode, language: study.language, refresh }, { signal: controller.signal })
      if (revision !== current) return
      if (!Array.isArray(data.results) || !Array.isArray(data.sources) || data.results.some(r => typeof r.id !== 'string' || r.language !== study.language || typeof r.title !== 'string'))
        throw new Error('La fuente devolvió resultados inválidos.')
      results.value = data.results; sources.value = data.sources; searched.value = true
    } catch (e) { if (revision === current && e.name !== 'AbortError') error.value = e.message }
    finally { if (revision === current) searching.value = false }
  }
  async function download(id) {
    if (!study.active || !study.ready || downloading.value || searching.value || !results.value.some(r => r.id === id)) return
    controller?.abort(); controller = new AbortController()
    const current = ++revision
    failedId = ''; downloading.value = id; error.value = ''
    try {
      const data = await api.post('/api/language-study/download', { ...study.episode, result_id: id }, { signal: controller.signal })
      if (revision !== current) return
      await study.attachExternal(data.track, data.win_path)
    } catch (e) {
      if (revision === current && e.name !== 'AbortError') { failedId = id; error.value = e.message }
    } finally { if (revision === current) downloading.value = '' }
  }
  function retry() { return failedId ? download(failedId) : search(true) }
  return { retry, searching, downloading, error, results, sources, searched, search, download }
})
