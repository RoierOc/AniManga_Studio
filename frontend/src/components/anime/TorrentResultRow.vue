<script setup>
import { computed } from 'vue'
import { parseRelease } from '@/lib/anime'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
const props = defineProps({ torrent: { type: Object, required: true }, added: Boolean, adding: Boolean })
defineEmits(['add'])
const name = computed(() => parseRelease(props.torrent.title).title)
const group = computed(() => props.torrent.group || String(props.torrent.title || '').match(/^\[([^\]]+)\]/)?.[1] || '')
const edition = computed(() => {
  const tokens = String(props.torrent.title || '').match(/\b(?:S\d{1,2}(?:E\d{1,4})?|(?:Season|Temporada)\s+\d{1,2}|AV1|HEVC|AVC|[xh]\.?26[45]|10[- ]?bits?|BD|Blu[- ]?ray|WEB[- ]?DL|REMUX)\b/gi) || []
  return [group.value, ...new Set(tokens.map(t => t.toUpperCase()))].filter(Boolean).join(' · ')
})
const language = computed(() => props.torrent.isSpanish ? 'ES / Multi' : props.torrent.isEnglish ? 'Inglés' : 'Sin indicar')
const content = computed(() => {
  const t = props.torrent
  if (t.content_kind === 'batch') return `${t.episode_count ?? '—'} episodios detectados`
  if (t.content_kind === 'package') return `Paquete · ${t.video_count ?? '—'} vídeos`
  if (t.content_status === 'unavailable' || (t.episode <= 0 && t.content_status !== 'verified')) return 'Contenido sin comprobar'
  return t.episode < 0 ? 'Numeración sin identificar' : ''
})
const actionLabel = computed(() => props.added ? 'Añadido' : props.adding ? 'Preparando…' : props.torrent.episode <= 0 ? 'Elegir archivos' : 'Descargar')
</script>
<template>
  <article class="torrent-result">
    <div class="torrent-result__layout">
      <div class="torrent-result__identity">
        <h3 :data-tip="name">{{ name }}</h3>
        <p v-if="edition" class="torrent-result__group">{{ edition }}</p>
        <p v-if="content" class="torrent-result__content">{{ content }}</p>
        <details class="torrent-result__release"><summary>Nombre completo</summary><p>{{ torrent.title }}</p><small v-if="torrent.leechers != null">Descargando: {{ torrent.leechers }}</small></details>
      </div>
      <dl class="torrent-result__facts">
        <div><dt>Resolución</dt><dd>{{ torrent.quality || '—' }}</dd></div>
        <div><dt>Idioma</dt><dd>{{ language }}</dd></div>
        <div><dt>Tamaño</dt><dd>{{ torrent.size || '—' }}</dd></div>
        <div><dt>Semillas</dt><dd class="torrent-result__seeds">{{ torrent.seeders ?? '—' }}</dd></div>
      </dl>
      <div class="torrent-result__actions">
        <a v-if="torrent.view_url" :href="torrent.view_url" target="_blank" rel="noopener noreferrer" data-tip="Ver en Nyaa" aria-label="Ver en Nyaa"><Icon name="external" :size="14" /> Nyaa</a>
        <button :class="{ 'is-added': added }" :disabled="adding || added" @click="$emit('add', torrent)">
          <Spinner v-if="adding" :size="13" /><Icon v-else :name="added ? 'check' : 'download'" :size="14" />{{ actionLabel }}
        </button>
      </div>
    </div>
  </article>
</template>
<style scoped>
.torrent-result { container-type: inline-size; --torrent-actions-width: 16rem; padding: var(--s-3) var(--s-4); border-bottom: 1px solid var(--line); }
.torrent-result:last-child { border-bottom: none; }
.torrent-result__layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(20rem, 24rem) var(--torrent-actions-width); align-items: center; gap: var(--s-4); }
.torrent-result__identity { min-width: 0; }
h3 { font-size: var(--fs-sm); color: var(--ink); font-weight: 600; line-height: 1.5; margin: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
p { margin: var(--s-1) 0 0; font-size: var(--fs-xs); line-height: 1.5; }
.torrent-result__group { color: var(--ice); }
.torrent-result__content { color: var(--ink-soft); }
.torrent-result__release { margin-top: var(--s-2); color: var(--ink-soft); font-size: var(--fs-2xs); }
summary { cursor: pointer; width: fit-content; }
.torrent-result__release p { overflow-wrap: anywhere; color: var(--ink-soft); user-select: text; }
.torrent-result__release small { display: block; margin-top: var(--s-2); }
.torrent-result__facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s-3); margin: 0; min-width: 0; }
.torrent-result__facts div { min-width: 0; }
dt { color: var(--ink-soft); font-size: var(--fs-2xs); line-height: 1.5; }
dd { margin: var(--s-1) 0 0; color: var(--ink); font-size: var(--fs-xs); line-height: 1.5; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.torrent-result__seeds { color: var(--jade); }
.torrent-result__actions { display: flex; align-items: center; justify-content: flex-end; gap: var(--s-2); flex-shrink: 0; }
button, a { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); font-size: var(--fs-xs); white-space: nowrap; }
button { background: var(--azure); color: var(--ink-on-accent); font-weight: 600; }
button:hover:not(:disabled) { background: var(--azure-bright); }
button:disabled { cursor: default; opacity: .65; }
button.is-added { background: var(--azure-haze); color: var(--azure-bright); opacity: 1; }
a { color: var(--ink-soft); border: 1px solid var(--line-2); }
a:hover { color: var(--azure-bright); border-color: var(--azure); }
:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
@container (max-width: 52rem) { .torrent-result__layout { grid-template-columns: minmax(0, 1fr) var(--torrent-actions-width); } .torrent-result__facts { grid-column: 1 / -1; grid-row: 2; } }
@container (max-width: 30rem) { .torrent-result__layout { grid-template-columns: minmax(0, 1fr); } .torrent-result__facts { grid-row: auto; } .torrent-result__actions { justify-content: flex-end; } }
</style>
