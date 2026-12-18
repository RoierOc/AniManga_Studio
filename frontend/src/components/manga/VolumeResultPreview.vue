<script setup>
import { computed, ref, watch } from 'vue'
import { imgProxy } from '@/lib/img'
import Icon from '@/components/ui/Icon.vue'
const props = defineProps({ name: String, cover: String, format: { type: String, default: 'cbz' }, codec: String, quality: Number, reduced: Boolean, chapters: { type: Array, default: () => [] }, excluded: { type: Number, default: 0 } })
const coverFailed = ref(false)
watch(() => props.cover, () => { coverFailed.value = false })
const filename = computed(() => `${(props.name || '').replace(/[^\p{L}\p{N}_\s-]/gu, '').trim() || 'tomo'}.${props.format}`)
</script>
<template>
  <section class="volume-result" aria-label="Resultado de la exportación">
    <div class="volume-result__cover"><img v-if="cover && !coverFailed" :src="imgProxy(cover)" @error="coverFailed = true" alt="Portada del archivo" /><Icon v-else name="book" :size="30" /></div>
    <div class="volume-result__info">
      <h4>{{ filename }}</h4>
      <p>{{ chapters.length }} {{ chapters.length === 1 ? 'capítulo' : 'capítulos' }} · {{ codec?.toUpperCase() }} · Calidad {{ quality }}</p>
      <p>{{ reduced ? 'Resolución reducida a la mitad' : 'Sin reducir resolución' }}<template v-if="excluded"> · {{ excluded }} páginas excluidas</template></p>
      <details v-if="chapters.length"><summary>Ver capítulos incluidos</summary><p>{{ chapters.join(' · ') }}</p></details>
      <p v-else>Selecciona capítulos para preparar el archivo.</p>
    </div>
  </section>
</template>
<style scoped>
.volume-result { display: flex; gap: var(--s-4); align-items: center; padding: var(--s-4); background: var(--surface-2); border-radius: var(--r-md); min-width: 0; }
.volume-result__cover { width: 5rem; aspect-ratio: 2 / 3; flex-shrink: 0; display: grid; place-items: center; background: var(--surface); border-radius: var(--r-sm); color: var(--ink-soft); overflow: hidden; }
.volume-result__cover img { width: 100%; height: 100%; object-fit: contain; }
.volume-result__info { min-width: 0; }
h4 { margin: 0 0 var(--s-2); overflow-wrap: anywhere; font-size: var(--fs-sm); }
p, summary { margin: var(--s-1) 0; color: var(--ink-soft); font-size: var(--fs-xs); line-height: 1.6; overflow-wrap: anywhere; }
summary { cursor: pointer; color: var(--azure-bright); }
</style>
