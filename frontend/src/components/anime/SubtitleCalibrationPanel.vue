<script setup>
import { computed, ref, watch, nextTick } from 'vue'
import { useSubtitleTimingStore } from '@/stores/subtitleTiming'
import { useAnimeStore } from '@/stores/anime'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'

const timing = useSubtitleTimingStore()
const anime = useAnimeStore()
const query = ref(''), root = ref(null)
const clock = value => {
  const n = Math.max(0, value || 0)
  return `${Math.floor(n / 60)}:${(n % 60).toFixed(1).padStart(4, '0')}`
}
const rows = computed(() => {
  if (query.value.trim()) return timing.segments.filter(s => s.text.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).slice(0, 40)
  const index = Math.max(0, timing.segments.findIndex(s => s.id === timing.selectedId))
  return timing.segments.slice(Math.max(0, index - 4), index + 7)
})
const first = computed(() => timing.segments.find(s => s.id === timing.anchors[0]?.segment_id))
watch(() => timing.visible, async value => { if (value) { query.value = ''; await nextTick(); root.value?.focus() } })
function select(row) { timing.selectedId = row.id }
function move(delta) {
  const index = timing.segments.findIndex(s => s.id === timing.selectedId)
  const row = timing.segments[index + delta]
  if (row) select(row)
}
function onKey(event) {
  if (event.key === 'Escape') { event.preventDefault(); if (!timing.saving) timing.cancel() }
}
</script>

<template>
  <aside v-if="timing.visible" ref="root" class="subcal" tabindex="-1" aria-label="Ajustar sincronización de subtítulos" @click.stop @dblclick.stop @wheel.stop @keydown.stop="onKey">
    <header class="subcal__header"><div><h2>Ajustar sincronización</h2><p>Solo este episodio y esta pista</p></div><button aria-label="Cerrar ajuste de sincronización" :disabled="timing.saving" @click="timing.cancel()"><Icon name="close" :size="18" /></button></header>
    <div v-if="timing.loading" class="subcal__loading" role="status"><Spinner size="1.25rem" /> Preparando frases…</div>
    <ErrorState v-else-if="!timing.segments.length && timing.error" title="No se pudo preparar el ajuste" :detail="timing.error" hint="Reintenta o elige otra pista de texto." @retry="timing.open()" />
    <EmptyState v-else-if="!timing.segments.length" title="No hay frases de diálogo" hint="Elige otra pista para calibrar sus tiempos." />
    <template v-else>
      <div class="subcal__body">
        <p class="subcal__hint">{{ timing.second ? 'Busca una frase más adelante y marca cuándo empieza a sonar.' : 'Elige una frase, escucha el diálogo y marca el instante en que empieza.' }}</p>
        <div v-if="first" class="subcal__reference"><span>Primera referencia · {{ clock(timing.anchors[0].video_time) }}</span><p>{{ first.text }}</p><button :disabled="timing.saving" @click="timing.editFirst()">Cambiar referencia</button></div>
        <div class="subcal__search"><label class="subcal__search-label" for="subcal-search">Buscar una frase de esta pista</label><input id="subcal-search" v-model="query" placeholder="Buscar una frase…" type="search" :disabled="timing.saving" /><button :disabled="timing.saving" @click="query = ''; timing.nearby()">Ir al momento actual</button></div>
        <ol class="subcal__phrases" aria-label="Frases de la pista">
          <li v-for="row in rows" :key="row.id"><button :aria-pressed="timing.selectedId === row.id" :disabled="timing.saving" @click="select(row)"><time>{{ clock(row.start) }}</time><span>{{ row.text }}</span><Icon v-if="timing.selectedId === row.id" name="check" :size="14" /></button></li>
        </ol>
        <p v-if="!rows.length" class="subcal__hint" role="status">No hay frases que coincidan con esa búsqueda.</p>
        <div class="subcal__navigation"><button aria-label="Frase anterior" :disabled="timing.saving || timing.selectedId === timing.segments[0]?.id" @click="move(-1)">Anterior</button><button aria-label="Frase siguiente" :disabled="timing.saving || timing.selectedId === timing.segments.at(-1)?.id" @click="move(1)">Siguiente</button></div>
        <div class="subcal__playback"><button :disabled="timing.saving || timing.marking || !timing.selected" @click="timing.replay()"><Icon name="play" :size="14" /> Escuchar frase</button><button :disabled="timing.saving" @click="anime.nativePause(!anime.nativePlayer?.paused)">{{ anime.nativePlayer?.paused ? 'Reanudar' : 'Pausar' }}</button><button aria-label="Retroceder una décima de segundo" :disabled="timing.saving" @click="timing.nudge(-.1)">−0,1 s</button><button aria-label="Avanzar una décima de segundo" :disabled="timing.saving" @click="timing.nudge(.1)">+0,1 s</button></div>
        <button class="subcal__mark" :disabled="timing.saving || timing.marking || !timing.selected" @click="timing.mark()"><Spinner v-if="timing.marking" size=".875rem" /> {{ timing.marking ? 'Confirmando instante…' : 'Esta frase empieza aquí · ' + clock(anime.nativePlayer?.pos) }}</button>
        <button v-if="timing.anchors.length === 1 && !timing.second" class="subcal__link" :disabled="timing.saving" @click="timing.addSecond()">¿Se desajusta con el tiempo? Añadir otra referencia</button>
        <div v-if="timing.second" class="subcal__reference"><span>{{ timing.anchors[1] ? `Segunda referencia · ${clock(timing.anchors[1].video_time)}` : 'Segunda referencia pendiente' }}</span><button :disabled="timing.saving" @click="timing.removeSecond()">Usar solo la primera</button></div>
        <p v-if="timing.anchors.length && !timing.candidate.error" class="subcal__result" role="status">Desfase {{ timing.candidate.timing.delay >= 0 ? '+' : '' }}{{ timing.candidate.timing.delay.toFixed(2) }} s<template v-if="timing.anchors.length === 2"> · Ritmo {{ timing.candidate.timing.speed.toFixed(5) }}×</template>{{ timing.previewing ? ' · Vista previa activa' : '' }}</p>
        <p v-if="timing.resetting" class="subcal__hint" role="status">Se guardarán los tiempos originales de la pista.</p>
        <p v-if="timing.candidate.error || timing.error" class="subcal__error" role="alert">{{ timing.candidate.error || timing.error }}</p>
        <details><summary>Sobre este ajuste</summary><p class="subcal__hint">Conserva el vídeo, la pista y su estilo. Dos referencias corrigen una deriva uniforme; si faltan escenas o los montajes son distintos, elige otra versión. El modo estudio mantiene su propia sincronización.</p><button class="subcal__link" :disabled="timing.saving" @click="timing.reset()">Quitar ajuste y volver al tiempo original</button></details>
      </div>
      <footer class="subcal__footer"><button :disabled="timing.saving" @click="timing.cancel()">Cancelar</button><button :disabled="!timing.canSave || (!timing.anchors.length && !timing.resetting) || (timing.second && timing.anchors.length < 2)" @click="timing.previewing ? timing.revertPreview() : timing.preview()">{{ timing.previewing ? 'Dejar de probar' : 'Probar ajuste' }}</button><button class="subcal__save" :disabled="!timing.canSave || (timing.second && timing.anchors.length < 2)" @click="timing.save()"><Spinner v-if="timing.saving" size=".875rem" /> {{ timing.saving ? 'Guardando…' : 'Guardar ajuste' }}</button></footer>
    </template>
  </aside>
