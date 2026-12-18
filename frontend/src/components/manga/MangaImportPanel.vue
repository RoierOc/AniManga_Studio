<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { api } from '@/lib/api'
import ImportImpact from './ImportImpact.vue'
import Select from '@/components/ui/Select.vue'
import { useWorkshopStore } from '@/stores/workshop'
import { useMangaStore } from '@/stores/manga'
import MangaCard from '@/components/manga/MangaCard.vue'
import Icon from '@/components/ui/Icon.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Skeleton from '@/components/ui/Skeleton.vue'

const store = useWorkshopStore()
const manga = useMangaStore()
const props = defineProps({ target: { type: String, default: '' }, sourceMeta: { type: Object, default: null } })
const emit = defineEmits(['imported'])
const destination = ref(props.target)
const destinations = ref([])
const destinationsError = ref('')
const totalChapters = computed(() => store.stagedFiles.reduce((n, f) => n + f.chapters.length, 0))
const conflicts = computed(() => {
  const seen = new Set(), duplicates = new Set()
  for (const file of store.stagedFiles) for (const chapter of file.chapters) {
    const key = `${file.title.trim()} · ${Number(chapter.chapter)}`
    if (seen.has(key)) duplicates.add(key)
    seen.add(key)
  }
  return [...duplicates]
})

const impact = ref(null), impactLoading = ref(false), impactError = ref('')
let impactRevision = 0, impactTimer
const impactSpecs = computed(() => store.stagedFiles.map(f => ({ token: f.token, title: f.title, chapters: f.chapters.map(c => ({ chapter: c.chapter })) })))
const impactBlocked = computed(() => !impact.value || impactLoading.value || !!impactError.value || ['existing','conflict','invalid'].some(k => impact.value.counts[k] > 0))
async function loadImpact() {
  const revision = ++impactRevision
  impactLoading.value = true; impactError.value = ''; impact.value = null
  try {
    const data = await api.post('/api/import/impact', { files: impactSpecs.value })
    if (revision === impactRevision) {
      if (!data?.counts || !Array.isArray(data.rows)) throw new Error('Respuesta no válida')
      impact.value = data
    }
  } catch (e) { if (revision === impactRevision) impactError.value = e.message }
  finally { if (revision === impactRevision) impactLoading.value = false }
}
watch(impactSpecs, () => {
  clearTimeout(impactTimer); impactRevision++; impact.value = null; impactError.value = ''
  if (store.stagedFiles.length) { impactLoading.value = true; impactTimer = setTimeout(loadImpact, 300) }
  else impactLoading.value = false
}, { deep: true, immediate: true, flush: 'sync' })
onUnmounted(() => { clearTimeout(impactTimer); impactRevision++ })
const dragging = ref(false)
const showGrid = ref(false)
const anchorStart = ref('')
const renumBase = ref('')

const ARCHIVE_RE = /\.(cbz|cbr|zip|rar)$/i
const st = computed(() => store.staged)
const chapterList = ref(null)

async function editImpact(token, index) {
  const file = store.stagedFiles.find(item => item.token === token)
  if (!file || store.committing) return
  chooseFile(file)
  await nextTick()
  const input = chapterList.value?.querySelectorAll('input')[index]
  input?.scrollIntoView({ block: 'nearest' })
  input?.focus({ preventScroll: true })
}

function takeFiles(list) {
  const files = Array.from(list || []).filter(f => ARCHIVE_RE.test(f.name))
  if (files.length && !store.staged) store.analyzeFiles(files, destination.value)
}
function onDrop(e) { dragging.value = false; takeFiles(e.dataTransfer?.files) }
function onInputChange(e) { takeFiles(e.target.files); e.target.value = '' }
function chooseTarget(title) { destination.value = title; store.setTarget(title) }
function chooseFile(file) { showGrid.value = false; anchorStart.value = ''; renumBase.value = ''; store.selectFile(file) }

function reset() { showGrid.value = false; anchorStart.value = ''; renumBase.value = ''; store.cancelStaged() }
async function doCommit() {
  if (impactBlocked.value) return
  const source = props.sourceMeta || destinations.value.find(m => m.name === destination.value)?.source_meta
  if (await store.commit(source)) {
    manga.libraryDirty++
    if (props.target && manga.current) {
      manga.current.id = props.target
      manga.current.trackedOnly = false; manga.current.mdOnly = false
      await manga._refreshChapters()
    }
    emit('imported'); reset()
  }
}

