<script setup>
import {computed,ref} from 'vue'
import {api} from '@/lib/api'
import {formatBytes} from '@/lib/format'
import Spinner from '@/components/ui/Spinner.vue'
const props=defineProps({totals:{type:Object,required:true}})
const emit=defineEmits(['finished'])
const selected=ref([]),busy=ref(false),results=ref([])
const categories=computed(()=>[
 {id:'image_cache',label:'Portadas e imágenes temporales',bytes:props.totals.image_cache||0,hint:'Las portadas volverán a descargarse cuando las necesites. No elimina portadas personalizadas.'},
 {id:'stream_cache',label:'Streaming temporal',bytes:props.totals.stream_cache||0,hint:'Se regenerará al reproducir. La sesión de streaming activa se conserva.'},
 {id:'export_temp',label:'Exportaciones huérfanas',bytes:props.totals.export_orphan||0,hint:'Solo archivos sin trabajo asociado. Mientras se exportan tomos, la limpieza temporal espera. Los tomos pendientes de guardar se conservan.'},
])
const targets=computed(()=>categories.value.filter(c=>selected.value.includes(c.id)&&c.bytes>0))
const estimate=computed(()=>targets.value.reduce((n,c)=>n+c.bytes,0))
const freed=computed(()=>results.value.reduce((n,r)=>n+r.freed,0))
async function clean(){
 if(busy.value||!selected.value.length)return
 const chosen=[...targets.value]
 busy.value=true;results.value=[]
 for(const target of chosen){
  try{const data=await api.post('/api/storage/purge',{target:target.id});if(typeof data?.ok!=='boolean'||!Number.isFinite(data.freed)||data.freed<0)throw new Error('El servidor no confirmó el resultado de la limpieza');results.value.push({label:target.label,freed:Number(data.freed)||0,error:data.ok===false?'No se pudieron retirar todos los archivos; puedes reintentar.':''})}
  catch(e){results.value.push({label:target.label,freed:0,error:e.message})}
 }
 busy.value=false;emit('finished')
}
</script>
<template>
 <section class="cleanup" aria-label="Revisar limpieza de cachés">
  <h3>Limpieza segura</h3><p>Elige qué limpiar. Los vídeos, mangas y el progreso de lectura se conservan.</p>
  <label v-for="category in categories" :key="category.id" class="cleanup__row"><input v-model="selected" type="checkbox" :value="category.id" :disabled="busy||!category.bytes"/><span><strong>{{ category.label }}</strong><small>{{ category.hint }}</small></span><b>{{ formatBytes(category.bytes) }}</b></label>
  <div class="cleanup__action"><span>Recuperable estimado: hasta {{ formatBytes(estimate) }}</span><button :disabled="busy||!estimate" @click="clean"><Spinner v-if="busy" :size="14"/>{{ busy?'Limpiando…':`Limpiar ${targets.length} ${targets.length===1?'categoría':'categorías'}` }}</button></div>
  <div v-if="results.length" class="cleanup__results" role="status"><p>Archivos retirados: {{ formatBytes(freed) }}{{ busy?' hasta ahora':'' }}</p><ul><li v-for="r in results" :key="r.label">{{ r.label }} · {{ formatBytes(r.freed) }}<span v-if="r.error" role="alert"> · {{ r.error }}</span></li></ul><p>El resultado cuenta los archivos retirados correctamente; puede ser menor que la estimación si hay contenido protegido o en uso.</p></div>
 </section>
</template>
<style scoped>
.cleanup { padding-block:var(--s-4); border-block:1px solid var(--line); margin-block:var(--s-4); } h3 { font-size:var(--fs-sm); margin-bottom:var(--s-2); } p,small,li { font-size:var(--fs-xs); line-height:1.6; color:var(--ink-soft); } .cleanup__row { display:flex; align-items:center; gap:var(--s-3); padding:var(--s-3) 0; cursor:pointer; } .cleanup__row span { flex:1; min-width:0; } strong { display:block; font-size:var(--fs-sm); font-weight:600; color:var(--ink); } small { display:block; } b { font-size:var(--fs-xs); font-weight:500; font-variant-numeric:tabular-nums; flex-shrink:0; } .cleanup__action { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:var(--s-3); font-size:var(--fs-xs); padding-top:var(--s-3); } button { display:flex; align-items:center; gap:var(--s-2); background:var(--azure); color:var(--ink); padding:var(--s-2) var(--s-3); border-radius:var(--r-sm); } button:disabled { opacity:.5; cursor:default; } .cleanup__results { margin-top:var(--s-4); } [role="alert"] { color:var(--coral); } :focus-visible { outline:2px solid var(--azure); outline-offset:2px; }
</style>
