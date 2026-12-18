import { api } from './api'
import { isNative, onMessage, send } from './nativeBridge'

// A closed overlay is not evidence that libmpv released its file handle.
export function releaseNativeUsage(token) {
  if (!token) return Promise.resolve()
  if (!isNative()) return Promise.reject(new Error('No se pudo comprobar el cierre del reproductor nativo'))
  return new Promise((resolve, reject) => {
    let timer, attempts = 0, finished = false
    const stopListening = onMessage(data => {
      if (finished || data?.event !== 'file_idle' || data.token !== token) return
      finished = true
      clearTimeout(timer)
      stopListening()
      api.post('/api/anime/relocation/usage/release', { token }).then(resolve, reject)
    })
    function check() {
      if (finished) return
      if (attempts++ >= 10) {
        finished = true
        stopListening()
        reject(new Error('El motor no confirmó el cierre; la reserva del archivo se conserva'))
        return
      }
      timer = setTimeout(check, 200)
      send('confirm_idle', { token })
    }
    check()
  })
}
