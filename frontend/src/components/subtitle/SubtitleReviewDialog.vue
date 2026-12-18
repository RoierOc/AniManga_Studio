<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { useModal } from '@/lib/useModal'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
const props = defineProps({ job: String })
const emit = defineEmits(['close', 'activated'])
const box = ref(null), data = ref(null), error = ref(''), loading = ref(false), busy = ref(false)
const selected = ref('0'), page = ref(0)
useModal(() => !!props.job, () => emit('close'), box)
let revision = 0
async function load() {
  const current = ++revision
  loading.value = true; error.value = ''; data.value = null; page.value = 0
  try { const result = await api.get(`/api/subtitle/review/${encodeURIComponent(props.job)}`); if (current === revision) { data.value = result; selected.value = '0' } }
  catch(e) { if(current === revision) error.value=e.message }
  finally { if(current === revision) loading.value=false }
}
watch(() => props.job, job => { if(job) load(); else revision++ }, { immediate:true })
watch(selected, () => { page.value=0 })
const version = computed(() => data.value?.versions.find(v => v.id === selected.value))
const timeKey = row => `${row.start}|${row.end}`
const sourceByTime = computed(() => {
  const index = new Map()
  for (const row of data.value?.source || []) {
    const key = timeKey(row)
    index.set(key, index.has(key) ? null : row.text)
  }
  return index
})
const pages = computed(() => Math.ceil((version.value?.rows?.length || 0) / 30))
const rows = computed(() => {
  const start = page.value * 30
  return (version.value?.rows || []).slice(start, start + 30).map((row, i) => ({
    ...row,
    source: selected.value === '0' ? data.value.source[start + i]?.text
      : sourceByTime.value.get(timeKey(row)) ?? 'Sin correspondencia temporal exacta',
  }))
})
async function activate() {
  if(busy.value) return
  const job = props.job, target = selected.value
  busy.value=true; error.value=''
  try { const result=await api.post(`/api/subtitle/review/${encodeURIComponent(job)}/activate`,{version:target}); if(props.job === job) { data.value.active=result.active; emit('activated', result.active) } }
  catch(e) { if(props.job === job) error.value=e.message }
  finally { busy.value=false }
}
</script>
<template>
  <Teleport to="body"><div v-if="job" class="review-overlay" @click.self="$emit('close')"><section ref="box" class="review" role="dialog" aria-modal="true" aria-label="Revisar subtítulos">
    <header><div><h2>Revisar subtítulos</h2><p>Compara el texto y sus tiempos antes de elegir una versión. Las versiones guardadas se conservan.</p></div><button aria-label="Cerrar revisión" @click="$emit('close')"><Icon name="close" :size="18" /></button></header>
    <Spinner v-if="loading" :size="24" />
    <ErrorState v-else-if="!data && error" title="No se pudo abrir la revisión" :detail="error" @retry="load" />
    <template v-else-if="data">
      <div class="review-tools"><Select v-model="selected" :options="data.versions.map(v=>({value:v.id,label:v.label}))" aria-label="Versión de subtítulos" /><span>{{ data.active === selected ? 'Versión activa' : 'Versión guardada · no activa' }}</span><button :disabled="busy || data.active === selected" @click="activate">{{ busy ? 'Activando…' : 'Usar esta versión' }}</button></div>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="review-lines"><article v-for="(row,i) in rows" :key="page*30+i"><time>{{ row.start }} → {{ row.end }}</time><p class="review-source">{{ row.source }}</p><p>{{ row.text }}</p></article></div>
      <footer><button :disabled="page===0" @click="page--">Anterior</button><span>Página {{ page+1 }} de {{ pages || 1 }}</span><button :disabled="page+1>=pages" @click="page++">Siguiente</button></footer>
    </template>
  </section></div></Teleport>
</template>
<style scoped>
.review-overlay { position: fixed; inset: 0; z-index: calc(var(--z-modal) + 5); display: grid; place-items: center; padding: var(--s-4); background: rgba(7,10,18,.8); }
.review { width: min(60rem,100%); max-height: 88vh; display: flex; flex-direction: column; gap: var(--s-3); padding: var(--s-5); background: var(--surface); border-radius: var(--r-md); color: var(--ink); min-height: 0; }
header, footer, .review-tools { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; }
header { align-items: start; flex-wrap: nowrap; } h2 { font-size: var(--fs-lg); margin: 0; } header p { color: var(--ink-soft); font-size: var(--fs-xs); line-height: 1.6; margin-top: var(--s-2); }
.review-lines { overflow: auto; min-height: 0; } article { padding: var(--s-3) 0; border-bottom: 1px solid var(--line); } article p { white-space: pre-wrap; line-height: 1.6; font-size: var(--fs-sm); }
time, .review-source, .review-tools span, footer span { color: var(--ink-soft); font-size: var(--fs-xs); } time { font-variant-numeric: tabular-nums; }
button { padding: var(--s-2) var(--s-3); border: 1px solid var(--line); border-radius: var(--r-sm); color: var(--azure-bright); font-size: var(--fs-xs); } button:disabled { opacity: .5; cursor: default; } :focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
</style>
