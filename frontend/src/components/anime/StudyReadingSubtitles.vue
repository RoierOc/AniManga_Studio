<script setup>
import { computed, ref, shallowRef, watch, useId } from 'vue'
import { useLanguageStudyStore } from '@/stores/languageStudy'
import { useAnimeStore } from '@/stores/anime'
import { studySubtitleStyle } from '@/lib/studySubtitleStyle'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import StudySupportSubtitles from './StudySupportSubtitles.vue'
import StudyJapanesePhrase from './StudyJapanesePhrase.vue'
import StudyWordPopup from './StudyWordPopup.vue'
import { useStudyDictionaryStore } from '@/stores/studyDictionary'

const study = useLanguageStudyStore()
const dictionary = useStudyDictionaryStore()
const wordAnchor = shallowRef(null), consultation = ref('phrase')
const anime = useAnimeStore()
const subtitleStyle = (segment, help = false) => studySubtitleStyle(segment, anime.nativeSubStyle, help ? study.secondaryScale : study.primaryScale)
const helpId = useId()
const returnPhrase = ref(null)
const inspection = computed(() => study.active ? study.inspectedSegment : null)
// Conservar el botón inspeccionado permite devolverle el foco aunque avance el reloj.
const reading = computed(() => {
  const segments = study.currentReadingSegments || []
  const frozen = inspection.value || returnPhrase.value
  return frozen && !segments.some(s => s.id === frozen.id)
    ? [...segments, frozen] : segments
})
const support = computed(() => study.currentSupportSegments || [])
const inspectedSupport = computed(() => study.inspectedSupportSegments || [])
function inspect(segment) {
  const wasPhrase = consultation.value === 'phrase'
  dictionary.dismiss(); consultation.value = 'phrase'
  if (wasPhrase && inspection.value?.id === segment.id) { study.dismissInspection(); return }
  study.inspectPhrase(segment.id)
  returnPhrase.value = study.inspectedSegment
}
function inspectWord(segment, word) {
  if (dictionary.selected?.segmentId === segment.id && dictionary.selected.index === word.index) { closeWord(); return }
  consultation.value = 'word'; wordAnchor.value = word.anchor
  study.inspectPhrase(segment.id)
  returnPhrase.value = study.inspectedSegment
  dictionary.inspect(segment.text, word.index, word.token, segment.id)
}
function closeWord() { dictionary.dismiss(); study.dismissInspection() }
function keydown(event) {
  if (event.key === 'Escape' && dictionary.selected) { event.preventDefault(); closeWord(); return }
  if (event.key === 'Escape' && inspection.value) {
    event.preventDefault()
    study.dismissInspection()
  }
}
watch(() => study.currentReadingSegments, () => {
  if (!inspection.value) returnPhrase.value = null
})
</script>

<template>
  <div v-if="study.active && (reading.length || support.length || inspection)" class="study-reading"
       @click.stop @dblclick.stop @wheel.stop @keydown.stop="keydown">
    <StudyWordPopup v-if="dictionary.selected" :anchor="wordAnchor" @close="closeWord" />
    <section v-if="inspection && consultation === 'phrase'" :id="helpId" class="study-reading__popup" role="dialog" aria-label="Traducción en español"
             :aria-busy="!!study.supportLoading">
      <div class="study-reading__body">
        <p v-if="!study.secondaryId" class="study-reading__status" role="status">No hay una pista de ayuda en español configurada. Puedes elegirla en Modo estudio.</p>
        <div v-else-if="study.supportLoading" class="study-reading__status study-reading__loading" role="status">
          <Spinner size="1rem" /> Preparando ayuda en español…
        </div>
        <ErrorState v-else-if="study.supportError" title="No se pudo preparar la ayuda" :detail="study.supportError"
                    hint="Reintenta o selecciona otra pista española en Modo estudio." @retry="study.retrySupport()" />
        <div v-else-if="inspectedSupport.length" class="study-reading__translation" lang="es">
          <p v-for="segment in inspectedSupport" :key="segment.id" :style="subtitleStyle(segment, true)">{{ segment.text }}</p>
        </div>
        <p v-else class="study-reading__status" role="status">No hay subtítulos en español que coincidan con este intervalo. Comprueba la pista y sus desfases en Modo estudio.</p>
      </div>
    </section>
    <div v-if="reading.length" class="study-reading__phrases" :lang="study.language" role="group" aria-label="Frases para estudiar">
      <template v-for="segment in reading" :key="segment.id">
      <StudyJapanesePhrase v-if="study.language === 'ja'" :segment="segment" class="study-reading__phrase" :style="subtitleStyle(segment)" :data-segment="segment.id" @phrase="inspect(segment)" @word="inspectWord(segment, $event)" />
      <button v-else type="button" class="study-reading__phrase"
              :style="subtitleStyle(segment)"
              :data-segment="segment.id" :aria-pressed="inspection?.id === segment.id"
              :aria-controls="inspection?.id === segment.id ? helpId : undefined"
              @click="inspect(segment)">{{ segment.text }}</button>
      </template>
    </div>
    <StudySupportSubtitles v-if="support.length && !inspection" :segments="support" style="position: static; order: 3" />
  </div>
</template>

<style scoped>
.study-reading {
  position: absolute;
  bottom: calc(var(--study-bottom, 0rem) + var(--s-3));
  right: calc(var(--study-panel-space, 0rem) + var(--s-4));
  left: var(--s-4);
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--s-2);
  pointer-events: none;
  color: #fff;
  font-family: var(--font-body);
  text-shadow: -.0625rem -.0625rem .0625rem #000, .0625rem .0625rem .0625rem #000, 0 .125rem .1875rem #000;
}
.study-reading > * { pointer-events: auto; min-width: 0; max-width: 100%; }
.study-reading__phrases {
  order: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--s-1);
  flex-shrink: 0;
}
.study-reading__phrase {
  max-width: 100%;
  padding: var(--s-1) var(--s-3);
  background: transparent;
  border: none;
  color: inherit;
  font-family: inherit;
  font-weight: 500;
  text-shadow: inherit;
  font-size: clamp(1.25rem, 2vw, 2rem);
  line-height: 1.4;
  text-align: center;
}
.study-reading__phrase:lang(ja) { font-family: var(--font-jp); }
.study-reading :is(button, [tabindex]):focus-visible { outline: 2px solid var(--azure); outline-offset: -2px; }
.study-reading__popup {
  order: 2;
  width: min(60ch, 100%);
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  text-align: center;
}
.study-reading__body { padding: var(--s-1) var(--s-2); font-size: var(--fs-md); line-height: 1.5; }
.study-reading__body p { margin: 0; }
.study-reading__loading { display: flex; align-items: center; justify-content: center; gap: var(--s-2); }
.study-reading__translation p + p { margin-top: var(--s-2); }
.study-reading__phrase, .study-reading__body { white-space: pre-wrap; overflow-wrap: anywhere; }
.study-reading ::selection { background: var(--azure-haze); color: var(--ink); }
.study-reading__body :deep(.empty-state) { min-height: 0; padding: var(--s-2); white-space: normal; }
.study-reading__body :deep(.errst__detail) { color: inherit; }
</style>
