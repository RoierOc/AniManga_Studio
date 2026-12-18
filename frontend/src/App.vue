<script setup>
import { computed, onErrorCaptured, ref, watch, onMounted, onUnmounted } from 'vue'
import { useUiStore, VIEWS } from '@/stores/ui'
import { useSubBatchStore } from '@/stores/subbatch'
import { useNovelsStore } from '@/stores/novels'
import { useMangadexStore } from '@/stores/mangadex'
import { useMangaStore } from '@/stores/manga'
import { lazyView, esFalloDeChunk } from '@/lib/lazyView'
import { useAnimeStore } from '@/stores/anime'
import Icon from '@/components/ui/Icon.vue'
import { usePrisma } from '@/lib/usePrisma'
import Sidebar from '@/components/layout/Sidebar.vue'
import TopBar from '@/components/layout/TopBar.vue'
import TitleBar from '@/components/layout/TitleBar.vue'
import { isNative, onMessage } from '@/lib/nativeBridge'
import { useDocTitle } from '@/lib/docTitle'
import { useTaskbarProgress } from '@/lib/taskbar'
import { useEpisodePreviewWarmup } from '@/lib/animeHover'
import { supportsVT } from '@/lib/vt'
import Toaster from '@/components/ui/Toaster.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import TagPicker from '@/components/ui/TagPicker.vue'
import FileDropZone from '@/components/ui/FileDropZone.vue'
import ActivityDrawer from '@/components/ui/ActivityDrawer.vue'
const ShortcutsModal = lazyView(() => import('@/components/ui/ShortcutsModal.vue'))
const Retrospective = lazyView(() => import('@/views/home/Retrospective.vue'))
import CommandPalette from '@/components/ui/CommandPalette.vue'
import MangaNav from '@/components/manga/MangaNav.vue'
import MangaModal from '@/components/manga/MangaModal.vue'
const MdDetailModal = lazyView(() => import('@/components/manga/MdDetailModal.vue'))
import Reader from '@/components/manga/Reader.vue'
import NovelReader from '@/components/manga/NovelReader.vue'
const NovelModal = lazyView(() => import('@/components/manga/NovelModal.vue'))
const NovelBrowse = lazyView(() => import('@/components/manga/NovelBrowse.vue'))
const TaskDetailDialog = lazyView(() => import('@/components/ui/TaskDetailDialog.vue'))
const SubBatchModal = lazyView(() => import('@/components/subtitle/SubBatchModal.vue'))
// Player WEB (legado): lazy — arrastra hls.js + jassub (+wasm), y en la app nativa no se usa
// nunca. Eager metía ~medio MB en el chunk de entrada de cada arranque.
const PlayerOverlay = lazyView(() => import('@/components/anime/PlayerOverlay.vue'))
import NativePlayerOverlay from '@/components/anime/NativePlayerOverlay.vue'
import PlaceholderView from '@/views/PlaceholderView.vue'
import Showcase from '@/components/media/Showcase.vue'

// Views are code-split into their own chunks (loaded on demand) to shrink the initial
// bundle — the Anime Studio especially pulls in a lot. LibraryView stays eager since it
// is the most common landing view.
// HomeView (Portada) es AHORA la vista de aterrizaje → eager. Nunca lazy: un chunk diferido en
// la primera vista es un parpadeo en blanco en cada arranque, y además la deja expuesta al fallo
// de chunk muerto que documenta `lib/lazyView.js`.
// LibraryHub (Biblioteca: pestañas Descargados/Locales + Importar) sigue eager: contiene
// LibraryView y es la segunda más visitada. Explorar (MangaDex/Fuentes) y el resto van lazy.
import HomeView from '@/views/home/HomeView.vue'
import LibraryHub from '@/views/LibraryHub.vue'
const ExploreView  = lazyView(() => import('@/views/ExploreView.vue'))
const DiscoverView = lazyView(() => import('@/views/manga/Discover.vue'))
const WorkshopView = lazyView(() => import('@/views/WorkshopView.vue'))
const ActivityView = lazyView(() => import('@/views/ActivityView.vue'))
const HistoryCalendar = lazyView(() => import('@/views/HistoryCalendar.vue'))
const MediaView    = lazyView(() => import('@/views/media/MediaStudio.vue'))
const AnimeStudio  = lazyView(() => import('@/views/anime/AnimeStudio.vue'))
const SettingsView = lazyView(() => import('@/views/SettingsView.vue'))
const KitchenView  = lazyView(() => import('@/views/KitchenView.vue'))

