<script setup>
import { onMounted, onUnmounted, watch } from 'vue'
import { useStudyDictionaryStore } from '@/stores/studyDictionary'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
const dictionary = useStudyDictionaryStore()
let timer
watch(() => dictionary.status.preparing, value => {
  clearInterval(timer)
  if (value) timer = setInterval(() => dictionary.loadStatus(true), 1500)
}, { immediate: true })
onMounted(() => dictionary.loadStatus())
onUnmounted(() => clearInterval(timer))
const megabytes = bytes => (bytes / 1024 / 1024).toFixed(1)
</script>

<template>
  <section class="study-dictionary" aria-label="Diccionario japonés">
    <div class="study-dictionary__row">
      <span>Diccionario japonés</span>
      <button type="button" :disabled="dictionary.checking || dictionary.status.preparing" @click="dictionary.prepare()">
        {{ dictionary.status.ready ? 'Actualizar diccionario' : 'Preparar diccionario' }}
      </button>
    </div>
    <p v-if="dictionary.status.preparing" role="status"><Spinner size="1rem" /> {{ dictionary.status.stage }}
      <span v-if="dictionary.status.total"> · {{ megabytes(dictionary.status.downloaded || 0) }} / {{ megabytes(dictionary.status.total) }} MB</span>
    </p>
    <p v-else-if="dictionary.status.ready">{{ dictionary.status.languages?.includes('es') ? 'Definiciones en español con respaldo inglés, sin conexión.' : 'Definiciones en inglés sin conexión. Actualiza para añadir español.' }}</p>
    <p v-else>Prepara los datos una vez para consultar palabras sin conexión. El motor requiere requirements-study.txt; después se descargan los diccionarios español e inglés.</p>
    <ErrorState v-if="dictionary.setupError" title="Diccionario no disponible" :detail="dictionary.setupError" @retry="dictionary.retrySetup" />
    <p v-if="dictionary.status.installed_at">Actualizado: {{ new Date(dictionary.status.installed_at * 1000).toLocaleDateString('es') }}.</p>
    <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noopener noreferrer">JMdict · EDRDG · CC BY-SA 4.0</a>
    <a v-if="dictionary.status.languages?.includes('es')" href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">HISPADIC · Abel Camarena Bernabeu · CC BY-SA 3.0</a>
  </section>
</template>

<style scoped>
.study-dictionary { display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-xs); }
.study-dictionary__row { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); }
.study-dictionary button { padding: var(--s-2); color: var(--ink); background: var(--azure-haze); border-radius: var(--r-sm); }
.study-dictionary button:hover:not(:disabled) { background: var(--surface-2); }
.study-dictionary button:disabled { opacity: .5; }
.study-dictionary :is(button, a):focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-dictionary p { color: var(--ink-soft); line-height: 1.5; }
.study-dictionary a { color: var(--azure-bright); text-underline-offset: .2em; }
.study-dictionary :deep(.empty-state) { padding: var(--s-2); min-height: 0; }
</style>
