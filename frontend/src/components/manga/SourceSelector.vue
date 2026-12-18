<script setup>
import { computed, nextTick, ref } from 'vue'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
const props=defineProps({sources:{type:Array,default:()=>[]},selected:{type:Array,default:()=>[]}})
const emit=defineEmits(['toggle','all','clear'])
const root=ref(null)
const query=ref(''),language=ref(''),saveError=ref('')
let saved=[]
try { const value=JSON.parse(localStorage.getItem('source-favorites-v1')||'[]');if(Array.isArray(value))saved=value.map(String) } catch {}
const favorites=ref(new Set(saved))
const languages=computed(()=>[{value:'',label:'Todos los idiomas'},...[...new Set(props.sources.map(s=>s.lang).filter(Boolean))].sort().map(lang=>({value:lang,label:({es:'Español',en:'Inglés',ja:'Japonés','es-la':'Español latino'})[lang]||lang.toUpperCase()}))])
const visible=computed(()=>props.sources.filter(s=>(!language.value||s.lang===language.value)&&s.name.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())))
const shortcut=s=>favorites.value.has(String(s.id))||props.selected.includes(s.id)
const shortcuts=computed(()=>visible.value.filter(shortcut))
const remaining=computed(()=>visible.value.filter(s=>!shortcut(s)))
async function favorite(source){
 const next=new Set(favorites.value),id=String(source.id)
 next.has(id)?next.delete(id):next.add(id);favorites.value=next
 try{localStorage.setItem('source-favorites-v1',JSON.stringify([...next]));saveError.value=''}catch{saveError.value='La favorita se conserva durante esta sesión; no se pudo guardar en el dispositivo.'}
 await nextTick();[...(root.value?.querySelectorAll('[data-favorite]') || [])].find(b=>b.dataset.favorite===id)?.focus()
}
async function toggle(id){emit('toggle',id);await nextTick();[...(root.value?.querySelectorAll('[data-source]') || [])].find(b=>b.dataset.source===String(id))?.focus()}
</script>
<template>
 <section ref="root" class="source-selector" aria-label="Elegir fuentes de búsqueda">
  <div class="source-selector__tools"><label><Icon name="search" :size="14"/><input v-model="query" type="search" aria-label="Buscar fuente" placeholder="Buscar una fuente…"/></label><Select v-model="language" :options="languages" aria-label="Idioma de las fuentes"/><span>{{ selected.length }} {{ selected.length===1?'seleccionada':'seleccionadas' }}</span><button @click="$emit('all')">Seleccionar todas</button><button :disabled="!selected.length" @click="$emit('clear')">Limpiar selección</button></div>
  <p class="source-selector__hint">La estrella guarda tus favoritas. Filtrar esta lista no cambia las fuentes seleccionadas para buscar.</p>
  <div v-if="shortcuts.length" class="source-selector__list" aria-label="Favoritas y seleccionadas"><div v-for="source in shortcuts" :key="source.id" class="source-selector__row"><button class="source-selector__pick" :aria-pressed="selected.includes(source.id)" :data-source="String(source.id)" @click="toggle(source.id)"><Icon :name="selected.includes(source.id)?'check':'globe'" :size="14"/><span>{{ source.name }}</span><small>{{ source.lang }}</small></button><button :aria-label="`${favorites.has(String(source.id))?'Quitar de favoritas':'Guardar favorita'}: ${source.name}`" :aria-pressed="favorites.has(String(source.id))" :data-favorite="String(source.id)" @click="favorite(source)"><Icon name="star" :size="14"/></button></div></div>
  <details v-if="remaining.length" class="source-selector__more"><summary>Otras fuentes · {{ remaining.length }}</summary><div class="source-selector__list"><div v-for="source in remaining" :key="source.id" class="source-selector__row"><button class="source-selector__pick" :aria-pressed="false" :data-source="String(source.id)" @click="toggle(source.id)"><Icon name="globe" :size="14"/><span>{{ source.name }}</span><small>{{ source.lang }}</small></button><button :aria-label="`Guardar favorita: ${source.name}`" :aria-pressed="false" :data-favorite="String(source.id)" @click="favorite(source)"><Icon name="star" :size="14"/></button></div></div></details>
  <EmptyState v-if="!visible.length" title="No hay fuentes con esos filtros" hint="Prueba otro nombre o idioma. Tu selección se conserva."/>
  <p v-if="saveError" role="alert">{{ saveError }}</p>
 </section>
</template>
<style scoped>
.source-selector { margin:var(--s-4) 0; color:var(--ink-soft); font-size:var(--fs-xs); } .source-selector__tools { display:flex; align-items:center; flex-wrap:wrap; gap:var(--s-2); } .source-selector__tools label { display:flex; align-items:center; gap:var(--s-2); padding:var(--s-2); border:1px solid var(--line); border-radius:var(--r-sm); min-width:0; } input { min-width:0; border:0; box-shadow:none; appearance:none; padding:0; background:transparent; color:var(--ink); outline:none; } .source-selector__tools label:focus-within { outline:2px solid var(--azure); } .source-selector__hint { margin:var(--s-2) 0; line-height:1.6; } .source-selector__list { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); gap:var(--s-1) var(--s-3); max-height:18rem; overflow:auto; } .source-selector__row { display:flex; border-bottom:1px solid var(--line); min-width:0; } button { padding:var(--s-2); color:var(--ink-soft); border-radius:var(--r-sm); } button:hover { background:var(--surface); color:var(--ink); } .source-selector__pick { flex:1; display:flex; align-items:center; gap:var(--s-2); min-width:0; text-align:left; } .source-selector__pick span { flex:1; overflow-wrap:anywhere; } small { font-size:var(--fs-2xs); } [aria-pressed="true"] { color:var(--azure-bright); } [data-favorite][aria-pressed="true"] :deep(svg) { fill:currentColor; } .source-selector__more { margin-top:var(--s-3); } summary { padding:var(--s-2) 0; cursor:pointer; color:var(--azure-bright); } :focus-visible { outline:2px solid var(--azure); outline-offset:2px; } button:disabled { opacity:.5; }
</style>