const prisma = usePrisma()
const compact = window.matchMedia('(max-width: 860px)')
const narrow = ref(compact.matches)
const horizontal = computed(() => prisma.value && !narrow.value)
const palette = ref(null)
function onResize() { narrow.value = compact.matches }
compact.addEventListener('change', onResize)
onUnmounted(() => compact.removeEventListener('change', onResize))
watch(horizontal, () => { ui.sidebarMobileOpen = false })

const ui = useUiStore()
const manga = useMangaStore()
const novels = useNovelsStore()
const dex = useMangadexStore()
const batches = useSubBatchStore()
// El seguimiento SSE permanece activo incluso antes de abrir el panel de subtítulos.
watch(() => manga.subtitleBatches, jobs => batches.syncBatches(jobs), { immediate: true })

// Una vez abiertos, conservan su estado, transición de salida y restauración del foco.
const afterFirstOpen = source => computed(previous => previous || !!source())
const showBatchPanel = afterFirstOpen(() => batches.open)
const showDexPanel = afterFirstOpen(() => dex.detail)
const showNovelPanel = afterFirstOpen(() => novels.detail)
const showNovelBrowse = afterFirstOpen(() => novels.browseOpen)
const showShortcuts = afterFirstOpen(() => ui.showShortcuts)
const showTaskDetail = afterFirstOpen(() => ui.activityTask)

// La ventana (y con ella la barra de tareas y Alt-Tab) dice QUÉ estás haciendo, no sólo cómo se
// llama la app. Ver lib/docTitle.js.
const { title: docTitle } = useDocTitle()
watch(docTitle, (t) => { document.title = t }, { immediate: true })

// Progreso de descargas/escalado DENTRO del icono de la barra de tareas. Fuera de la shell
// nativa no hace nada. Ver lib/taskbar.js.
useTaskbarProgress(manga)

// Dentro de la shell nativa (WebView2 sin marco) pintamos nuestra propia barra de
// título. La clase en <html> activa el hueco superior (--titlebar-h) global.
const native = isNative()
if (native) document.documentElement.classList.add('native-shell')

// Marca <html> cuando estamos en pantalla completa (ventana borderless del lector/F11 O
// el fullscreen propio del reproductor nativo). La CSS usa `native-fs` para ocultar la
// barra de título SOLO en fullscreen; mientras la ventana esté normal la barra queda por
// encima de los overlays inmersivos (lector/player) para poder arrastrar la ventana.
const _anime = useAnimeStore()
useEpisodePreviewWarmup(() => _anime.continueWatching,
  () => !manga.current && !_anime.loading && !_anime.nativePlayer && !_anime.player,
  () => ui.hiddenModeActive)
watch(
  () => ui.fullscreen || _anime.nativeFullscreen,
  (fs) => document.documentElement.classList.toggle('native-fs', fs),
  { immediate: true },
)

function onGlobalKey(e) {
  // F11: pantalla completa, en cualquier contexto. Si hay player nativo abierto
  // alterna el suyo; si no, el fullscreen unificado (lector/ventana). Se captura
  // siempre (incluso en inputs) para no ceder al fullscreen del navegador/SO.
  if (e.key === 'F11') {
    e.preventDefault()
    try {
      const a = useAnimeStore()
      if (a.nativePlayer || a.nativeFullscreen) { a.toggleNativeFullscreen(); return }
    } catch {}
    ui.toggleFullscreen()
    return
  }
  const tag = (e.target?.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return
  // Alt+← / Alt+→ = atrás/adelante, como en cualquier navegador. Además es el TERCER camino por
  // el que puede llegar un botón lateral del ratón: hay drivers (Logitech, Razer…) que en vez de
  // emitir XBUTTON lo mapean a esta combinación de teclas.
  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault()
    if (e.key === 'ArrowLeft') window.history.back()
    else window.history.forward()
    return
  }
  if (e.key === '?') { e.preventDefault(); ui.showShortcuts = !ui.showShortcuts }
  else if (e.key === 'Escape' && ui.showShortcuts) ui.showShortcuts = false
}

