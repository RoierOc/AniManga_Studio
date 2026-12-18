<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useStudyDictionaryStore } from '@/stores/studyDictionary'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
const props = defineProps({ anchor: { type: Object, default: null } })
const emit = defineEmits(['close'])
const dictionary = useStudyDictionaryStore()
const spanish = computed(() => dictionary.entries.some(entry => entry.senses.some(sense => sense.language === 'es')))
const popup = ref(null), placement = ref({ visibility: 'hidden' })
let observer
function position() {
  const node = popup.value
  if (!node || !props.anchor?.isConnected) return
  const word = props.anchor.getBoundingClientRect()
  const bounds = props.anchor.closest('.study-reading')?.getBoundingClientRect()
  const gap = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const right = Math.min(window.innerWidth - gap, bounds?.right || window.innerWidth - gap)
  const left = Math.max(gap, bounds?.left || gap)
  const width = Math.max(1, Math.min(28 * gap, right - left))
  const topBoundary = Math.max(gap, parseFloat(getComputedStyle(props.anchor.closest('.study-reading') || node).getPropertyValue('--study-top')) || gap)
  const maxHeight = Math.max(gap, Math.min(window.innerHeight * .65, word.top - topBoundary - gap))
  const height = Math.min(node.getBoundingClientRect().height || maxHeight, maxHeight)
  placement.value = { left: `${Math.max(left, Math.min(word.left + word.width / 2 - width / 2, right - width))}px`, top: `${Math.max(topBoundary, word.top - height - gap)}px`, width: `${width}px`, maxHeight: `${maxHeight}px`, visibility: 'visible' }
}
function close() { emit('close'); nextTick(() => props.anchor?.focus()) }
watch(() => [props.anchor, dictionary.entries, dictionary.error], () => nextTick(position))
onMounted(async () => {
  await nextTick(); position(); popup.value?.focus()
  window.addEventListener('resize', position)
  if (typeof ResizeObserver !== 'undefined') { observer = new ResizeObserver(position); observer.observe(popup.value) }
})
onUnmounted(() => { observer?.disconnect(); window.removeEventListener('resize', position) })
</script>

<template>
  <Teleport to="body">
    <section ref="popup" class="study-word" :style="placement" role="dialog" tabindex="-1" aria-label="Significado de la palabra" :aria-busy="dictionary.loading" @click.stop @dblclick.stop @wheel.stop @keydown.stop @keydown.esc.prevent="close">
      <header><span lang="ja">{{ dictionary.selected?.token.text }}</span><button type="button" aria-label="Cerrar significado" @click="close">Cerrar</button></header>
      <p v-if="dictionary.selected?.token.reading" class="study-word__reading" lang="ja">{{ dictionary.selected.token.reading }}</p>
      <p v-if="dictionary.selected?.token.lemma && dictionary.selected.token.lemma !== dictionary.selected.token.text" class="study-word__lemma">Forma de diccionario: <span lang="ja">{{ dictionary.selected.token.lemma }}</span></p>
      <p v-if="dictionary.loading" class="study-word__loading" role="status"><Spinner size="1rem" /> Consultando…</p>
      <ErrorState v-else-if="dictionary.error" title="No se pudo consultar" :detail="dictionary.error" @retry="dictionary.inspect(dictionary.selected.text, dictionary.selected.index, dictionary.selected.token, dictionary.selected.segmentId, true)" />
      <template v-else-if="dictionary.entries.length">
        <article v-for="(entry, i) in dictionary.entries" :key="i">
          <p class="study-word__entry" lang="ja">{{ entry.headword }} · {{ entry.reading }}</p>
          <ol><li v-for="(sense, j) in entry.senses" :key="j" :lang="sense.language">{{ sense.glosses.join('; ') }}</li></ol>
        </article>
        <p class="study-word__notice">Definiciones en {{ spanish ? 'español' : 'inglés' }} · Puede haber varias acepciones.</p>
      </template>
      <p v-else role="status">No hay una entrada disponible para esta palabra.</p>
      <a v-if="spanish" href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">HISPADIC · Abel Camarena Bernabeu · CC BY-SA 3.0</a>
      <a v-else href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noopener noreferrer">JMdict · EDRDG · CC BY-SA 4.0</a>
    </section>
  </Teleport>
</template>

<style scoped>
.study-word { position: fixed; z-index: calc(var(--z-titlebar, 1000) + 2); overflow-y: auto; pointer-events: auto; padding: var(--s-4); color: var(--ink); background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r-md); font-family: var(--font-body); font-size: var(--fs-sm); line-height: 1.5; text-shadow: none; -webkit-text-stroke: 0; scrollbar-width: thin; scrollbar-color: var(--line-2) var(--surface); }
.study-word header { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); font-size: var(--fs-lg); font-weight: 600; }
.study-word header button { color: var(--ink-soft); background: transparent; font-size: var(--fs-xs); padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); }
.study-word header button:hover { color: var(--ink); background: var(--surface-2); }
.study-word :is(button, a):focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-word:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-word__reading { color: var(--azure-bright); font-size: var(--fs-md); }
.study-word__lemma, .study-word__notice { color: var(--ink-soft); font-size: var(--fs-xs); }
.study-word article { margin-block: var(--s-3); }
.study-word__entry { font-weight: 600; }
.study-word ol { margin-top: var(--s-1); padding-left: var(--s-4); }
.study-word li + li { margin-top: var(--s-1); }
.study-word__loading { display: flex; align-items: center; gap: var(--s-2); }
.study-word a { display: inline-block; margin-top: var(--s-2); color: var(--azure-bright); font-size: var(--fs-2xs); text-underline-offset: .2em; }
.study-word ::selection { background: var(--azure-haze); color: var(--ink); }
.study-word :deep(.empty-state) { min-height: 0; padding: var(--s-2); }
</style>
