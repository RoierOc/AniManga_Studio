<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { api } from '@/lib/api'
import { useUiStore } from '@/stores/ui'
import Select from '@/components/ui/Select.vue'
import Icon from '@/components/ui/Icon.vue'
import Spinner from '@/components/ui/Spinner.vue'
import ErrorState from '@/components/ui/ErrorState.vue'

const props = defineProps({ active: Boolean })
const ui = useUiStore()
const config = ref(null)
const session = ref(null)
const key = ref('')
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const sessionError = ref('')
const sessionChecking = ref(false)
const testing = ref(false)
const result = ref(null)
const sample = ref('Senpai, could you help me?\nWe should respect our juniors.\nYou think so?')
const providers = computed(() => [
  { value: 'codex', label: config.value?.codex_model === 'gpt-6-luna' ? 'ChatGPT · Luna Max' : 'ChatGPT · Codex' },
  { value: 'cohere', label: config.value?.cohere_model === 'north-small-translate-1.0' ? 'Cohere · North Translate' : 'Cohere' },
  { value: 'ollama', label: 'Local · Ollama' },
])
const description = computed(() => ({
  codex: 'Prioriza la calidad con tu suscripción de ChatGPT. Utiliza razonamiento Max y hasta seis bloques en paralelo.',
  cohere: 'Alternativa en la nube con North Small Translate. Utiliza la clave y los límites de tu cuenta de Cohere.',
  ollama: 'Traducción en tu equipo, sin conexión a un proveedor externo. Requiere Ollama y el modelo descargado.',
}[config.value?.provider] || ''))
let loginTimer, testTimer, disposed = false
async function checkSession() {
  if (sessionChecking.value || disposed) return
  clearTimeout(loginTimer)
  sessionChecking.value = true
  sessionError.value = ''
  try {
    const data = await api.get('/api/translation/session')
    if (disposed) return
    session.value = data
    if (data.login?.status === 'waiting' && !data.connected) loginTimer = setTimeout(checkSession, 2500)
  } catch (e) { sessionError.value = e.message }
  finally { sessionChecking.value = false }
}
async function load() {
  loading.value = true; error.value = ''
  try {
    const data = await api.get('/api/translation/settings')
    if (!disposed) config.value = data
    await checkSession()
  } catch (e) { error.value = e.message }
  finally { loading.value = false }
}
async function save() {
  saving.value = true; error.value = ''
  try {
    const values = { ...config.value }
    if (key.value) values.COHERE_API_KEY = key.value
    values.OLLAMA_URL = values.ollama_url; values.OLLAMA_MODEL = values.ollama_model
    config.value = await api.post('/api/translation/settings', values)
    key.value = ''
    ui.toast('Preferencias de traducción guardadas', 'ok')
    return true
  } catch (e) { error.value = e.message; return false }
  finally { saving.value = false }
}
async function connect() {
  sessionError.value = ''
  try { await api.post('/api/translation/login', {}); clearTimeout(loginTimer); await checkSession() }
  catch (e) { sessionError.value = e.message }
}
async function pollTest() {
  try {
    const data = await api.get('/api/translation/test')
    if (disposed) return
    result.value = data
    testing.value = data.status === 'running'
    if (testing.value) testTimer = setTimeout(pollTest, 1500)
  } catch (e) { error.value = e.message; testing.value = false }
}
async function test() {
  if (!await save()) return
  result.value = null; testing.value = true
  try { await api.post('/api/translation/test', { text: sample.value }); await pollTest() }
  catch (e) { error.value = e.message; testing.value = false }
}
watch(() => props.active, active => { if (active && !config.value && !loading.value) load() }, { immediate: true })
onUnmounted(() => { disposed = true; clearTimeout(loginTimer); clearTimeout(testTimer) })
</script>

