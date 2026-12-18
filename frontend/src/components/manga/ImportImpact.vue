<script setup>
import { computed } from 'vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
const props = defineProps({ data: Object, loading: Boolean, error: String, files: { type: Array, default: () => [] }, editing: Boolean })
defineEmits(['retry', 'edit'])
const rows = computed(() => {
  const files = new Map(props.files.map(file => [file.token, file.filename]))
  const indexes = new Map(), issues = [], additions = []
  for (const row of props.data?.rows || []) {
    const index = indexes.get(row.token) || 0
    indexes.set(row.token, index + 1)
    const group = row.status === 'new' ? additions : issues
    group.push({ ...row, index, filename: files.get(row.token) })
  }
  return [...issues, ...additions]
})
const labels={new:'Nuevo',existing:'Ya descargado',conflict:'Repetido entre archivos',invalid:'Revisar numeración'}
</script>
<template>
 <section class="import-impact" aria-label="Cambios de la importación">
  <h3>Qué se añadirá a tu biblioteca</h3>
  <div v-if="loading" class="import-impact__loading"><Spinner :size="16"/> Comprobando capítulos existentes…</div>
  <ErrorState v-else-if="error" title="No se pudo comprobar la importación" :detail="error" @retry="$emit('retry')"/>
  <template v-else-if="data"><p>{{ data.counts.new }} {{ data.counts.new===1?'nuevo':'nuevos' }} · {{ data.counts.existing }} {{ data.counts.existing===1?'ya descargado':'ya descargados' }} · {{ data.counts.conflict + data.counts.invalid }} por revisar</p>
  <ul class="import-impact__list">
   <li v-for="row in rows" :key="`${row.token}-${row.index}`" :class="`is-${row.status}`">
    <span>
     {{ row.title }} · Cap. {{ row.chapter || 'sin número' }}
     <small v-if="row.filename">{{ row.filename }}</small>
    </span>
    <strong>{{ labels[row.status] }}</strong>
    <button v-if="row.status !== 'new' && row.filename" class="btn-xs" :disabled="editing"
            :aria-label="`Editar capítulo ${row.chapter} de ${row.filename}`" @click="$emit('edit', row.token, row.index)">Editar</button>
   </li>
  </ul>
  <p v-if="data.counts.existing || data.counts.conflict || data.counts.invalid" role="status">No se reemplazarán capítulos. Ajusta los números o los archivos hasta que no queden coincidencias ni conflictos.</p>
  <p v-else>El servidor comprobará de nuevo los capítulos al confirmar; esta vista no escribe archivos.</p></template>
 </section>
</template>
<style scoped>
.import-impact { margin:var(--s-4) 0; padding:var(--s-3) 0; border-block:1px solid var(--line); } h3 { font-size:var(--fs-sm); margin:0 0 var(--s-2); } p { font-size:var(--fs-xs); line-height:1.6; color:var(--ink-soft); } .import-impact__loading { display:flex; align-items:center; gap:var(--s-2); } .import-impact__list { max-height:15rem; overflow:auto; margin:var(--s-3) 0; } li { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:var(--s-2); padding:var(--s-2); font-size:var(--fs-xs); border-bottom:1px solid var(--line); } li span { flex:1; min-width:8rem; overflow-wrap:anywhere; } li small { display:block; color:var(--ink-soft); } strong { font-weight:600; color:var(--jade); } .is-existing strong { color:var(--gold); } .is-conflict strong,.is-invalid strong { color:var(--coral); }
</style>
