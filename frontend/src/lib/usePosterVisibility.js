import { onMounted, onUnmounted, ref } from 'vue'

// Mantener la celda, el título accesible y el foco aunque la portada esté lejos.
const pending = new WeakMap()
let observer
export function usePosterVisibility(poster, defer) {
  const visible = ref(!defer || !window.IntersectionObserver)
  let box
  function release() {
    if (!box) return
    observer.unobserve(box)
    pending.delete(box)
    box = null
  }
  function reveal() {
    visible.value = true
    release()
  }
  if (!visible.value) {
    onMounted(() => {
      if (visible.value || !poster.value) return
      observer ??= new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) pending.get(entry.target)?.()
        }
      }, { rootMargin: '600px 0px' })
      box = poster.value
      pending.set(box, reveal)
      observer.observe(box)
    })
    onUnmounted(release)
  }
  return { visible, reveal }
}