// Botones laterales del ratón → historial (atrás/adelante). En la shell nativa el
// evento llega por IPC desde Rust; en navegador los botones ya navegan de serie.
let _offNav = null
let _lastNav = 0
function onNavigate(d) {
  if (!d || d.event !== 'navigate') return
  /* Una sola pulsación puede llegar DOS veces: Windows sintetiza el WM_APPCOMMAND a partir del
     WM_XBUTTONUP, así que un ratón que emite XBUTTON dispara los dos caminos del shell. Se
     arregla en Rust (que ya se traga el UP), pero esta guarda cubre además a los drivers que
     mandan las dos cosas por su cuenta — y funciona sin recompilar. 250 ms: por debajo de lo que
     tarda nadie en pulsar atrás dos veces a propósito. */
  const t = Date.now()
  if (t - _lastNav < 250) return
  _lastNav = t
  if (d.dir === 'back') window.history.back()
  else if (d.dir === 'forward') window.history.forward()
}
// El usuario puede salir del fullscreen del navegador con Esc/F11 del SO → sincroniza.
function onFsChange() { ui._syncFullscreen(!!document.fullscreenElement) }
onMounted(() => {
  ui.initNav()   // capture the landing view as the first history entry (before any nav),
                 // so browser back/forward traverses the whole app, not just details.
  manga.init()
  ui.refreshHiddenStatus()   // sincroniza el modo Biblioteca Oculta con el backend
  const anime = useAnimeStore()
  anime.reportCaps()  // qué códecs decodifica este navegador → log backend
  // gancho de depuración local (app 100% local): permite drivear los stores
  // desde CDP/consola para diagnosticar el player sin tocar la UI
  window.__stores = { anime, manga, ui }
  window.addEventListener('keydown', onGlobalKey)
  document.addEventListener('fullscreenchange', onFsChange)
  _offNav = onMessage(onNavigate)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onGlobalKey)
  document.removeEventListener('fullscreenchange', onFsChange)
  if (_offNav) _offNav()
})

// Every sidebar view has a real component below; the PlaceholderView is only a
// defensive fallback and should never render in normal use.
const meta = computed(() => VIEWS.flatMap(g => g.items).find(i => i.id === ui.currentView))

const VIEW_COMPONENTS = { home: HomeView, library: LibraryHub, discover: DiscoverView, explore: ExploreView, workshop: WorkshopView, activity: ActivityView, historyCalendar: HistoryCalendar, anime: AnimeStudio, media: MediaView, settings: SettingsView, kitchen: KitchenView }
const activeComponent = computed(() => VIEW_COMPONENTS[ui.currentView] || null)

// Error boundary: a render error in any view/modal shows a recoverable panel instead of
// a blank white screen. "Reintentar" remounts the view; "Recargar" does a hard reload.
const crash = ref(null)
const crashKey = ref(0)
// Un chunk que no llegó NO se arregla remontando (el navegador memoriza el módulo fallido):
// ofrecer «Reintentar» ahí es prometer algo imposible. Ver `lib/lazyView.js`.
const chunkRoto = computed(() => esFalloDeChunk(crash.value?.message))
onErrorCaptured((err, _inst, info) => {
  console.error('[boundary]', info, err)
  crash.value = { message: String(err?.message || err), info }
  return false   // stop propagation
})
function retry() {
  crash.value = null
  crashKey.value++   // force a fresh remount of the content
}
function reload() { window.location.reload() }
// Navigating away from a broken view clears the error.
watch(() => ui.currentView, () => { crash.value = null })
</script>

