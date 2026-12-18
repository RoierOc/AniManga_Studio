import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useUiStore } from './ui'
import { useMediaStore } from './media'
import { useAnimeStore } from './anime'

export const useMediaBatchStore = defineStore('mediaBatch', {
  state: () => ({ batchSelector: null, _timer: null, _sequence: 0 }),
  actions: {
    reviewSelection(files, ids) {
      return { matches: Object.fromEntries(files.filter(f => ids.has(f.id)).map(f => [f.id, { episode: f.episode, season: f.season }])),
        error: files.some(f => ids.has(f.id) && f.other_series) ? 'Selecciona solo episodios de esta temporada.' : '' }
    },
    openBatchSelector(torrent) {
      this.closeBatchSelector()
      this.batchSelector = { torrent, status: 'waiting_metadata', files: [], error: '', preparationHint: 'Consultando archivos sin añadir el torrent…' }
      this._poll(this._sequence)
    },
    async _poll(sequence) {
      const selector = this.batchSelector
      if (!selector || sequence !== this._sequence) return
      try {
        const data = await api.post(`/api/media/batch/${selector.torrent.selection_token}`, {})
        if (sequence !== this._sequence) return
        if (data.metadata_pending) {
          this._timer = setTimeout(() => this._poll(sequence), 2000)
          return
        }
        this.batchSelector = { ...selector, ...data, status: 'ready' }
      } catch (e) {
        if (sequence === this._sequence) this.batchSelector = { ...selector, status: 'error', error: e.message }
      }
    },
    closeBatchSelector() {
      this._sequence++
      clearTimeout(this._timer)
      this._timer = null
      this.batchSelector = null
    },
    async applyBatchSelection(ids) {
      const selector = this.batchSelector
      if (!selector || selector.status !== 'ready') return
      const sequence = this._sequence
      this.batchSelector = { ...selector, status: 'applying' }
      try {
        await api.post(`/api/media/batch/${selector.torrent.selection_token}/apply`, { selected_file_ids: ids })
        if (sequence === this._sequence) this.closeBatchSelector()
        useUiStore().toast('Descargando los episodios seleccionados', 'ok')
        useMediaStore().loadQueue()
        useAnimeStore().loadQbt()
      } catch (e) {
        if (sequence === this._sequence) this.batchSelector = { ...selector, status: 'ready', error: e.message }
        useUiStore().toast(e.message, 'error')
      }
    },
  },
})
