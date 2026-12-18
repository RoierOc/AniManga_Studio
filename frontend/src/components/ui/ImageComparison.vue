<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Icon from './Icon.vue'
import Spinner from './Spinner.vue'
import ErrorState from './ErrorState.vue'
import ComparisonWorkspace from './ComparisonWorkspace.vue'

const props = defineProps({ before: { type: String, required: true }, after: { type: String, required: true }, beforeLabel: { type: String, default: 'Original' }, afterLabel: { type: String, default: 'Escalado' }, tall: Boolean })
const split = ref(50), zoom = ref(1)
const viewport = ref(null), bounds = ref({ width: 0, height: 0 }), aspect = ref(1)
let observer, resizeFrame
watch(viewport, el => {
  observer?.disconnect(); cancelAnimationFrame(resizeFrame)
  if (!el) return
  const measure = () => {
    const r = el.getBoundingClientRect()
    if (bounds.value.width !== r.width || bounds.value.height !== r.height) bounds.value = { width: r.width, height: r.height }
  }
  measure()
  if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(() => { cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(measure) }); observer.observe(el) }
}, { flush: 'post' })
onBeforeUnmount(() => { observer?.disconnect(); cancelAnimationFrame(resizeFrame) })
const canvasStyle = computed(() => {
  const width = Math.min(bounds.value.width, bounds.value.height * aspect.value)
  return { '--split': `${split.value}%`, '--zoom': zoom.value,
    width: width > 0 ? `${width * zoom.value}px` : `${zoom.value * 100}%`,
    height: width > 0 ? `${width / aspect.value * zoom.value}px` : undefined }
})
function loadedAfter(event) {
  const image = event.target
  if (image.naturalWidth && image.naturalHeight) aspect.value = image.naturalWidth / image.naturalHeight
  loaded.value++
}
const loaded = ref(0), failed = ref(false), attempt = ref(0)
function retry() { loaded.value = 0; failed.value = false; attempt.value++ }
watch(() => [props.before, props.after], () => { split.value = 50; retry() })
</script>
<template>
  <ComparisonWorkspace v-model="zoom" class="comparison" :class="{ 'comparison--tall': tall }" :label="`${beforeLabel} y ${afterLabel}`" :disabled="failed || loaded < 2">
    <ErrorState v-if="failed" title="No se pudo cargar la comparación" @retry="retry" />
    <template v-else>
      <div class="comparison__labels"><span>{{ beforeLabel }}</span><span>{{ afterLabel }}</span></div>
      <div ref="viewport" class="comparison__viewport" tabindex="0" :aria-label="`Desplazar comparación de ${beforeLabel} y ${afterLabel}`">
        <div :key="attempt" class="comparison__canvas" :class="{ 'is-loading': loaded < 2 }" :style="canvasStyle" :aria-busy="loaded < 2">
          <img class="comparison__after" :src="after" :alt="afterLabel === 'Escalado' ? 'Resultado escalado' : afterLabel" decoding="async" @load="loadedAfter" @error="failed = true" />
          <img class="comparison__before" :src="before" :alt="beforeLabel" decoding="async" @load="loaded++" @error="failed = true" />
          <div v-if="loaded < 2" class="comparison__loading"><Spinner :size="20" /> Cargando muestra…</div>
          <template v-else>
            <span class="comparison__divider" aria-hidden="true"><span><Icon class="comparison__left" name="chevron" :size="14" /><Icon class="comparison__right" name="chevron" :size="14" /></span></span>
            <input v-model="split" type="range" min="0" max="100" :aria-label="`Comparar ${beforeLabel} y ${afterLabel}`" :aria-valuetext="`${split}% ${beforeLabel.toLowerCase()}`" />
          </template>
        </div>
      </div>
      <p class="comparison__hint">Desliza la división o usa sus flechas del teclado. Con zoom, desplázate para inspeccionar ambas imágenes a la vez.</p>
    </template>
  </ComparisonWorkspace>
</template>
<style scoped>
.comparison { min-width: 0; --comparison-height: clamp(18rem, 36vh, 28rem); }
.comparison--tall { --comparison-height: clamp(24rem, 65vh, 50rem); }
.comparison__labels { display: flex; justify-content: space-between; gap: var(--s-3); margin-bottom: var(--s-2); color: var(--ink-soft); font-size: var(--fs-xs); overflow-wrap: anywhere; }
.comparison__viewport { height: var(--comparison-height); overflow: auto; border-radius: var(--r-md); background: var(--surface-2); }
.comparison__viewport:focus-visible, .comparison__canvas:focus-within { outline: 2px solid var(--azure); outline-offset: -2px; }
.comparison__canvas { margin-inline: auto; position: relative; overflow: hidden; height: calc(var(--comparison-height) * var(--zoom, 1)); }
.comparison__after { display: block; width: 100%; height: 100%; object-fit: contain; }
.comparison__before { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; clip-path: inset(0 calc(100% - var(--split)) 0 0); }
.comparison__canvas.is-loading { min-height: 12rem; }
.is-loading img { visibility: hidden; }
.comparison__loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: var(--s-2); color: var(--ink-soft); }
.comparison__divider { position: absolute; top: 0; bottom: 0; left: var(--split); width: 2px; background: var(--azure); pointer-events: none; }
.comparison__divider span { position: absolute; top: 50%; transform: translate(-50%, -50%); display: flex; align-items: center; justify-content: center; width: 2.5rem; height: 2.5rem; border-radius: var(--r-pill); background: var(--azure); color: var(--ink-on-accent); }
.comparison__left { transform: rotate(90deg); }
.comparison__right { transform: rotate(-90deg); }
.comparison__canvas input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: ew-resize; }
.comparison__hint { margin-top: var(--s-2); font-size: var(--fs-xs); line-height: 1.5; color: var(--ink-soft); }
</style>
