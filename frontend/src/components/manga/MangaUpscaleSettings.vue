<script setup>
import { computed, ref, watch } from 'vue'
import { useMangaStore } from '@/stores/manga'
import { useMangaUpscaleProfileStore } from '@/stores/mangaUpscaleProfile'
import { useUiStore } from '@/stores/ui'
import UpscaleModelPicker from './UpscaleModelPicker.vue'
import Select from '@/components/ui/Select.vue'
import ErrorState from '@/components/ui/ErrorState.vue'
import Spinner from '@/components/ui/Spinner.vue'

const lab = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-prisma-lab')
const manga = useMangaStore()
const profiles = useMangaUpscaleProfileStore()
const ui = useUiStore()
const eco = ref(true)
const color = ref('')
const busy = computed(() => profiles.busy || manga.modelChanging)
const colors = computed(() => Object.keys(manga.modelsColor).filter(k => manga.modelsColor[k]))
const seed = computed(() => profiles.profile || { model: manga.activeModel, color_model: manga.colorModel || colors.value[0] || null, eco: manga.eco })
watch(seed, value => { eco.value = value.eco; color.value = value.color_model || '' }, { immediate: true })
const colorValid = computed(() => !colors.value.length ? !color.value : colors.value.includes(color.value) && manga.modelsAvailable[color.value] !== false)
const settings = model => ({ model, color_model: color.value || null, eco: eco.value })
async function save(model) {
  if (await profiles.save(settings(model))) ui.toast('Perfil de escalado guardado para este manga', 'ok')
}
async function clear() {
  if (await profiles.clear()) ui.toast('Este manga vuelve a usar los ajustes generales', 'ok')
}
async function general(model) {
  const draft = settings(model)
  if (await manga.setModel(model)) {
    manga.setEco(draft.eco)
    manga.setColorModel(draft.color_model || '')
  }
}
function retry() { profiles.load(manga.current.id, ui.hiddenModeActive) }
</script>

<template>
  <div class="mus" :aria-busy="profiles.loading || busy">
    <p v-if="profiles.loading" class="mus__status" role="status"><Spinner :size="16" /> Cargando ajustes de este manga…</p>
    <ErrorState v-else-if="!profiles.ready" title="No se pudieron cargar los ajustes" :detail="profiles.error" @retry="retry" />
    <template v-else>
      <div class="mus__head">
        <p class="mus__hint">{{ profiles.profile ? 'Este manga usa un perfil propio.' : 'Este manga usa los ajustes generales.' }} {{ lab ? 'Prisma Lab · Perfil temporal, sin ejecutar la GPU.' : 'Los cambios solo afectan a nuevos trabajos.' }}</p>
        <button v-if="profiles.profile" class="mus__link" :disabled="busy" @click="clear">Usar ajustes generales</button>
      </div>
      <UpscaleModelPicker :key="`${profiles.scope}:${JSON.stringify(profiles.profile)}`" :models="manga.models" :colors="manga.modelsColor"
        :available="manga.modelsAvailable" :previews="manga.modelsPreviews" :model-value="seed.model"
        :busy="busy" :error="manga.modelsError" @retry="manga.loadModels">
        <template #actions="{ selected, valid }">
          <div class="mus__options">
            <label v-if="colors.length" class="mus__color">Páginas a color
              <Select v-model="color" :disabled="busy" :options="colors.map(k => ({ value: k, label: manga.models[k] }))" aria-label="Modelo para páginas a color" />
            </label>
            <label class="mus__eco"><input v-model="eco" type="checkbox" :disabled="busy" /> Modo eco <span>Deja margen al reproductor mientras escalas.</span></label>
          </div>
          <p v-if="!colorValid" class="mus__error" role="alert">El modelo a color del perfil no está disponible. Elige otro antes de guardar.</p>
          <p v-if="profiles.error" class="mus__error" role="alert">{{ profiles.error }}</p>
          <div class="mus__actions">
            <p class="mus__hint">Elegir y comparar no carga modelos ni inicia un escalado.</p>
            <button class="mus__link" :disabled="!valid || !colorValid" @click="general(selected)">Aplicar como ajustes generales</button>
            <button class="mus__save" :disabled="!valid || !colorValid" @click="save(selected)"><Spinner v-if="profiles.busy" :size="14" /> Guardar para este manga</button>
          </div>
        </template>
      </UpscaleModelPicker>
    </template>
  </div>
</template>

<style scoped>
.mus { min-width: 0; }
.mus__head, .mus__actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); justify-content: space-between; }
.mus__head { margin-bottom: var(--s-4); }
.mus__hint, .mus__status { font-size: var(--fs-xs); color: var(--ink-soft); line-height: 1.5; }
.mus__hint { max-width: 65ch; }
.mus__options { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-5); margin: var(--s-4) 0; padding-top: var(--s-4); border-top: 1px solid var(--line); }
.mus__color { display: grid; gap: var(--s-2); min-width: min(100%, 16rem); font-size: var(--fs-sm); color: var(--ink); }
.mus__eco { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2); font-size: var(--fs-sm); color: var(--ink); }
.mus__eco input { accent-color: var(--azure); }
.mus__eco span { width: 100%; font-size: var(--fs-xs); color: var(--ink-soft); }
.mus__actions .mus__hint { flex: 1 1 18rem; }
.mus__link { color: var(--azure-bright); font-size: var(--fs-xs); padding: var(--s-2); border-radius: var(--r-sm); }
.mus__save { display: inline-flex; align-items: center; gap: var(--s-2); padding: var(--s-3) var(--s-4); background: var(--azure); color: var(--ink-on-accent); border-radius: var(--r-md); font-size: var(--fs-sm); }
.mus button:disabled { opacity: .5; cursor: not-allowed; }
.mus__link:hover:not(:disabled) { background: var(--azure-haze); }
.mus__error { color: var(--rose); font-size: var(--fs-sm); margin-bottom: var(--s-3); }
</style>
