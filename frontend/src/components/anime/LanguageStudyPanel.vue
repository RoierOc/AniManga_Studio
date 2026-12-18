<script setup>
import { lazyView } from '@/lib/lazyView'
import { computed, ref, watch } from 'vue'
import { useLanguageStudyStore, studyLanguage } from '@/stores/languageStudy'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Icon from '@/components/ui/Icon.vue'
import StudyExternalSearch from './StudyExternalSearch.vue'
const StudyDictionarySetup = lazyView(() => import('./StudyDictionarySetup.vue'))

const study = useLanguageStudyStore()
defineEmits(['close', 'stop', 'interact'])
const names = { en: 'Inglés', ja: 'Japonés', es: 'Español' }
function label(track) {
  const language = names[studyLanguage(track.language)] || (track.language ? `Idioma: ${track.language}` : 'Idioma desconocido')
  return `${language}${track.title ? ` · ${track.title}` : ''} · ${track.source === 'sidecar' ? 'Externa' : 'Incrustada'}${track.forced ? ' · Forzada' : ''}`
}
const primaryOptions = computed(() => study.tracks.filter(t => t.text_supported).map(t => ({ value: t.id, label: label(t) })))
const secondaryOptions = computed(() => [{ value: '', label: 'Sin ayuda en español' }, ...study.tracks.filter(t => t.text_supported && studyLanguage(t.language) === 'es').map(t => ({ value: t.id, label: label(t) }))])
const primary = computed(() => study.tracks.find(t => t.id === study.primaryId))
const mismatch = computed(() => primary.value && studyLanguage(primary.value.language) !== study.language)
const limit = ref(100)
watch(() => study.primaryId, () => { limit.value = 100 })
const visibleSegments = computed(() => study.segments.slice(0, limit.value))
const currentIds = computed(() => new Set(study.currentSegments.map(s => s.id)))
const disabled = computed(() => study.loading || study.segmentsLoading || !!study.error || !study.ready)
function move(delta) {
  const segment = study.segments[study.selectedIndex + delta]
  if (segment) study.playPhrase(segment.id)
}
function time(value) {
  const s = Math.max(0, Math.floor(value))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
</script>

<template>
  <aside class="study-panel" aria-label="Modo estudio" @click.stop @wheel.stop @keydown.stop
         @pointermove="$emit('interact')" @focusin="$emit('interact')">
    <header class="study-panel__head">
      <h3>Modo estudio</h3>
      <button type="button" aria-label="Ocultar ajustes de estudio" data-tip="Ocultar ajustes; el modo estudio sigue activo" @click="$emit('close')"><Icon name="close" :size="16" /></button>
    </header>
    <div class="study-panel__settings">
      <div class="study-panel__field">
        <span>Idioma de estudio</span>
        <Select :model-value="study.language" :options="[{ value: 'en', label: 'Inglés' }, { value: 'ja', label: 'Japonés' }]"
                aria-label="Idioma de estudio" block @update:model-value="study.setLanguage" />
      </div>
      <div class="study-panel__field">
        <span>Pista principal</span>
        <Select :model-value="study.primaryId" :options="primaryOptions" placeholder="Elige una pista textual"
                aria-label="Pista principal" block :disabled="study.loading || !study.ready"
                @update:model-value="study.selectTrack($event, 'primary')" />
      </div>
      <p v-if="mismatch" class="study-panel__hint">Esta pista declara {{ names[studyLanguage(primary.language)] || primary.language || 'Idioma desconocido' }}; elegir un idioma de estudio no garantiza el idioma de la pista.</p>
      <p v-if="primary?.forced" class="study-panel__hint">Forzada: puede contener sólo carteles o fragmentos. Selecciona una pista de diálogo si está disponible.</p>
      <p v-if="study.tracks.some(t => !t.text_supported)" class="study-panel__hint">Las pistas de imagen no permiten extraer frases en este piloto.</p>
      <StudyExternalSearch />
      <StudyDictionarySetup v-if="study.language === 'ja'" />
      <div class="study-panel__field">
        <span>Ayuda en español</span>
        <Select :model-value="study.secondaryId" :options="secondaryOptions" aria-label="Pista de ayuda en español" block
                :disabled="study.loading || !study.ready || !study.primaryId"
                @update:model-value="study.selectTrack($event, 'secondary')" />
        <Select :model-value="study.supportMode" :options="[{ value: 'always', label: 'Siempre visible' }, { value: 'on-demand', label: 'Bajo demanda' }]"
                aria-label="Visibilidad de ayuda en español" block :disabled="!study.secondaryId"
                @update:model-value="study.setSupportMode" />
        <button v-if="study.secondaryId && study.supportMode === 'on-demand'" type="button" class="study-panel__help"
                :aria-pressed="study.supportVisible"
                :aria-label="study.supportVisible ? 'Ocultar ayuda en español' : 'Mostrar ayuda en español'"
                data-tip="Mostrar u ocultar la pista española" @click="study.toggleSupport">
          {{ study.supportVisible ? 'Ocultar ayuda' : 'Mostrar ayuda' }}
        </button>
      </div>
      <div v-if="study.supportLoading" class="study-panel__hint" role="status"><Spinner size="1rem" /> Preparando ayuda en español…</div>
      <ErrorState v-else-if="study.supportError" title="No se pudo preparar la ayuda" :detail="study.supportError" @retry="study.retrySupport" />
      <p v-else-if="study.secondaryId && !study.secondarySegments.length" class="study-panel__hint" role="status">La pista española no contiene frases de diálogo.</p>
      <div v-for="size in [{ role: 'primary', label: 'principal', scale: study.primaryScale }, { role: 'secondary', label: 'español', scale: study.secondaryScale }]" :key="size.role" class="study-panel__size">
        <span>Tamaño {{ size.label }}</span>
        <button type="button" :aria-label="`Reducir tamaño ${size.label}`" :disabled="size.scale <= .5" @click="study.setTextScale(size.role, size.scale - .1)">−</button>
        <output aria-live="polite">{{ Math.round(size.scale * 100) }}%</output>
        <button type="button" :aria-label="`Aumentar tamaño ${size.label}`" :disabled="size.scale >= 2" @click="study.setTextScale(size.role, size.scale + .1)">+</button>
      </div>
      <details class="study-panel__sync">
        <summary>Sincronización por pista</summary>
        <label>Principal (s)<input type="number" step="0.1" min="-300" max="300" :value="study.primaryDelay" :disabled="!study.primaryId"
                                   aria-label="Desfase de pista principal en segundos" @change="study.setDelay('primary', Number($event.target.value))" /></label>
        <label>Español (s)<input type="number" step="0.1" min="-300" max="300" :value="study.secondaryDelay" :disabled="!study.secondaryId"
                                 aria-label="Desfase de ayuda en español en segundos" @change="study.setDelay('secondary', Number($event.target.value))" /></label>
        <p class="study-panel__hint">Un desfase no corrige versiones con cortes diferentes. Elige otra pista si no coincide.</p>
      </details>
    </div>
    <div class="study-panel__actions">
      <button type="button" aria-label="Desactivar modo estudio" data-tip="Volver a subtítulos normales de mpv" @click="$emit('stop')">Desactivar modo estudio</button>
      <div class="study-panel__navigation">
        <button type="button" aria-label="Frase anterior" data-tip="Frase anterior" :disabled="disabled || study.selectedIndex <= 0" @click="move(-1)"><Icon name="chevron" :size="16" /> Anterior</button>
        <button type="button" aria-label="Repetir frase" data-tip="Repetir frase seleccionada" :disabled="disabled || study.selectedIndex < 0" @click="study.playPhrase(study.selectedSegmentId)"><Icon name="play" :size="16" /> Repetir</button>
        <button type="button" aria-label="Frase siguiente" data-tip="Frase siguiente" :disabled="disabled || !study.segments.length || study.selectedIndex >= study.segments.length - 1" @click="move(1)">Siguiente <Icon name="chevron" :size="16" class="study-panel__next" /></button>
      </div>
      <label class="study-panel__pause"><input type="checkbox" :checked="study.pauseAtEnd" @change="study.setPauseAtEnd($event.target.checked)" /> Pausar al final de la frase</label>
      <button v-if="study.phrasePlaying" type="button" data-tip="Cancelar el límite de la frase" @click="study.cancelPhrase">Cancelar repetición</button>
    </div>
    <div class="study-panel__phrases" :aria-busy="study.loading || study.segmentsLoading">
      <div v-if="study.loading || study.segmentsLoading" class="study-panel__loading" role="status"><Spinner size="1.25rem" /> {{ study.segmentsLoading ? 'Extrayendo frases…' : 'Cargando pistas…' }}</div>
      <ErrorState v-else-if="study.error" title="No se pudo preparar el estudio" :detail="study.error" hint="Reintenta o selecciona otra pista." @retry="study.retry" />
      <EmptyState v-else-if="!primaryOptions.length" title="No hay pistas textuales" hint="Este episodio no tiene subtítulos de texto disponibles para estudiar." />
      <EmptyState v-else-if="!study.primaryId" title="Elige una pista principal" hint="Las frases se extraen sólo de la pista que selecciones." />
      <EmptyState v-else-if="!study.segments.length" title="No hay frases" hint="La pista elegida no contiene frases de diálogo extraíbles." />
      <ol v-else aria-label="Frases de la pista principal">
        <li v-for="segment in visibleSegments" :key="segment.id">
          <button type="button" :data-segment="segment.id" :aria-pressed="study.selectedSegmentId === segment.id"
                  :class="{ 'is-selected': study.selectedSegmentId === segment.id, 'is-current': currentIds.has(segment.id) }" @click="study.playPhrase(segment.id)">
            <span class="study-panel__time">{{ time(segment.start + study.primaryDelay) }} – {{ time(segment.end + study.primaryDelay) }}</span>
            <span class="study-panel__text">{{ segment.text }}</span>
          </button>
        </li>
        <li v-if="limit < study.segments.length"><button type="button" @click="limit += 100">Mostrar más frases</button></li>
      </ol>
    </div>
  </aside>
</template>

<style scoped>
.study-panel { position: absolute; top: var(--study-top, 4rem); right: 0; bottom: var(--study-bottom, 8rem); width: min(27rem, 90vw); z-index: 6; display: flex; flex-direction: column; background: var(--surface); color: var(--ink); border-left: 1px solid var(--line); }
.study-panel__head { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
.study-panel__head h3 { font-size: var(--fs-md); font-weight: 600; }
.study-panel button { color: var(--ink); border-radius: var(--r-sm); padding: var(--s-2); font-size: var(--fs-xs); }
.study-panel button:hover:not(:disabled) { background: var(--surface-2); }
.study-panel button:disabled { opacity: .5; cursor: default; }
.study-panel :is(button, input, summary):focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-panel__settings { display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-3) var(--s-4); max-height: 50%; overflow-y: auto; flex-shrink: 0; }
.study-panel__field { display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-xs); }
.study-panel__hint { color: var(--ink-soft); font-size: var(--fs-xs); line-height: 1.5; }
.study-panel__help { align-self: flex-start; background: var(--azure-haze); }
.study-panel__size { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); }
.study-panel__size span { margin-right: auto; }
.study-panel__size button { width: 2rem; border: 1px solid var(--line); }
.study-panel__size output { width: 3rem; text-align: center; font-variant-numeric: tabular-nums; }
.study-panel__sync { font-size: var(--fs-xs); }
.study-panel__sync summary { cursor: pointer; padding-block: var(--s-2); }
.study-panel__sync label { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); margin-bottom: var(--s-2); }
.study-panel__sync input { width: 6rem; color: var(--ink); background: var(--surface-2); border: 1px solid var(--line-2); border-radius: var(--r-sm); padding: var(--s-2); font-variant-numeric: tabular-nums; }
.study-panel__actions { padding: var(--s-2) var(--s-4); border-block: 1px solid var(--line); display: flex; flex-direction: column; gap: var(--s-2); }
.study-panel__navigation { display: flex; justify-content: space-between; gap: var(--s-1); }
.study-panel__navigation button { display: inline-flex; align-items: center; gap: var(--s-1); }
.study-panel__next { transform: rotate(180deg); }
.study-panel__pause { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-xs); }
.study-panel__pause input { accent-color: var(--azure); }
.study-panel__phrases { min-height: 0; flex: 1; overflow-y: auto; padding: var(--s-2); }
.study-panel__phrases :deep(.empty-state) { min-height: 0; padding: var(--s-4) var(--s-2); }
.study-panel__phrases :deep(.errst__detail) { color: var(--ink-soft); }
.study-panel__phrases ol { list-style: none; padding: 0; margin: 0; }
.study-panel__phrases li + li { margin-top: var(--s-1); }
.study-panel__phrases button { display: flex; flex-direction: column; gap: var(--s-1); width: 100%; padding: var(--s-3); text-align: left; }
.study-panel__phrases button.is-selected { background: var(--azure-haze); }
.study-panel__phrases button.is-current .study-panel__time { color: var(--azure-bright); }
.study-panel__time { color: var(--ink-soft); font-size: var(--fs-2xs); font-variant-numeric: tabular-nums; }
.study-panel__text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: var(--fs-sm); line-height: 1.5; }
.study-panel__loading { display: flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-4); font-size: var(--fs-sm); }
.study-panel :is(.study-panel__settings, .study-panel__phrases) { scrollbar-width: thin; scrollbar-color: var(--line-2) var(--surface); }
.study-panel ::selection { background: var(--azure-haze); color: var(--ink); }
/* Select teletransporta su menú al body: debe quedar sobre el overlay nativo. */
:global(html.native-video .usel__menu) { z-index: calc(var(--z-titlebar) + 1); }
</style>
