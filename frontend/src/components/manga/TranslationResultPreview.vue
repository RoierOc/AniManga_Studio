<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { api } from '@/lib/api'
import ImageComparison from '@/components/ui/ImageComparison.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
const props = defineProps({ title: String, chapter: String })
const pairs = ref([])
const page = ref(0)
const loading = ref(false)
const error = ref(false)
const reason = ref('')
let revision = 0
async function load() {
  const current = ++revision
  pairs.value = []; page.value = 0; error.value = false; loading.value = true
  try {
    const d = await api.get(`/api/transplant/result_preview?${new URLSearchParams({ title: props.title, chapter: props.chapter })}`)
    if (current !== revision) return
    if (!Array.isArray(d.pairs)) throw new Error('Invalid comparison')
    pairs.value = d.pairs; reason.value = d.reason
  } catch (_) { if (current === revision) error.value = true }
  finally { if (current === revision) loading.value = false }
}
watch(() => [props.title, props.chapter], load, { immediate: true })
onBeforeUnmount(() => { revision++ })
</script>
<template>
  <section class="translation-result" aria-label="Comparar traducción guardada">
    <Spinner v-if="loading" :size="20" />
    <ErrorState v-else-if="error" title="No se pudo cargar la traducción guardada" @retry="load" />
    <template v-else-if="pairs.length">
      <div class="translation-result__head"><h4>Original y traducción · Cap. {{ chapter }}</h4><Select v-model="page" :options="pairs.map((p, i) => ({ value: i, label: `Página ${i + 1}` }))" aria-label="Página a comparar" /></div>
      <ImageComparison tall :before="pairs[page].before" :after="pairs[page].after" before-label="Original" after-label="Traducción" />
    </template>
    <EmptyState v-else :title="reason === 'not_translated' ? 'Este capítulo aún no tiene traducción guardada' : 'No hay una copia original disponible para comparar'" hint="La comparación aparece cuando existen el arte conservado y el resultado del mismo capítulo." />
  </section>
</template>
<style scoped>
.translation-result { min-width: 0; padding: var(--s-3) 0; }
.translation-result__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); margin-bottom: var(--s-3); }
h4 { margin: 0; font-size: var(--fs-sm); color: var(--ink); }
</style>
