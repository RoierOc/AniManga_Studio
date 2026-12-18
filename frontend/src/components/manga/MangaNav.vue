<script setup>
import { computed } from 'vue'
import { useUiStore } from '@/stores/ui'
import Icon from '@/components/ui/Icon.vue'

const ui = useUiStore()
const active = computed(() => ui.currentView === 'library' ? ui.tabs.lib : ui.currentView)
const tabs = [
  ['downloaded', 'library', 'Mi manga'],
  ['discover', 'search', 'Buscar'],
  ['explore', 'globe', 'Explorar fuentes'],
  ['local', 'folder', 'Locales'],
  ['historyCalendar', 'clock', 'Historial'],
]
function open(id) {
  if (id !== 'downloaded' && id !== 'local') {
    if (id !== ui.currentView) ui.goto(id)
    return
  }
  if (ui.currentView === 'library') return ui.setTab('lib', id)
  ui.tabs.lib = id
  ui.goto('library')
}
</script>

<template>
  <nav class="subnav libhub__bar" aria-label="Manga">
    <button v-for="[id, icon, label] in tabs" :key="id" class="subnav__tab"
            :class="{ 'is-active': active === id }"
            :aria-current="active === id ? 'page' : undefined"
            @click="open(id)">
      <Icon :name="icon" :size="16" /> {{ label }}
    </button>
    <button class="subnav__tab import" data-tip="Importar capítulos desde CBZ o CBR" @click="ui.goto('workshop')">
      <Icon name="upload" :size="16" /> Importar
    </button>
  </nav>
</template>

<style scoped>
.libhub__bar { --domain-accent: var(--azure); --domain-accent-soft: var(--azure-haze); margin-bottom: 0; }
.import { margin-left: auto; }
:root[data-theme="prisma"] .libhub__bar {
  --domain-accent: var(--prisma-accent); --domain-accent-soft: var(--prisma-haze);
  padding-inline: 5vw; border: none;
}
@media (max-width: 54rem) {
  .libhub__bar { flex-wrap: nowrap; overflow-x: auto; }
  .subnav__tab { flex-shrink: 0; padding-inline: var(--s-3); }
}
</style>
