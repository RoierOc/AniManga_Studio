<script setup>
import Icon from '@/components/ui/Icon.vue'
const props = defineProps({ kind: { type: String, default: 'subtitle' }, tracks: { type: Array, default: () => [] }, selected: { type: Number, default: -1 }, compact: Boolean })
defineEmits(['select'])
const languages = { es: 'Español', spa: 'Español', eng: 'Inglés', en: 'Inglés', jpn: 'Japonés', ja: 'Japonés', por: 'Portugués', pt: 'Portugués', fra: 'Francés', fre: 'Francés', deu: 'Alemán', ger: 'Alemán', de: 'Alemán', ita: 'Italiano', it: 'Italiano' }
function language(t) { const lang = String(t.lang || '').toLowerCase().split(/[-_]/)[0]; return languages[lang] || t.lang || 'Idioma no indicado' }
function origin(t) {
  if (t.provenance?.label) return t.provenance.label
  return t.external === true ? 'Archivo externo' : t.external === false ? 'Incrustado en el vídeo' : 'Origen no indicado'
}
function details(t, full = false) {
  const codec = typeof t.codec === 'string' ? t.codec.toUpperCase() : ''
  if (props.kind === 'audio') return [t.title, codec, Number.isInteger(t.channels) && t.channels > 0 ? `${t.channels} canales` : ''].filter(Boolean).join(' · ')
  return (props.compact && !full ? [t.title || origin(t), codec] : [origin(t), codec, t.title]).filter(Boolean).join(' · ')
}
function label(t) { return [language(t), details(t, true)].filter(Boolean).join(' · ') }
</script>
<template>
  <div class="player-tracks" :class="{ 'player-tracks--compact': compact }" :aria-label="kind === 'audio' ? 'Pistas de audio' : 'Pistas disponibles'">
    <button v-if="kind !== 'audio'" class="player-tracks__item" :class="{ 'is-selected': selected === -1 }" :aria-pressed="selected === -1" @click="$emit('select', -1)">
      <span>Sin subtítulos</span><Icon v-if="selected === -1" name="check" :size="14" />
    </button>
    <button v-for="(track, index) in tracks" :key="index" class="player-tracks__item" :class="{ 'is-selected': index === selected }" :aria-pressed="index === selected" :aria-label="label(track)" :data-tip="label(track)" @click="$emit('select', index)">
      <span class="player-tracks__text"><strong>{{ language(track) }}</strong><small v-if="details(track)">{{ details(track) }}</small></span>
      <Icon v-if="index === selected" name="check" :size="14" />
    </button>
  </div>
</template>
<style scoped>
.player-tracks__item { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); width: 100%; padding: var(--s-3); border-radius: var(--r-sm); text-align: left; color: var(--ink); background: transparent; font-size: var(--fs-xs); }
.player-tracks__item:hover { background: var(--azure-haze); }
.player-tracks__item.is-selected { color: var(--azure-bright); }
.player-tracks__item:focus-visible { outline: 2px solid var(--azure); outline-offset: -2px; }
.player-tracks__text { display: grid; gap: var(--s-1); min-width: 0; }
strong { font-weight: 500; }
.is-selected strong { font-weight: 600; }
small { color: var(--ink-soft); font-size: var(--fs-2xs); line-height: 1.4; overflow-wrap: anywhere; }
.icon { flex-shrink: 0; }
.player-tracks--compact .player-tracks__item { min-height: 2.5rem; padding: var(--s-1) var(--s-3); }
.player-tracks--compact .player-tracks__text { gap: .125rem; overflow: hidden; }
.player-tracks--compact strong, .player-tracks--compact small { line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
