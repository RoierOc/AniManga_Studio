import { computed, onBeforeUnmount, ref, watch } from 'vue'

export function useAmbientMotion(viewport, enabled = () => true) {
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const visible = ref(!document.hidden), intersecting = ref(true), reduced = ref(!!motion?.matches)
  const allowed = computed(() => visible.value && !reduced.value && intersecting.value && enabled())
  let observer
  function visibility() { visible.value = !document.hidden }
  function preference(event) { reduced.value = event.matches }
  document.addEventListener('visibilitychange', visibility)
  motion?.addEventListener?.('change', preference)
  watch(viewport, element => {
    observer?.disconnect()
    if (!element || typeof IntersectionObserver === 'undefined') return
    observer = new IntersectionObserver(entries => {
      const latest = entries.at(-1)
      if (latest?.target === viewport.value) intersecting.value = latest.isIntersecting
    })
    observer.observe(element)
  }, { flush: 'post', immediate: true })
  onBeforeUnmount(() => {
    observer?.disconnect()
    document.removeEventListener('visibilitychange', visibility)
    motion?.removeEventListener?.('change', preference)
  })
  return allowed
}
