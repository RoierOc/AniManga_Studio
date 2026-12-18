<script setup>
import { computed, ref, watch } from 'vue'
import { useAnimeStore } from '@/stores/anime'
import { formatBytes } from '@/lib/format'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import { batchFolders, batchMatches } from '@/lib/animeBatchSelection'
import { useModal } from '@/lib/useModal'

const props = defineProps({ controller: { type: Object, default: null } })
const store = props.controller || useAnimeStore()
const selector = computed(() => store.batchSelector)
const selected = ref(new Set())
const modal = ref(null)
const folders = computed(() => batchFolders(selector.value?.files || []))
const review = computed(() => {
  if (props.controller) return store.reviewSelection(selector.value?.files || [], selected.value)
  try {
    const total = store.library.find(anime => anime.id === selector.value?.animeId)?.total_episodes || 0
    return { matches: batchMatches(selector.value?.files || [], [...selected.value], total), error: '' }
  } catch (error) { return { matches: {}, error: error.message, issues: error.issues || {} } }
})
useModal(() => !!selector.value, close, modal)

watch(() => selector.value?.files, () => {
  selected.value = new Set(props.controller ? (selector.value?.files || []).filter(f => f.selected && !f.other_series).map(f => f.id) : [])
}, { immediate: true })

const selectedFiles = computed(() => (selector.value?.files || []).filter(f => selected.value.has(f.id)))
const selectedSize = computed(() => selectedFiles.value.reduce((total, file) => total + (file.size || 0), 0))
const videoCount = computed(() => selectedFiles.value.filter(f => f.is_video).length)

function toggleFiles(files, checked) {
  const next = new Set(selected.value)
  for (const file of files) {
    if (file.other_series) continue
    if (checked) next.add(file.id)
    else next.delete(file.id)
  }
  selected.value = next
}
function clearAll() { selected.value = new Set() }
function close() { if (selector.value?.status !== 'applying') store.closeBatchSelector() }
function retry() {
  const torrent = selector.value?.torrent
  close()
  if (torrent) store.openBatchSelector(torrent)
}
function apply() { store.applyBatchSelection([...selected.value], review.value.matches) }
</script>

<template>
  <Teleport to="body">
    <div v-if="selector" class="batch-modal" role="dialog" aria-modal="true" aria-labelledby="batch-title">
      <button class="batch-modal__scrim" aria-label="Cerrar selector" @click="close" />
      <section ref="modal" class="batch-modal__panel">
        <header class="batch-modal__head">
          <div>
            <h2 id="batch-title">Elegir archivos para descargar</h2>
            <p class="batch-modal__sub">{{ selector.torrent?.title }}</p>
          </div>
          <button class="batch-modal__close" aria-label="Cerrar" @click="close"><Icon name="close" :size="18" /></button>
        </header>

        <div v-if="selector.status === 'adding' || selector.status === 'waiting_metadata'" class="batch-state">
          <Spinner :size="22" />
          <strong>{{ selector.preparationHint || (selector.status === 'adding' ? 'Añadiendo el torrent pausado…' : 'Esperando metadata de qBittorrent…') }}</strong>
          <p>{{ controller ? 'No se añade ni descarga hasta que confirmes.' : 'El torrent permanece pausado hasta que confirmes los archivos.' }}</p>
        </div>
        <ErrorState v-else-if="selector.status === 'error'" :detail="selector.error" @retry="retry" />
        <div v-else-if="selector.status === 'applying'" class="batch-state">
          <Spinner :size="22" />
          <strong>Aplicando prioridades…</strong>
          <p>qBittorrent se reanudará después de validar la selección.</p>
        </div>

        <template v-else>
          <p v-if="selector.error" class="batch-hint" role="alert">{{ selector.error }}</p>
          <div class="batch-toolbar">
            <div class="batch-toolbar__copy">
              <strong>{{ videoCount }} vídeo{{ videoCount === 1 ? '' : 's' }}</strong>
              <span>{{ formatBytes(selectedSize) }} seleccionados</span>
            </div>
            <div class="batch-toolbar__actions">
              <button @click="clearAll">Ninguno</button>
            </div>
          </div>

          <p class="batch-hint">Marca una carpeta o capítulos sueltos de esta temporada. La numeración se asigna automáticamente; nada se descarga hasta confirmar.</p>
          <p v-if="controller" class="batch-hint">Se comprueba espacio para la descarga y una copia en la biblioteca. El original se conserva para sembrar.</p>
          <p v-if="review.error" class="batch-hint batch-hint--error" role="alert">{{ review.error }}</p>
          <div class="batch-groups">
            <details v-for="folder in folders" :key="folder.name" class="batch-folder" :open="folders.length === 1 || folder.files.some(f => review.issues?.[f.id])">
              <summary>
                <input type="checkbox" :aria-label="`Seleccionar carpeta ${folder.name}`"
                  :checked="folder.files.filter(f => !f.other_series).length > 0 && folder.files.filter(f => !f.other_series).every(f => selected.has(f.id))"
                  :indeterminate="folder.files.some(f => selected.has(f.id)) && !folder.files.filter(f => !f.other_series).every(f => selected.has(f.id))"
                  :disabled="folder.files.every(f => f.other_series)" @click.stop @change="toggleFiles(folder.files, $event.target.checked)" />
                <Icon class="batch-folder__arrow" name="chevron" :size="13" />
                <Icon name="folder" :size="17" />
                <span class="batch-folder__name">{{ folder.name }}</span>
                <span class="batch-file__size">{{ folder.files.filter(f => selected.has(f.id)).length }}/{{ folder.files.length }}</span>
              </summary>
              <label v-for="file in folder.files" :key="file.id" class="batch-file" :class="{ 'is-selected': selected.has(file.id) }">
                <input type="checkbox" :aria-label="`Seleccionar ${file.name}`" :checked="selected.has(file.id)" :disabled="!!file.other_series"
                  @change="toggleFiles([file], $event.target.checked)" />
                <span class="batch-file__name">{{ file.name.split('/').pop() }}
                  <small v-if="review.issues?.[file.id]" role="alert">{{ review.issues[file.id] }} · Desmarca este archivo o su otra versión.</small>
                  <small v-else-if="file.other_series">{{ file.other_series }}</small>
                  <small v-else-if="file.already_local">Ya descargado</small>
                  <small v-else-if="selected.has(file.id) && review.matches[file.id]">{{ review.matches[file.id].ep_type === 'special' ? 'Extra' : 'Episodio' }} {{ review.matches[file.id].episode }}</small>
                </span>
                <span class="batch-file__size">{{ formatBytes(file.size) }}</span>
              </label>
            </details>
          </div>

          <footer class="batch-modal__foot">
            <button class="batch-cancel" @click="close">Cancelar</button>
            <button class="batch-confirm" :disabled="!selectedFiles.length || !!review.error" @click="apply">
              <Icon name="download" :size="15" /> Descargar selección
            </button>
          </footer>
        </template>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.batch-modal { position: fixed; inset: 0; z-index: 100; display: grid; place-items: center; padding: var(--s-5); }
