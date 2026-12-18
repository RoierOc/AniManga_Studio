<script setup>
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { formatBytes } from '@/lib/format'
const props=defineProps({ title:String, roots:{type:Array,default:()=>[]}, modelValue:{type:String,default:''} })
const emit=defineEmits(['update:modelValue'])
const automatic=ref(''), error=ref(''), loading=ref(false)
let revision=0
watch(()=>props.title,async title=>{
 const current=++revision;automatic.value='';error.value='';loading.value=true
 try { const d=await api.get(`/api/roots/where/${encodeURIComponent(title)}`);if(current===revision)automatic.value=d.target }
 catch(e){if(current===revision)error.value='No se pudo resolver el destino automático'}
 finally{if(current===revision)loading.value=false}
},{immediate:true})
const selected=computed(()=>props.roots.find(r=>r.id===(props.modelValue||automatic.value)))
function display(path){return /^\/mnt\/[a-z]\//.test(path || '') ? path.replace(/^\/mnt\/([a-z])\//,(_,d)=>`${d.toUpperCase()}:\\`).replace(/\//g,'\\') : path || ''}
const finalPath=computed(()=>selected.value ? display(`${selected.value.manga.replace(/[\\/]$/,'')}/${props.title}`) : '')
</script>
<template>
 <details class="destination"><summary>Destino: {{ selected?.label || (loading ? 'Consultando…' : 'Automático') }}<template v-if="selected?.total"> · {{ formatBytes(selected.free) }} libres</template></summary>
 <div class="destination__choices"><label><input type="radio" :checked="!modelValue" @change="emit('update:modelValue','')" /> Automático · donde ya vive la obra</label>
 <label v-for="root in roots" :key="root.id" :class="{ 'is-offline':!root.online }"><input type="radio" :checked="modelValue===root.id" :disabled="!root.online" @change="emit('update:modelValue',root.id)" /><span>{{ root.label }}<small>{{ root.online ? `${formatBytes(root.free)} libres` : 'No disponible' }} · {{ display(root.manga) }}</small></span></label></div>
 <p v-if="error && !modelValue" role="alert">{{ error }}</p><p v-else-if="finalPath">Carpeta final: {{ finalPath }}</p>
 </details>
</template>
<style scoped>
.destination { max-width: 30rem; min-width: 0; font-size: var(--fs-xs); color: var(--ink-soft); } summary { cursor:pointer; color:var(--azure-bright); padding:var(--s-2); } .destination__choices { max-height:12rem; overflow:auto; background:var(--surface); border-radius:var(--r-sm); } label { display:flex; align-items:center; gap:var(--s-2); padding:var(--s-2); cursor:pointer; } small { display:block; font-size:var(--fs-2xs); overflow-wrap:anywhere; } p { padding:var(--s-2); overflow-wrap:anywhere; line-height:1.5; } .is-offline { opacity:.5; } :focus-visible { outline:2px solid var(--azure); outline-offset:2px; }
</style>