onMounted(async () => {
  if (props.target && !store.committing && !store.analyzing) store.cancelStaged()
  if (!props.target) {
    store.loadList()
    try {
      const [local, tracked] = await Promise.all([api.get('/api/library'), api.get('/api/mangadex/local_library')])
      const entries = new Map(local.map(m => [m.name, m]))
      for (const m of tracked) if (!entries.has(m.title)) entries.set(m.title, { name: m.title, source_meta: m.source_meta })
      destinations.value = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name))
    } catch { destinationsError.value = 'No se pudo cargar la biblioteca. Reabre la importación para reintentar.' }
  }
})
onUnmounted(() => { if (!store.committing) store.cancelStaged() })
</script>

<template>
  <div class="view" data-manga-import>
    <header v-if="!target" class="hero stagger">
      <div class="hero__head" style="--i:0">
        <p class="hero__eyebrow"><span class="hero__tick" /> IMPORTA TUS PROPIOS MANGAS</p>
        <h1 class="hero__title">Taller</h1>
        <p class="hero__sub">Importa uno o varios CBR/CBZ. Revisa sus capítulos y añádelos a una obra existente o crea un manga nuevo.</p>
      </div>
    </header>
    <p v-if="target" class="pv__destination pv__destination--fixed">Los capítulos se añadirán a <strong>{{ target }}</strong>, conservando su fuente y los capítulos existentes.</p>
    <div v-else class="pv__destination">
      <label>Destino de la importación</label>
      <Select :model-value="destination" :disabled="store.analyzing || store.committing" :options="[{ value: '', label: 'Crear manga nuevo' }, ...destinations.map(m => ({ value: m.name, label: m.name }))]" aria-label="Destino de la importación" block @change="chooseTarget" />
      <p v-if="destinationsError" role="alert">{{ destinationsError }}</p>
    </div>

    <!-- ── Paso 1: dropzone ────────────────────────────────────────────── -->
    <div v-if="!st" class="dz" :class="{ 'is-drag': dragging }"
         @dragover.prevent="dragging = true" @dragleave.prevent="dragging = false" @drop.prevent="onDrop">
      <template v-if="store.analyzing || store.committing">
        <Spinner :size="26" />
        <p class="dz__title">{{ store.committing ? 'Finalizando la importación…' : 'Analizando capítulos…' }}</p>
        <p v-if="store.analyzing" class="dz__hint">Archivo {{ store.analyzedCount + 1 }} de {{ store.analyzingTotal }} · detectando los cortes</p>
      </template>
      <template v-else>
        <Icon name="upload" :size="28" class="dz__ic" />
        <p class="dz__title">Arrastra tus archivos CBR / CBZ</p>
        <p class="dz__hint">o</p>
        <label class="dz__browse">
          Elegir archivos
          <input type="file" multiple accept=".cbz,.cbr,.zip,.rar" class="dz__input" @change="onInputChange" />
        </label>
        <p class="dz__rangehint">Detecta los capítulos solo; no escribe nada hasta que confirmes.</p>
      </template>
    </div>

    <!-- ── Paso 2: previsualización / confirmación ─────────────────────── -->
    <div v-else class="pv">
      <p class="pv__destination pv__destination--fixed" aria-live="polite"><strong>{{ totalChapters }} capítulos detectados en total</strong> en {{ store.stagedFiles.length }} archivo(s). Revisa cada tomo antes de confirmar.</p>
      <nav v-if="store.stagedFiles.length > 1" class="pv__files" aria-label="Archivos para revisar">
        <button v-for="file in store.stagedFiles" :key="file.token" class="btn-xs" :aria-pressed="st.token === file.token" @click="chooseFile(file)">{{ file.filename }} · {{ file.chapters.length }} cap.</button>
      </nav>
      <div class="pv__top">
        <input v-model="st.title" :readonly="!!destination" aria-label="Título de la serie" type="text" placeholder="Título de la serie…" class="pv__title" />
        <button class="pv__x" :disabled="store.committing" aria-label="Cancelar importación" data-tip="Cancelar" @click="reset"><Icon name="close" :size="16" /></button>
      </div>

      <div class="pv__meta">
        <span class="pv__file"><Icon name="folder" :size="13" /> {{ st.filename }}</span>
        <span class="pv__badge" :class="`pv__badge--${st.method}`">{{ store.methodLabel }}</span>
        <span class="muted">Este archivo: {{ st.count }} págs · {{ st.chapters.length }} cap.</span>
      </div>

      <!-- Archivo plano: ofrecer anclado por contenido -->
      <div v-if="st.method === 'flat'" class="pv__flat">
        <p><Icon name="spark" :size="13" /> No detecté estructura de capítulos en los nombres. Indica en qué capítulo empieza el tomo y lo detecto por <strong>contenido</strong>, o ajusta los cortes a mano abajo.</p>
        <div class="pv__flatrow">
          <input v-model="anchorStart" type="number" min="0" step="1" placeholder="empieza en cap…" class="pv__numin" />
          <button class="btn-xs btn-xs--accent" :disabled="st.busy || !anchorStart" @click="store.anchor(anchorStart)">
            <Spinner v-if="st.busy" :size="14" tone="light" /> Auto-detectar por contenido
          </button>
        </div>
      </div>

      <ImportImpact :data="impact" :files="store.stagedFiles" :loading="impactLoading" :error="impactError"
                    :editing="store.committing" @retry="loadImpact" @edit="editImpact" />

      <!-- Lista de capítulos detectados -->
      <div class="pv__tools">
        <span class="muted">Capítulos detectados — confirma o ajusta:</span>
        <div class="pv__renum">
          <input v-model="renumBase" type="number" step="1" placeholder="nº 1er cap" class="pv__numin pv__numin--sm" />
          <button class="btn-xs" :disabled="!renumBase" @click="store.renumberFrom(renumBase)" data-tip="Renumerar todos los capítulos desde este número">↻ Renumerar</button>
          <button class="btn-xs" @click="showGrid = !showGrid">{{ showGrid ? 'Ocultar' : 'Ajustar' }} cortes</button>
        </div>
      </div>

      <ul ref="chapterList" class="pv__chaps">
        <li v-for="(c, i) in st.chapters" :key="c.start" class="pv__chap">
          <img :src="store.thumbUrl(c.start)" class="pv__thumb" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer" />
          <div class="pv__chinfo">
            <label class="pv__chlabel">Cap.
              <input :value="c.chapter" @input="store.setChapterNum(i, $event.target.value)" class="pv__numin pv__numin--sm" />
            </label>
            <span class="muted">{{ c.count }} págs · pág {{ c.start + 1 }}–{{ c.start + c.count }}</span>
          </div>
          <button v-if="i > 0" class="pv__merge" data-tip="Unir con el capítulo anterior" @click="store.toggleCut(c.start)"><Icon name="close" :size="12" /></button>
        </li>
      </ul>

      <!-- Editor de cortes manual (N4) -->
      <div v-if="showGrid" class="pv__grid">
        <p class="pv__gridhint">Haz clic en una página para marcarla como <strong>inicio de capítulo</strong> (✂) o quitar el corte. El borde cian marca portada.</p>
        <div class="pv__cells">
          <button v-for="idx in st.count" :key="idx - 1" class="pv__cell"
                  :class="{ 'is-start': st.chapters.some(c => c.start === idx - 1), 'is-cover': st.cover === idx - 1 }"
                  @click="store.toggleCut(idx - 1)" @contextmenu.prevent="store.setCover(idx - 1)"
                  :data-tip="`Página ${idx} · clic: corte · clic derecho: portada`">
            <img :src="store.thumbUrl(idx - 1)" class="pv__cellimg" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer" />
            <span v-if="st.chapters.some(c => c.start === idx - 1)" class="pv__cellbadge">✂</span>
            <span v-else-if="st.cover === idx - 1" class="pv__cellbadge pv__cellbadge--cov">★</span>
            <span class="pv__cellnum">{{ idx }}</span>
          </button>
        </div>
      </div>

      <div class="pv__actions">
        <button class="dz__browse" :disabled="store.committing" @click="reset">Cancelar</button>
        <button class="dz__go" :disabled="impactBlocked || store.committing || store.analyzing || conflicts.length > 0 || store.stagedFiles.some(f => f.busy || !f.title.trim() || !f.chapters.length)" @click="doCommit">
          <Spinner v-if="store.committing" :size="14" tone="light" /><Icon v-else name="spark" :size="15" />
          Añadir {{ totalChapters }} capítulos en total
        </button>
      </div>
    </div>
    <p v-if="conflicts.length" class="pv__error" role="alert">Capítulos repetidos entre archivos: {{ conflicts.join(', ') }}. Ajusta su numeración antes de importar.</p>
    <p v-if="store.importError" class="pv__error" role="alert">{{ store.importError }}</p>

    <!-- ── Importados ──────────────────────────────────────────────────── -->
    <template v-if="!target">
    <h2 class="sect">Importados</h2>
    <div v-if="store.loading" class="grid">
      <Skeleton v-for="n in 4" :key="n" variant="poster" />
    </div>
    <ErrorState v-else-if="store.loadError && !store.items.length"
                title="No se pudo cargar el Taller." :detail="store.loadError"
                @retry="store.loadList()" />
    <EmptyState v-else-if="!store.items.length" icon="upload" title="Aún no has importado nada."
                hint="Sube un archivo arriba para empezar." />
    <div v-else class="grid">
      <MangaCard v-for="m in store.items" :key="m.id" :manga="m" @open="manga.open(m)" />
    </div>
    </template>
  </div>
