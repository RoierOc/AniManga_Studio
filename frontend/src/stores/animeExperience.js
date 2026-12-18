import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useUiStore } from './ui'

export const useAnimeExperienceStore = defineStore('animeExperience', {
  state: () => ({ hidden: {}, error: '' }),
  getters: {
    isHidden: state => anime => !!anime.last_watched_at && (state.hidden[String(anime.id)] || 0) >= anime.last_watched_at,
  },
  actions: {
    apply(data) {
      this.hidden = data.hidden || {}
      this.error = ''
    },
    async load() {
      try { this.apply(await api.get('/api/anime/experience')) }
      catch (e) { this.error = e.message || 'No se pudo cargar Seguir viendo' }
    },
    async hide(anime, restore = false) {
      try {
        this.apply(await api.post('/api/anime/experience/hide', { anime_id: anime.id, restore }))
        useUiStore().toast(restore ? 'Serie restaurada en Seguir viendo' : 'Oculta de Seguir viendo; el progreso se conserva', 'ok')
      } catch (e) { useUiStore().toast(e.message, 'error') }
    },
  },
})
