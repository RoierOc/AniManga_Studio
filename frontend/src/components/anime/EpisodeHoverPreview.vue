<script>
// Solo el episodio que conserva el cursor/foco puede solicitar o reproducir un clip.
let stopActive = null
</script>

<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { animeEpisodeKey } from '@/lib/anime'
import { hoverPreviewActive, previewPayload } from '@/lib/animeHover'

const props = defineProps({ anime: { type: Object, required: true }, ep: { type: Object, required: true }, enabled: Boolean })
const host = ref(null), video = ref(null), url = ref(''), state = ref(''), playing = ref(false)
let parent, rail, timer, controller, revision = 0, observer, unwatch
function stop() {
  if (stopActive !== stop) return
  unwatch?.()
  unwatch = null
  observer?.disconnect()
  observer?.takeRecords()
  document.removeEventListener('visibilitychange', visibility)
  for (const event of exits) parent.removeEventListener(event, stop)
  rail?.removeEventListener('scroll', waitForRest)
  controller?.abort()
  controller = null
  ++revision
  clearTimeout(timer)
  video.value?.pause()
  url.value = ''; state.value = ''; playing.value = false
  stopActive = null; hoverPreviewActive.value = false
}
async function load(rev, attempts = 0) {
  if (rev !== revision) return
  controller = new AbortController()
  try {
    const result = await api.post('/api/anime/episode_preview', previewPayload(props.anime, props.ep), { signal: controller.signal })
    if (rev !== revision) return
    if (result.status === 'ready') url.value = result.url
    else if (attempts < 30) timer = setTimeout(() => load(rev, attempts + 1), 2000)
    else state.value = 'error'
  } catch (error) {
    if (rev === revision && error.name !== 'AbortError') state.value = 'error'
  }
}
const exits = ['pointerleave', 'blur', 'click', 'contextmenu']
function enter(event) {
  if (!props.enabled || event.pointerType === 'touch' || document.hidden ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  stopActive?.(); stopActive = stop
  unwatch = watch(() => [props.enabled, props.anime.id, animeEpisodeKey(props.ep), props.ep.local_path, props.ep.info_hash], stop)
  for (const exit of exits) parent.addEventListener(exit, stop)
  document.addEventListener('visibilitychange', visibility)
  if (window.IntersectionObserver) {
    observer ??= new IntersectionObserver(entries => { if (!entries.at(-1).isIntersecting) stop() })
    observer.observe(parent)
  }
  hoverPreviewActive.value = true
  ++revision
  rail?.addEventListener('scroll', waitForRest, { passive: true })
  waitForRest()
}
function waitForRest() {
  if (controller) return
  clearTimeout(timer)
  const rev = revision
  timer = setTimeout(() => load(rev), 500)
}
async function play() {
  const rev = revision
  try { await video.value?.play() }
  catch { if (rev === revision) { url.value = ''; state.value = 'error' } }
}
function visibility() { if (document.hidden) stop() }
onMounted(() => {
  parent = host.value.parentElement.closest('button, [role="button"]') || host.value.parentElement
  rail = parent.closest('.cw__row')
  parent.addEventListener('pointerenter', enter)
  parent.addEventListener('focus', enter)
})
onBeforeUnmount(() => {
  stop()
  parent?.removeEventListener('pointerenter', enter)
  parent?.removeEventListener('focus', enter)
})
</script>

<template>
  <span ref="host" class="ep-preview">
    <video v-if="url" ref="video" :src="url" :class="{ 'is-playing': playing }" muted playsinline loop preload="auto" aria-hidden="true" @loadeddata="play" @playing="playing = true; state = ''" @error="url = ''; state = 'error'" />
    <span v-if="state === 'error'" class="ep-preview__state" role="status">Vista previa no disponible</span>
  </span>
</template>

<style scoped>
.ep-preview { position: absolute; inset: 0; pointer-events: none; }
.ep-preview video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; }
.ep-preview video.is-playing { opacity: 1; }
.ep-preview__state { position: absolute; top: var(--s-2); right: var(--s-2); left: var(--s-2); display: flex; align-items: center; gap: var(--s-2); width: fit-content; max-width: calc(100% - 2 * var(--s-2)); padding: var(--s-1) var(--s-2); border-radius: var(--r-xs); background: rgba(4, 6, 12, .85); color: var(--ice); font-size: var(--fs-2xs); text-align: left; }
</style>