</template>

<style scoped>
.view { padding: var(--s-4) var(--s-6) var(--s-8); max-width: var(--content-max); margin: 0 auto; }
.pv__destination { display: grid; gap: var(--s-2); margin-bottom: var(--s-4); font-size: var(--fs-sm); color: var(--ink-soft); }
.pv__destination--fixed { display: block; line-height: 1.6; }
.pv__files { display: flex; gap: var(--s-2); flex-wrap: wrap; margin-bottom: var(--s-4); }
.pv__files [aria-pressed="true"] { color: var(--azure-bright); border-color: var(--azure); }
.pv__error { color: var(--coral); font-size: var(--fs-sm); margin-top: var(--s-3); }

.hero { padding: var(--s-5) 0 var(--s-6); }
.hero__eyebrow { display: flex; align-items: center; gap: var(--s-2); font-family: var(--font-mono); font-size: var(--fs-2xs); letter-spacing: var(--tracking-caps); color: var(--azure); margin-bottom: var(--s-2); }
.hero__tick { width: 0.875rem; height: 1px; background: var(--azure); box-shadow: 0 0 8px var(--azure-glow); }
.hero__title { font-size: var(--fs-3xl); }
.hero__sub { margin-top: var(--s-2); color: var(--ink-faint); font-size: var(--fs-sm); max-width: 42rem; }

