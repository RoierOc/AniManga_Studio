<script setup>
/* Biblioteca: tu manga en disco, con pestañas Descargados (seguido/descargado)
 * y Locales (CBZ/CBR sueltos), más un botón Importar que abre el Taller. Reúne
 * lo que antes eran tres secciones (Biblioteca, Local, Taller) donde tiene
 * sentido: junto a tu contenido. KeepAlive conserva el estado de cada pestaña. */
import { computed, defineAsyncComponent } from 'vue'
import { useUiStore } from '@/stores/ui'
import MangaNav from '@/components/manga/MangaNav.vue'
import LibraryView from '@/views/LibraryView.vue'          // eager: vista de aterrizaje
const LocalView = defineAsyncComponent(() => import('@/views/LocalView.vue'))

const ui = useUiStore()
// La pestaña vive en el store (`ui.tabs.lib`) y no en un ref local: así viaja en el historial y
// "atrás" te devuelve a la que estabas en vez de sacarte de Biblioteca.
const tab = computed(() => ui.tabs.lib)
const current = computed(() => (tab.value === 'local' ? LocalView : LibraryView))
</script>

<template>
  <div class="libhub">
    <MangaNav />
    <KeepAlive>
      <component :is="current" />
    </KeepAlive>
  </div>
</template>

<style scoped>
/* block (NO flex column): la vista interna centra con max-width + margin auto y
 * así llena el ancho como bloque; en flex column se encogía al contenido. */
.libhub { display: block; --domain-accent: var(--rose);
  --domain-accent-soft: color-mix(in srgb, var(--rose) 12%, transparent); }
</style>