.batch-modal__scrim { position: absolute; inset: 0; z-index: 0; background: rgba(3, 6, 13, .78); backdrop-filter: blur(5px); }
.batch-modal__panel { position: relative; z-index: 1; width: min(58rem, 100%); max-height: min(88vh, 54rem); display: flex; flex-direction: column; overflow: hidden; background: var(--base); border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: 0 1rem 4rem rgba(0,0,0,.48); }
.batch-modal__head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-4); padding: var(--s-5) var(--s-6); border-bottom: 1px solid var(--line); }
.batch-modal__head h2 { font-size: var(--fs-xl); }
.batch-modal__sub { max-width: 60ch; margin-top: var(--s-1); color: var(--ink-soft); font-size: var(--fs-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.batch-modal__close { display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: var(--r-sm); color: var(--ink-soft); }
.batch-modal__close:hover { color: var(--ink); background: var(--surface-2); }
.batch-state { display: grid; place-items: center; gap: var(--s-3); min-height: 18rem; padding: var(--s-8); color: var(--ink-soft); text-align: center; }
.batch-state strong { color: var(--ink); }
.batch-state p { margin: 0; font-size: var(--fs-sm); }
.batch-toolbar { display: flex; align-items: center; justify-content: space-between; gap: var(--s-4); padding: var(--s-4) var(--s-6); background: var(--surface); border-bottom: 1px solid var(--line); }
.batch-toolbar__copy { display: flex; align-items: baseline; gap: var(--s-3); color: var(--ink-soft); font-size: var(--fs-xs); }
.batch-toolbar__copy strong { color: var(--azure-bright); font-family: var(--font-mono); }
.batch-toolbar__actions { display: flex; gap: var(--s-2); flex-wrap: wrap; }
.batch-toolbar__actions button { padding: var(--s-1) var(--s-2); color: var(--ink-soft); border: 1px solid var(--line); border-radius: var(--r-sm); font-size: var(--fs-xs); }
.batch-toolbar__actions button:hover { color: var(--azure-bright); border-color: var(--azure); }
.batch-hint { margin: 0; padding: var(--s-3) var(--s-6); color: var(--ink-faint); font-size: var(--fs-xs); line-height: 1.5; }
.batch-groups { overflow: auto; padding: 0 var(--s-6) var(--s-4); }
.batch-folder { border-bottom: 1px solid var(--line); }
.batch-folder summary { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-3) 0; cursor: pointer; }
.batch-folder__arrow { transform: rotate(0); }
.batch-folder[open] .batch-folder__arrow { transform: rotate(90deg); }
.batch-folder__name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-sm); }
.batch-file { display: flex; align-items: center; gap: var(--s-3); padding: var(--s-2) var(--s-3); cursor: pointer; border-radius: var(--r-sm); }
.batch-file:hover, .batch-file.is-selected { background: var(--surface-2); }
.batch-file__name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-sm); }
.batch-file__name small { display: block; color: var(--ink-soft); font-size: var(--fs-xs); margin-top: var(--s-1); }
.batch-file__size { flex-shrink: 0; color: var(--ink-soft); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; }
.batch-groups input { accent-color: var(--azure); width: 1rem; height: 1rem; flex-shrink: 0; }
.batch-hint--error { color: var(--ink); }
.batch-modal__foot { display: flex; justify-content: flex-end; gap: var(--s-3); padding: var(--s-4) var(--s-6); border-top: 1px solid var(--line); background: var(--surface); }
.batch-cancel, .batch-confirm { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); border-radius: var(--r-sm); font-size: var(--fs-sm); font-weight: 600; }
.batch-cancel { color: var(--ink-soft); border: 1px solid var(--line-strong); }
.batch-confirm { color: #fff; background: var(--azure); }
.batch-confirm:hover:not(:disabled) { background: var(--azure-bright); }
.batch-confirm:disabled { cursor: not-allowed; opacity: .45; }
@media (max-width: 640px) { .batch-modal { padding: 0; } .batch-modal__panel { max-height: 100vh; height: 100%; border-radius: 0; } .batch-toolbar, .batch-modal__head, .batch-modal__foot { padding-left: var(--s-4); padding-right: var(--s-4); } .batch-groups { padding-left: var(--s-4); padding-right: var(--s-4); } .batch-toolbar { align-items: flex-start; flex-direction: column; } .batch-file__status { display: none; } }
</style>
