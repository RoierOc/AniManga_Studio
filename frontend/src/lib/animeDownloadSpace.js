import { api } from './api'
import { formatBytes } from './format'

export async function confirmDownloadSpace(ui, request) {
  let space = {}
  try { space = await api.post('/api/anime/qbt/space', request) } catch { /* La descarga sigue siendo una decisión explícita si falla la consulta. */ }
  const bytes = value => Number.isFinite(value) ? formatBytes(value) : 'desconocido'
  const insufficient = space.insufficient === true
  return ui.confirm({
    title: insufficient ? 'No hay espacio suficiente' : 'Revisar espacio de descarga',
    body: `Destino: ${space.destination || 'desconocido'}. ` +
      (space.temporary_destination ? `Carpeta temporal: ${space.temporary_destination}. Se comprueban ambas ubicaciones. ` : '') +
      `Tamaño pendiente estimado: ${bytes(space.required_bytes)}. Espacio libre disponible: ${bytes(space.free_bytes)}. ` +
      (insufficient ? 'La descarga puede detenerse por falta de espacio.' : 'La estimación no reserva espacio y puede cambiar con otras descargas.'),
    confirmLabel: insufficient ? 'Continuar igualmente' : 'Descargar', cancelLabel: 'Cancelar', danger: insufficient,
  })
}