<template>
  <section id="translation-settings" class="card tr-settings" aria-labelledby="translation-heading">
    <h3 id="translation-heading" class="card__title"><Icon name="spark" :size="16" /> Traducción de subtítulos</h3>
    <div v-if="loading" class="tr-settings__status" role="status"><Spinner :size="18" /> Cargando preferencias…</div>
    <ErrorState v-if="error" title="No se pudo completar la operación" :detail="error" @retry="config ? save() : load()" />
    <template v-if="config">
      <label class="fld"><span>Traducir con</span><Select v-model="config.provider" :options="providers" aria-label="Proveedor de traducción" :disabled="saving || testing" /></label>
      <p class="hint">{{ description }}</p>
      <div v-if="config.provider === 'codex'" class="tr-settings__connection">
        <p class="tr-settings__status"><Icon :name="session?.connected ? 'check' : 'globe'" :size="15" /> {{ session?.message || 'Comprobando sesión…' }}</p>
        <div class="tr-settings__actions">
          <button v-if="!session?.connected" class="btn" :disabled="session?.login?.status === 'waiting'" @click="connect">Conectar ChatGPT</button>
          <button class="btn btn--xs" :disabled="sessionChecking" @click="checkSession">Comprobar sesión</button>
        </div>
        <p v-if="session?.login?.status === 'waiting' && !session?.login?.code" class="tr-settings__status" role="status"><Spinner :size="14" /> Preparando autorización…</p>
        <div v-if="session?.login?.status === 'waiting' && session?.login?.code" class="tr-settings__login" role="status">
          <p>Abre la página de autorización e introduce <strong>{{ session.login.code }}</strong>.</p>
          <a class="btn" :href="session.login.url" target="_blank" rel="noopener noreferrer">Autorizar en ChatGPT <Icon name="external" :size="13" /></a>
        </div>
        <p v-if="session?.login?.status === 'error'" class="hint" role="alert">No se completó la conexión. Pulsa «Conectar ChatGPT» para reintentar.</p>
        <p v-if="sessionError" class="hint" role="alert">{{ sessionError }}</p>
        <p class="hint">Consume los límites de tu suscripción. No utiliza una API de pago ni cambia de proveedor si se agota la cuota.</p>
      </div>
      <label v-else-if="config.provider === 'cohere'" class="fld tr-settings__connection">
        <span>Clave API de Cohere <em v-if="config.cohere_key_set">· configurada</em></span>
        <input v-model="key" type="password" autocomplete="off" :placeholder="config.cohere_key_set ? 'Deja en blanco para conservar la clave' : 'Pega tu clave de Cohere'" />
      </label>
      <div v-else class="tr-settings__fields tr-settings__connection">
        <label class="fld"><span>Dirección de Ollama</span><input v-model="config.ollama_url" type="url" spellcheck="false" /></label>
        <label class="fld"><span>Modelo local</span><input v-model="config.ollama_model" spellcheck="false" /></label>
      </div>
      <details class="tr-settings__details">
        <summary>Prompt y opciones</summary>
        <div class="tr-settings__body">
          <label v-if="config.provider === 'codex'" class="fld"><span>Modelo de Codex</span><input v-model="config.codex_model" spellcheck="false" /></label>
          <label v-if="config.provider === 'cohere'" class="fld"><span>Modelo de Cohere</span><input v-model="config.cohere_model" spellcheck="false" /></label>
          <label class="fld"><span>Instrucciones de traducción · comunes a los tres proveedores</span><textarea v-model="config.prompt" rows="12" maxlength="16000" /></label>
          <p class="hint">Puedes editar o pegar tu prompt. La app añade las reglas obligatorias para conservar el formato, los identificadores y la correspondencia entre líneas.</p>
          <button class="btn btn--xs" @click="config.prompt = config.default_prompt">Restaurar prompt recomendado</button>
          <label class="fld"><span>Contexto y glosario adicional · opcional</span><textarea v-model="config.glossary" rows="3" maxlength="16000" placeholder="Nombres, rangos o términos que quieras mantener consistentes." /></label>
        </div>
      </details>
      <div class="tr-settings__actions"><button class="btn btn--accent" :disabled="saving || testing" @click="save"><Spinner v-if="saving" :size="14" /> Guardar preferencias</button></div>
      <details class="tr-settings__details">
        <summary>Probar antes de traducir un episodio</summary>
        <div class="tr-settings__body">
          <label class="fld"><span>Texto en inglés · hasta ocho líneas</span><textarea v-model="sample" rows="3" maxlength="1000" /></label>
          <button class="btn" :disabled="saving || testing || !sample.trim()" @click="test"><Spinner v-if="testing" :size="14" /> {{ testing ? 'Traduciendo muestra…' : 'Guardar y probar traducción' }}</button>
          <p v-if="result?.status === 'error'" role="alert">{{ result.error }}</p>
          <dl v-if="result?.status === 'done'" class="tr-settings__result"><template v-for="(line, i) in result.lines" :key="i"><dt>{{ line.source }}</dt><dd>{{ line.translation }}</dd></template></dl>
        </div>
      </details>
    </template>
  </section>