<template>
  <div class="shell">
    <TitleBar v-if="native" />
    <Sidebar v-if="!horizontal" />
    <div
      v-if="ui.sidebarMobileOpen"
      class="scrim-mobile"
      @click="ui.sidebarMobileOpen = false"
    />

    <div class="shell__main">
      <TopBar :horizontal="horizontal">
        <Sidebar v-if="horizontal" horizontal @search="palette?.show()" />
      </TopBar>
      <main class="shell__content">
        <MangaNav v-if="ui.currentView === 'discover' || ui.currentView === 'explore'" />
        <div v-if="crash" class="crash">
          <div class="crash__glyph"><Icon name="alert" :size="38" /></div>
          <h2>Algo salió mal en esta vista</h2>
          <p class="crash__msg">{{ chunkRoto ? 'No se pudo descargar esta parte de la app.' : crash.message }}</p>
          <div class="crash__actions">
            <button v-if="!chunkRoto" class="crash__btn crash__btn--accent" @click="retry"><Icon name="refresh" :size="14" /> Reintentar</button>
            <button class="crash__btn" :class="{ 'crash__btn--accent': chunkRoto }" @click="reload">Recargar la app</button>
          </div>
          <p class="crash__hint">
            {{ chunkRoto ? 'Suele pasar si la app se actualizó con esta pestaña abierta; al recargar se arregla.'
                         : 'O elige otra sección en la barra lateral.' }}
          </p>
        </div>
        <!-- Con View Transitions el swap entre secciones lo anima el navegador
             (crossfade + morph de elementos compartidos como el póster); la
             <Transition out-in> de Vue retrasaría el montaje y la captura del
             "después" saldría vacía. Sin soporte, swap Vue como antes. -->
        <template v-else-if="supportsVT">
          <component :is="activeComponent" v-if="activeComponent" :key="ui.currentView + '_' + crashKey" />
          <PlaceholderView v-else :key="ui.currentView" :label="meta?.label" :icon="meta?.icon" />
        </template>
        <Transition v-else name="view" mode="out-in">
          <component :is="activeComponent" v-if="activeComponent" :key="ui.currentView + '_' + crashKey" />
          <PlaceholderView v-else :key="ui.currentView" :label="meta?.label" :icon="meta?.icon" />
        </Transition>
      </main>
    </div>

    <MangaModal />
    <!-- La ficha de MangaDex (con «Añadir a la biblioteca») vivía DENTRO de Explorar, así que sólo
         se podía añadir una obra estando allí. Ahora es global: el puente manga⇄anime la abre
         desde la ficha de un anime sin sacarte de donde estás. -->
    <MdDetailModal v-if="showDexPanel" />
    <Reader />
    <NovelModal v-if="showNovelPanel" />
    <NovelBrowse v-if="showNovelBrowse" />
    <SubBatchModal v-if="showBatchPanel" />
    <TaskDetailDialog v-if="showTaskDetail" />
    <NovelReader />
    <!-- Solo se monta (y se descarga su chunk) cuando de verdad se abre el player web. -->
    <PlayerOverlay v-if="_anime.player" />
    <NativePlayerOverlay />
    <ActivityDrawer />
    <CommandPalette ref="palette" />
    <ShortcutsModal v-if="showShortcuts" />
    <Retrospective v-if="ui.showRetro" @close="ui.showRetro = false" />
    <ConfirmDialog />
    <TagPicker />
    <FileDropZone />
    <Showcase />
    <Toaster />
  </div>
</template>

<style scoped>
.shell { display: flex; min-height: 100vh; }
.shell__main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.shell__content { flex: 1; }

.scrim-mobile {
  position: fixed; inset: 0; z-index: calc(var(--z-topbar) + 1);
  background: rgba(7, 10, 18, 0.6); backdrop-filter: blur(2px);
  animation: fade var(--t-base);
}

/* error boundary fallback */
.crash { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 70vh; text-align: center; gap: var(--s-3); padding: var(--s-6); }
.crash__glyph { width: 5.25rem; height: 5.25rem; display: grid; place-items: center; border-radius: var(--r-lg); color: var(--coral); background: color-mix(in srgb, var(--coral) 12%, transparent); border: 1px solid color-mix(in srgb, var(--coral) 30%, transparent); }
.crash h2 { font-size: var(--fs-2xl); }
.crash__msg { color: var(--ink-faint); font-family: var(--font-mono); font-size: var(--fs-xs); max-width: 35rem; word-break: break-word; }
.crash__actions { display: flex; gap: var(--s-3); margin-top: var(--s-2); }
.crash__btn { display: inline-flex; align-items: center; gap: 0.375rem; padding: var(--s-3) var(--s-5); border-radius: var(--r-md); font-size: var(--fs-sm); font-weight: 600; color: var(--ink-soft); border: 1px solid var(--line-2); transition: all var(--t-fast); }
.crash__btn:hover { color: var(--ink); border-color: var(--line-strong); }
.crash__btn--accent { background: var(--azure); color: #fff; border-color: transparent; }
.crash__btn--accent:hover { background: var(--azure-bright); color: #fff; }
.crash__hint { color: var(--ink-ghost); font-size: var(--fs-xs); margin-top: var(--s-2); }

/* view crossfade + lift */
.view-enter-active { transition: all var(--t-slow) var(--ease-silk); }
.view-leave-active { transition: all var(--t-fast) var(--ease-silk); }
.view-enter-from { opacity: 0; transform: translateY(10px); }
.view-leave-to   { opacity: 0; transform: translateY(-6px); }
</style>
