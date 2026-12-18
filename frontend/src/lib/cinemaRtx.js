import { send, onMessage } from './nativeBridge'
import { cinemaTier } from './cinemaUpscaling'
import { useUiStore } from '@/stores/ui'

// La preferencia solo cambia cuando Rust confirma el motor y el filtro.
export async function requestCinemaProfile(store, tier) {
  const player = store.nativePlayer
  if (!player?.isLive || player.profileChanging) return false
  const request = crypto.randomUUID()
  const previous = player.tier === 'live_rtx' ? 'live' : cinemaTier(player.tier)
  player.profileChanging = true
  let timer, off
  const result = await new Promise(resolve => {
    off = onMessage(event => {
      if (event?.event === 'video_profile' && event.request === request) resolve(event)
    })
    timer = setTimeout(() => {
      if (store.nativePlayer === player) send('shaders', { tier: previous })
      resolve({ tier: previous, error: 'El motor no confirmó RTX. Se restauró el perfil anterior; comprueba que instalaste la nueva versión nativa.' })
    }, 12000)
    if (!send('shaders', { tier, request })) resolve({ tier: previous, error: 'RTX necesita la aplicación nativa actualizada' })
  })
  clearTimeout(timer)
  off?.()
  player.profileChanging = false
  if (store.nativePlayer !== player) return false
  player.tier = cinemaTier(result.tier)
  store.nativeLiveTier = player.tier
  localStorage.setItem('anime-native-live', player.tier)
  if (result.error) useUiStore().toast(result.error, 'error', 8000)
  else if (tier === 'live_rtx') useUiStore().toast('Filtro RTX preparado. Comprueba en NVIDIA App que Super Resolution esté activo.', 'ok', 7000)
  return !result.error
}