</template>

<style scoped>
.card { padding: var(--s-5); border: 1px solid var(--line-2); border-radius: var(--r-md); background: var(--surface); }
.card__title { display: flex; align-items: center; gap: var(--s-2); font-size: var(--fs-md); font-weight: 600; color: var(--ink); margin-bottom: var(--s-4); }
.card__title :deep(svg) { color: var(--azure); }
.fld { display: flex; flex-direction: column; gap: var(--s-2); font-size: var(--fs-xs); color: var(--ink-soft); min-width: 0; }
.fld em { font-style: normal; color: var(--ink-faint); }
.fld input, .fld textarea { width: 100%; box-sizing: border-box; padding: var(--s-2) var(--s-3); background: var(--base); color: var(--ink); border: 1px solid var(--line-2); border-radius: var(--r-sm); font: inherit; line-height: 1.6; }
.fld textarea { resize: vertical; min-height: 5rem; }
.fld input:focus-visible, .fld textarea:focus-visible, summary:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: var(--s-2); padding: var(--s-2) var(--s-3); border-radius: var(--r-sm); font-size: var(--fs-sm); color: var(--ink-soft); border: 1px solid var(--line-2); transition: color var(--t-fast), background var(--t-fast), border-color var(--t-fast); }
.btn:hover:not(:disabled) { color: var(--ink); border-color: var(--line-strong); }
.btn:focus-visible { outline: 2px solid var(--azure); outline-offset: 2px; }
.btn:disabled { opacity: .45; cursor: not-allowed; }
.btn--accent { background: var(--azure); color: var(--base); border-color: transparent; font-weight: 600; }
.btn--accent:hover:not(:disabled) { background: var(--azure-bright); color: var(--base); }
.btn--xs { font-size: var(--fs-xs); }
.hint { font-size: var(--fs-xs); color: var(--ink-faint); margin-top: var(--s-3); max-width: 72ch; line-height: 1.6; }
.tr-settings__connection, .tr-settings__details { margin-top: var(--s-4); }
.tr-settings__fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: var(--s-3); }
.tr-settings__actions, .tr-settings__status { display: flex; gap: var(--s-2); align-items: center; flex-wrap: wrap; }
.tr-settings__actions { margin-top: var(--s-3); }
.tr-settings__details { border-top: 1px solid var(--line); padding-top: var(--s-3); }
summary { cursor: pointer; font-size: var(--fs-sm); color: var(--ink-soft); }
.tr-settings__body { display: grid; gap: var(--s-3); padding-top: var(--s-3); }
.tr-settings__body .hint { margin-top: 0; }
.tr-settings__body > .btn { justify-self: start; }
.tr-settings__login { padding-block: var(--s-3); }
.tr-settings__result { margin: 0; display: grid; gap: var(--s-2); }
.tr-settings__result dt { color: var(--ink-faint); font-size: var(--fs-xs); }
.tr-settings__result dd { margin: 0 0 var(--s-3); color: var(--ink); overflow-wrap: anywhere; }
</style>
