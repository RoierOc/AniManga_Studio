import { defineStore } from 'pinia'
import { api } from '@/lib/api'

export const useMangaUpscaleProfileStore = defineStore('mangaUpscaleProfile', {
  state: () => ({ title: '', scope: '', revision: 0, profile: null, loading: false, busy: false, ready: false, error: '' }),
  actions: {
    async load(title, hidden = false) {
      const revision = ++this.revision
      this.title = title
      this.scope = `${hidden}:${title}`
      this.profile = null
      this.ready = false
      this.error = ''
      this.loading = true
      this.busy = false
      try {
        const data = await api.get(`/api/upscale/profile?title=${encodeURIComponent(title)}`)
        if (revision !== this.revision) return
        this.profile = data.profile
        this.ready = true
      } catch (error) {
        if (revision === this.revision) this.error = error.message
      } finally { if (revision === this.revision) this.loading = false }
    },
    async save(settings) { return this._write(settings) },
    async clear() { return this._write(null) },
    async _write(settings) {
      if (!this.ready || this.busy) return false
      const revision = this.revision
      const url = `/api/upscale/profile?title=${encodeURIComponent(this.title)}`
      this.busy = true
      this.error = ''
      try {
        const data = settings === null ? await api.del(url) : await api.post(url, settings)
        if (revision !== this.revision) return false
        this.profile = data.profile
        return true
      } catch (error) {
        if (revision === this.revision) this.error = error.message
        return false
      } finally { if (revision === this.revision) this.busy = false }
    },
  },
})