/* ── Dropzone ─────────────────────────────────────────────────────────── */
.dz { display: flex; flex-direction: column; align-items: center; gap: var(--s-2); padding: var(--s-7) var(--s-5); border: 1.5px dashed var(--line-strong); border-radius: var(--r-lg); background: var(--surface); text-align: center; transition: border-color var(--t-fast), background var(--t-fast); }
.dz.is-drag { border-color: var(--azure); background: var(--azure-haze); }
.dz__ic { color: var(--ink-faint); }
.dz.is-drag .dz__ic { color: var(--azure); }
.dz__title { font-size: var(--fs-md); font-weight: 500; }
.dz__hint { font-size: var(--fs-xs); color: var(--ink-faint); }
.dz__browse { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); border-radius: var(--r-pill); border: 1px solid var(--line); color: var(--azure-bright); font-size: var(--fs-sm); font-weight: 500; cursor: pointer; transition: all var(--t-fast); }
.dz__browse:hover { border-color: var(--azure); background: var(--azure-haze); }
.dz__input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
.dz__rangehint { font-size: var(--fs-2xs); color: var(--ink-faint); margin-top: var(--s-1); }
.dz__form { display: flex; gap: var(--s-2); width: 100%; max-width: 28rem; margin-top: var(--s-3); }
.dz__go { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-2) var(--s-4); border-radius: var(--r-md); background: var(--azure); color: #fff; font-size: var(--fs-sm); font-weight: 500; box-shadow: var(--glow-azure); transition: opacity var(--t-fast); white-space: nowrap; }
.dz__go:disabled { opacity: .45; box-shadow: none; }

/* ── Previsualización ─────────────────────────────────────────────────── */
.pv { border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--surface); padding: var(--s-5); }
.pv__top { display: flex; gap: var(--s-2); align-items: center; }
.pv__title { flex: 1; padding: var(--s-2) var(--s-3); border-radius: var(--r-md); background: var(--surface-2); border: 1px solid var(--line); color: var(--ink); font-size: var(--fs-md); font-weight: 500; }
.pv__title:focus { outline: none; border-color: var(--azure); box-shadow: 0 0 0 3px var(--azure-haze); }
.pv__x { color: var(--ink-faint); padding: var(--s-2); border-radius: var(--r-sm); }
.pv__x:hover { color: var(--coral); background: var(--surface-2); }