</template>
<style scoped>
.subcal { position: absolute; z-index: 8; top: calc(var(--titlebar-h, 0rem) + var(--s-4)); bottom: 9rem; right: var(--s-4); width: min(30rem, calc(100vw - 2 * var(--s-4))); display: flex; flex-direction: column; overflow: hidden; color: var(--ink); background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-lg); box-shadow: 0 .75rem 2rem #0006; outline: none; }
.subcal__header { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--s-3); padding: var(--s-4); border-bottom: 1px solid var(--line); }
h2 { font-size: var(--fs-md); font-weight: 600; margin: 0; }
.subcal__header p, .subcal__hint { color: var(--ink-soft); font-size: var(--fs-xs); line-height: 1.6; margin: var(--s-2) 0; }
.subcal__body { overflow-y: auto; padding: var(--s-4); min-height: 0; }
button { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); font-size: var(--fs-xs); }
button:hover:not(:disabled) { background: var(--azure-haze); }
button:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
button:disabled { opacity: .45; cursor: not-allowed; }
.subcal__search-label { flex-basis: 100%; color: var(--ink-soft); font-size: var(--fs-xs); }
.subcal__search { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s-2); margin: var(--s-3) 0; }
input { flex: 1; min-width: 9rem; width: 100%; padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--ink); background: var(--surface); font: inherit; font-size: var(--fs-xs); }
.subcal__phrases { list-style: none; margin: 0; padding: 0; max-height: 13rem; overflow-y: auto; }
.subcal__phrases button { display: flex; width: 100%; text-align: left; justify-content: flex-start; background: transparent; align-items: flex-start; line-height: 1.5; }
.subcal__phrases button[aria-pressed="true"] { background: var(--azure-haze); color: var(--azure-bright); }
.subcal__phrases time { font-variant-numeric: tabular-nums; flex-shrink: 0; color: var(--ink-soft); min-width: 3.5rem; }
.subcal__phrases span { flex: 1; white-space: pre-line; overflow-wrap: anywhere; }
.subcal__navigation, .subcal__playback { display: flex; flex-wrap: wrap; gap: var(--s-2); margin-top: var(--s-3); }
.subcal__navigation { justify-content: flex-end; }
.subcal__mark { width: 100%; margin: var(--s-3) 0; background: var(--azure-haze); color: var(--azure-bright); font-weight: 600; font-variant-numeric: tabular-nums; }
.subcal__link { color: var(--azure-bright); background: transparent; text-align: left; justify-content: flex-start; padding-inline: 0; line-height: 1.5; }
.subcal__reference { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-2); padding: var(--s-3) 0; border-bottom: 1px solid var(--line); font-size: var(--fs-xs); }
.subcal__reference span { color: var(--ink-soft); }
.subcal__reference p { flex-basis: 100%; line-height: 1.5; overflow-wrap: anywhere; margin: 0; }
.subcal__result { font-size: var(--fs-xs); font-variant-numeric: tabular-nums; color: var(--azure-bright); line-height: 1.5; }
.subcal__error { color: var(--coral); font-size: var(--fs-xs); line-height: 1.5; }
summary { cursor: pointer; font-size: var(--fs-xs); color: var(--ink-soft); margin-top: var(--s-3); }
.subcal__footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--s-2); padding: var(--s-3); border-top: 1px solid var(--line); }
.subcal__save { background: var(--azure); color: var(--ink-on-accent); }
.subcal__loading { display: flex; gap: var(--s-2); padding: var(--s-5); font-size: var(--fs-xs); }
@media (max-height: 650px) { .subcal { bottom: var(--s-3); } }
</style>
