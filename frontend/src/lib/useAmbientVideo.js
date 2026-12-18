import { onBeforeUnmount, watch } from 'vue'
import { useAmbientMotion } from './useAmbientMotion'

// Decorative video only: never control the main player or reset the clip position.
export function useAmbientVideo(video, viewport, enabled = () => true) {
  const allowed = useAmbientMotion(viewport, enabled)
  watch([video, allowed], ([element, active], previous) => {
    if (previous?.[0] && previous[0] !== element) previous[0].pause()
    if (!element) return
    if (!active) { element.pause(); return }
    try { element.play()?.catch(() => {}) } catch (_) { /* optional muted preview */ }
  }, { flush: 'post', immediate: true })
  onBeforeUnmount(() => video.value?.pause())
  return allowed
}
