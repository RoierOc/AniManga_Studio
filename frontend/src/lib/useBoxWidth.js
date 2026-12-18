import { onMounted, onUnmounted, ref } from 'vue'

/* Ancho REAL de la caja del póster, para pedirle al proxy el peldaño que toca.
 *
 * Un ancho fijo en el componente no sabe nada de la pantalla ni de la densidad de rejilla:
 * MEDIDO a 2560x1440 con dpr 1,5 y tarjetas grandes, la portada se pintaba a 639 px reales con
 * un fichero de 460 → borrosa. El observador es lo que lo mantiene cierto al cambiar la densidad
 * o el tamaño de ventana; sin él haría falta recargar para recuperar la nitidez.
 *
 * Devuelve `[el, w]`: `el` va en el `ref` del contenedor, `w` en `imgProxy(url, w)`.
 */
// El navegador ya calculó todas las cajas. Leer clientWidth durante el montaje
// de cada tarjeta fuerza una actualización síncrona de la rejilla.
const widths = new WeakMap()
let observer
function resize(entries) {
  for (const { target, contentRect } of entries) {
    const width = widths.get(target)
    if (width && contentRect.width) width.value = Math.round(contentRect.width)
  }
}

export function useBoxWidth(fallback = 300) {
  const el = ref(null)
  const w = ref(fallback)
  let box
  onMounted(() => {
    box = el.value
    if (!box) return
    if (!window.ResizeObserver) {
      w.value = box.clientWidth || fallback
      return
    }
    observer ??= new ResizeObserver(resize)
    widths.set(box, w)
    observer.observe(box)
  })
  onUnmounted(() => {
    if (!box) return
    observer?.unobserve(box)
    widths.delete(box)
  })
  return [el, w]
}