.pv__meta { display: flex; align-items: center; gap: var(--s-3); flex-wrap: wrap; margin-top: var(--s-3); font-size: var(--fs-xs); }
.pv__file { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-soft); }
.pv__badge { padding: 2px var(--s-2); border-radius: var(--r-pill); font-size: var(--fs-2xs); font-weight: 600; background: var(--azure-haze); color: var(--azure-bright); }
.pv__badge--flat { background: color-mix(in oklab, var(--coral) 18%, transparent); color: var(--coral); }
.pv__badge--filenames, .pv__badge--comicinfo { background: color-mix(in oklab, var(--jade) 18%, transparent); color: var(--jade); }

.pv__flat { margin-top: var(--s-4); padding: var(--s-3); border-radius: var(--r-md); background: var(--surface-2); font-size: var(--fs-xs); color: var(--ink-soft); }
.pv__flat p { display: flex; gap: var(--s-2); align-items: flex-start; }
.pv__flatrow { display: flex; gap: var(--s-2); align-items: center; margin-top: var(--s-2); }

.pv__tools { display: flex; align-items: center; justify-content: space-between; gap: var(--s-2); flex-wrap: wrap; margin-top: var(--s-4); margin-bottom: var(--s-2); font-size: var(--fs-xs); }
.pv__renum { display: flex; align-items: center; gap: var(--s-2); }
.pv__numin { width: 7rem; padding: var(--s-1) var(--s-2); font-size: var(--fs-xs); border-radius: var(--r-sm); background: var(--surface-2); border: 1px solid var(--line); color: var(--ink); }
.pv__numin--sm { width: 3.6rem; text-align: center; }
.btn-xs { padding: var(--s-1) var(--s-2); border-radius: var(--r-sm); border: 1px solid var(--line); font-size: var(--fs-2xs); color: var(--ink-soft); white-space: nowrap; }
.btn-xs:hover { border-color: var(--azure); color: var(--azure-bright); }
.btn-xs--accent { background: var(--azure); color: #fff; border-color: transparent; display: inline-flex; align-items: center; gap: var(--s-2); }
.btn-xs:disabled { opacity: .45; }

.pv__chaps { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: var(--s-2); }
.pv__chap { display: flex; align-items: center; gap: var(--s-2); padding: var(--s-2); border-radius: var(--r-md); background: var(--surface-2); border: 1px solid var(--line); position: relative; }
.pv__thumb { width: 2.6rem; height: 3.7rem; object-fit: cover; border-radius: var(--r-sm); flex-shrink: 0; background: var(--surface); }
.pv__chinfo { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pv__chlabel { font-size: var(--fs-xs); font-weight: 500; display: inline-flex; align-items: center; gap: 4px; }
.pv__merge { position: absolute; top: 4px; right: 4px; color: var(--ink-faint); padding: 2px; border-radius: var(--r-sm); }
.pv__merge:hover { color: var(--coral); background: var(--surface); }

.pv__grid { margin-top: var(--s-4); padding-top: var(--s-3); border-top: 1px solid var(--line); }
.pv__gridhint { font-size: var(--fs-2xs); color: var(--ink-faint); margin-bottom: var(--s-2); }
.pv__cells { display: grid; grid-template-columns: repeat(auto-fill, minmax(4.5rem, 1fr)); gap: var(--s-2); max-height: 26rem; overflow-y: auto; padding: 2px; }
.pv__cell { position: relative; border-radius: var(--r-sm); overflow: hidden; border: 2px solid transparent; aspect-ratio: 2/3; background: var(--surface-2); cursor: pointer; }
.pv__cell:hover { border-color: var(--line-strong); }
.pv__cell.is-start { border-color: var(--azure); }
.pv__cell.is-cover { border-color: var(--azure-bright); }
.pv__cellimg { width: 100%; height: 100%; object-fit: cover; display: block; }
.pv__cellbadge { position: absolute; top: 2px; left: 2px; background: var(--azure); color: #fff; font-size: 0.625rem; line-height: 1; padding: 2px 4px; border-radius: var(--r-sm); }
.pv__cellbadge--cov { background: var(--azure-bright); }
.pv__cellnum { position: absolute; bottom: 2px; right: 3px; font-size: 0.5625rem; color: #fff; text-shadow: 0 1px 2px #000; }

.pv__actions { display: flex; justify-content: flex-end; gap: var(--s-2); margin-top: var(--s-5); }

/* ── Grid de importados ───────────────────────────────────────────────── */
.sect { font-size: var(--fs-lg); margin: var(--s-7) 0 var(--s-4); }
/* Ancho base propio; el resto de la rejilla (densidad, hueco, móvil) vive en base.css */
.grid { --card-min: 14.0625rem; }

@media (max-width: 540px) {
  .view { padding: var(--s-3) var(--s-4) var(--s-8); }
}
</style>
