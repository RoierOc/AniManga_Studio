import { applySubtitleTiming } from '@/lib/subtitleTiming'
import { api } from '@/lib/api'
import { send, onMessage } from '@/lib/nativeBridge'
import { useUiStore } from '@/stores/ui'
import { animeEpisodeKey } from '@/lib/anime'

export const animeSubtitleActions = {
  async refreshNativeSubtitles(key) {
    const player = this.nativePlayer
    if (!player || this.subKey(player.anime, player.ep) !== key) return
    const params = new URLSearchParams({ anime_id: player.anime.id || '', episode: player.ep.num,
      episode_key: animeEpisodeKey(player.ep), relative_path: player.ep.relative_path || '',
      info_hash: player.ep.info_hash || '', ...(player.ep.local_path ? { local_path: player.ep.local_path } : {}) })
    try {
      const data = await api.get(`/api/subtitle/managed?${params}`)
      if (!data.subtitle || this.nativePlayer !== player) return
      const request = crypto.randomUUID()
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { unsubscribe(); reject(new Error('native_reload_timeout')) }, 5000)
        const unsubscribe = onMessage(message => {
          if (message?.event !== 'subtitle_replaced' || message.request !== request) return
          clearTimeout(timeout); unsubscribe()
          if (message.error) { reject(new Error(message.error)); return }
          if (this.nativePlayer === player) {
            player.subTracks = message.data.tracks
            player.sid = message.data.sid
            applySubtitleTiming(player)
            this._applyNativeSubStyle()
          }
          resolve()
        })
        send('subreplace', { video: data.video, path: data.subtitle, request })
      })
    } catch {
      if (this.nativePlayer === player) useUiStore().toast('Subtítulo guardado. Vuelve a abrir el vídeo para cargarlo si tu reproductor aún no admite la recarga.', 'warn', 8000)
    }
  },
}
