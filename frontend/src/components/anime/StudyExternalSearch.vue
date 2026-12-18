<script setup>
import { useLanguageStudyStore } from '@/stores/languageStudy'
import { useStudyExternalStore } from '@/stores/studyExternal'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
const study = useLanguageStudyStore()
const external = useStudyExternalStore()
const names = { jimaku: 'Jimaku', opensubtitles: 'OpenSubtitles' }
</script>

<template>
  <section class="study-search" aria-label="Buscar pistas de estudio" :aria-busy="external.searching || !!external.downloading">
    <button type="button" class="btn btn--accent study-search__find" :disabled="!study.ready || study.loading || external.searching || !!external.downloading"
            @click="external.search(external.searched)">
      <Spinner v-if="external.searching" size="1rem" /><Icon v-else name="search" :size="14" />
      {{ external.searching ? 'Buscando subtítulos…' : `Buscar subtítulos en ${study.language === 'ja' ? 'japonés' : 'inglés'}` }}
    </button>
    <ErrorState v-if="external.error" title="No se pudo preparar la pista" :detail="external.error" @retry="external.retry" />
    <template v-if="external.searched && !external.searching">
      <ul v-if="external.results.length" class="study-search__results" aria-label="Subtítulos encontrados">
        <li v-for="result in external.results" :key="result.id">
          <button type="button" :disabled="!!external.downloading" @click="external.download(result.id)">
            <span><span class="study-search__title">{{ result.title }}</span><span class="study-search__source">{{ names[result.source] || result.source }} · {{ result.language === 'ja' ? 'Japonés' : 'Inglés' }}</span></span>
            <Spinner v-if="external.downloading === result.id" size="1rem" /><Icon v-else name="download" :size="14" />
          </button>
        </li>
      </ul>
      <EmptyState v-else-if="!external.sources.some(s => s.status === 'error') && external.sources.some(s => s.status === 'empty')" title="Sin pistas disponibles" hint="Prueba otra fuente o vuelve a buscar más adelante." />
      <p v-for="source in external.sources.filter(s => s.status === 'error' || s.status === 'unconfigured')" :key="source.source" class="study-search__notice" role="status">
        {{ names[source.source] || source.source }}: {{ source.status === 'error' ? 'no pudo completar la búsqueda; puedes reintentar.' : 'falta la clave API en Ajustes.' }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.study-search { display: flex; flex-direction: column; gap: var(--s-2); }
.study-search button { color: var(--ink); border-radius: var(--r-sm); padding: var(--s-2); font-size: var(--fs-xs); min-height: 2.25rem; }
.study-search button:hover:not(:disabled) { background: var(--surface-2); }
.study-search button:disabled { opacity: .5; cursor: default; }
.study-search button:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.study-search__find { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); background: var(--azure-haze); border: 1px solid var(--line); }
.study-search__results { list-style: none; margin: 0; padding: 0; max-height: 13rem; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--line-2) transparent; }
.study-search__results li + li { border-top: 1px solid var(--line); }
.study-search__results button { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); width: 100%; text-align: left; }
.study-search__results button > span { min-width: 0; }
.study-search__title { display: block; overflow-wrap: anywhere; line-height: 1.4; }
.study-search__source, .study-search__notice { display: block; color: var(--ink-soft); font-size: var(--fs-2xs); line-height: 1.5; }
.study-search :deep(.empty-state) { min-height: 0; padding: var(--s-2); }
.study-search :deep(.errst__detail) { color: var(--ink-soft); }
</style>
