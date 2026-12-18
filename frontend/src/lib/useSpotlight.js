import { ref, onScopeDispose, watch } from 'vue'
import { usePrisma } from './usePrisma'

// Guardar solo el identificador. Los datos y las acciones proceden del catálogo vivo.
export function useSpotlight() {
  const prisma = usePrisma()
  const selected = ref(null)
  let timer
  function cancel() { clearTimeout(timer) }
  function select(id, immediate = false) {
    cancel()
    if (!prisma.value) return
    if (immediate) selected.value = id
    else timer = setTimeout(() => { selected.value = id }, 180)
  }
  function reset() { cancel(); selected.value = null }
  watch(prisma, reset)
  onScopeDispose(cancel)
  return { prisma, selected, select, cancel, reset }
}
