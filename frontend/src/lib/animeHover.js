import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from './api'
import { animeEpisodeKey, batchInfo, compareAnimeEpisodes, isEpisodePlayable } from './anime'

export const hoverPreviewActive = ref(false)

export function previewPayload(anime, ep) {
  return { anime_id: anime.id, episode: ep.num, episode_key: animeEpisodeKey(ep),
    ep_type: ep.ep_type || 'episode', info_hash: ep.info_hash || '',
    relative_path: ep.relative_path || '', ...(ep.local_path ? { local_path: ep.local_path } : {}) }
}

export function previewCandidates(continuing) {
  const remaining = continuing.flatMap(({ anime, ep }) => {
    if (!ep) return []
    const episodes = (anime.episodes || []).filter(e => e.num > 0).sort(compareAnimeEpisodes)
    return [...episodes.filter(e => compareAnimeEpisodes(e, ep) > 0),
      ...episodes.filter(e => compareAnimeEpisodes(e, ep) <= 0)].map(ep => ({ anime, ep }))
  })
  const candidates = [...continuing, ...remaining]
  const unique = new Map()
  const batches = new Map(continuing.map(({ anime }) => [anime, batchInfo(anime.episodes || [])]))
  for (const { anime, ep } of candidates) {
    if (!ep || ep.num <= 0 || !isEpisodePlayable(ep, batches.get(anime)) || (ep.in_qbt && ep.progress < 100)) continue
    const key = JSON.stringify(previewPayload(anime, ep))
    if (!unique.has(key)) unique.set(key, { anime, ep })
  }
  return [...unique.values()]
}

export function useEpisodePreviewWarmup(continuing, canRun, scope = () => '') {
  const targets = computed(() => previewCandidates(continuing()).map(({ anime, ep }) => previewPayload(anime, ep)))
  const visible = ref(!document.hidden), completed = new Set()
  const allowed = () => visible.value && canRun() && !hoverPreviewActive.value &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  let timer, controller, revision = 0, attempts = 0
  function stop() { ++revision; clearTimeout(timer); controller?.abort() }
  async function tick(rev) {
    if (rev !== revision || !allowed()) return
    const target = targets.value.find(item => !completed.has(JSON.stringify(item)))
    if (!target) return
    controller = new AbortController()
    try {
      const result = await api.post('/api/anime/episode_preview', target, { signal: controller.signal })
      if (rev !== revision) return
      if (result.status === 'ready' || ++attempts > 60) { completed.add(JSON.stringify(target)); attempts = 0 }
    } catch (error) {
      if (rev !== revision || error.name === 'AbortError') return
      // La tarjeta conserva su reintento explícito por hover; no insistir en un archivo fallido.
      completed.add(JSON.stringify(target)); attempts = 0
    }
    if (rev === revision && allowed()) timer = setTimeout(() => tick(rev), 2000)
  }
  watch(scope, () => completed.clear())
  watch([() => JSON.stringify(targets.value), allowed, scope], () => {
    stop(); attempts = 0
    if (allowed()) { const rev = revision; timer = setTimeout(() => tick(rev), 1500) }
  }, { immediate: true })
  function visibility() { visible.value = !document.hidden }
  onMounted(() => document.addEventListener('visibilitychange', visibility))
  onBeforeUnmount(() => { stop(); document.removeEventListener('visibilitychange', visibility) })
}
