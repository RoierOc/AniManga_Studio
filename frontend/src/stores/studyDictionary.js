import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useLanguageStudyStore } from './languageStudy'

const ROOT = '/api/language-study/dictionary'
export const useStudyDictionaryStore = defineStore('studyDictionary', () => {
  const study = useLanguageStudyStore()
  const status = ref({ ready: false }), setupError = ref(''), checking = ref(false)
  const selected = ref(null), entries = ref([]), error = ref(''), loading = ref(false), tokens = ref({})
  let prepareFailed = false, revision = 0, lookupController, statusPromise, checkedAt = 0
  const inflight = new Map()
  function dismiss() { lookupController?.abort(); revision++; selected.value = null; entries.value = []; error.value = ''; loading.value = false }
  function reset() {
    dismiss(); inflight.forEach(v => v.controller.abort()); inflight.clear(); tokens.value = {}
  }
  watch(() => [study.session, study.primaryId, study.language, study.active], reset, { flush: 'sync' })
  watch(() => study.inspectedSegment, value => { if (!value) dismiss() }, { flush: 'sync' })
  async function loadStatus(force = false) {
    if (statusPromise) return statusPromise
    if (!force && checkedAt && Date.now() - checkedAt < 60000) return
    checking.value = true
    statusPromise = (async () => {
      try {
        const result = await api.get(`${ROOT}/status`)
        if (status.value.version !== result.version) { tokens.value = {}; inflight.forEach(v => v.controller.abort()); inflight.clear() }
        status.value = result; setupError.value = result.error || ''; checkedAt = Date.now()
      } catch (e) { setupError.value = e.message }
      finally { checking.value = false; statusPromise = null }
    })()
    return statusPromise
  }
  function retrySetup() { return prepareFailed ? prepare() : loadStatus(true) }
  async function prepare() {
    if (checking.value || status.value.preparing) return
    checking.value = true; setupError.value = ''; prepareFailed = false
    try { await api.post(`${ROOT}/prepare`, {}); await loadStatus(true) }
    catch (e) { prepareFailed = true; setupError.value = e.message }
    finally { checking.value = false }
  }
  async function analyze(text) {
    if (!status.value.ready || !text || [...text].length > 2000) return null
    if (tokens.value[text]) return tokens.value[text]
    if (inflight.has(text)) return inflight.get(text).promise
    if (inflight.size >= 4) return null
    const controller = new AbortController(), version = status.value.version
    const promise = (async () => {
      try {
        const result = await api.post(`${ROOT}/analyze`, { text }, { signal: controller.signal })
        if (status.value.version !== version || controller.signal.aborted) return null
        if (!Array.isArray(result.tokens) || result.tokens.some(t => typeof t.text !== 'string' || typeof t.known !== 'boolean') || result.tokens.map(t => t.text).join('') !== text)
          throw new Error('El analizador devolvió un texto diferente.')
        const keys = Object.keys(tokens.value)
        if (keys.length >= 128) delete tokens.value[keys[0]]
        tokens.value[text] = result.tokens
        return result.tokens
      } catch (e) { if (e.name !== 'AbortError' && !controller.signal.aborted) setupError.value = e.message; return null }
      finally { if (inflight.get(text)?.controller === controller) inflight.delete(text) }
    })()
    inflight.set(text, { controller, promise })
    return promise
  }
  async function inspect(text, index, token, segmentId, retry = false) {
    if (!study.active || study.language !== 'ja' || !status.value.ready) return
    if (!retry && selected.value?.text === text && selected.value.index === index && selected.value.segmentId === segmentId) { dismiss(); return }
    dismiss()
    selected.value = { text, index, token, segmentId }; loading.value = true
    lookupController = new AbortController()
    const current = revision
    try {
      const result = await api.post(`${ROOT}/lookup`, { text, index }, { signal: lookupController.signal })
      if (revision !== current) return
      if (!Array.isArray(result.entries)) throw new Error('El diccionario devolvió una respuesta inválida.')
      entries.value = result.entries
    } catch (e) { if (revision === current && e.name !== 'AbortError') error.value = e.message }
    finally { if (revision === current) loading.value = false }
  }
  return { status, setupError, checking, selected, entries, error, loading, tokens, loadStatus, prepare, retrySetup, analyze, inspect, dismiss, reset }
})
