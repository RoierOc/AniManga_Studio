import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useMangaStore } from '@/stores/manga'

const root = '/api/anime/relocation'
export const MOVE_LABELS = {
  queued: 'En cola', copying: 'Copiando archivos locales', verifying: 'Verificando copias',
  moving_torrent: 'qBittorrent está trasladando los archivos', publishing: 'Registrando nuevas ubicaciones',
  cleaning: 'Retirando originales verificados', restoring: 'Restaurando el estado de qBittorrent',
  done: 'Traslado completado', cancelled: 'Traslado cancelado', error: 'No se pudo completar el traslado',
  recovery_required: 'El traslado necesita revisión', cleanup_pending: 'Limpieza pendiente',
}
export const moveCancelable = job => !!job && job.can_cancel !== false && ['queued', 'copying', 'verifying'].includes(job.state) && !job.cancel_requested

export const useAnimeRelocationStore = defineStore('animeRelocation', {
  state: () => ({ jobs: {} }),
  getters: {
    snapshot: state => ({ ...state.jobs, ...useMangaStore().animeMoves }),
  },
  actions: {
    loadSources(animeId) { return api.get(`${root}/sources/${encodeURIComponent(animeId)}`) },
    createPlan(animeId, sources, destination) { return api.post(`${root}/plans`, { anime_id: String(animeId), sources, destination }) },
    async remember(request) {
      const job = await request
      this.jobs[job.job_id] = job
      // Replace an older SSE snapshot immediately after a requested action.
      useMangaStore().animeMoves[job.job_id] = job
      return job
    },
    start(planId, confirmedHashes) { return this.remember(api.post(`${root}/plans/${planId}/start`, { confirmed_hashes: confirmedHashes })) },
    loadJob(jobId) { return this.remember(api.get(`${root}/jobs/${jobId}`)) },
    cancel(jobId) { return this.remember(api.post(`${root}/jobs/${jobId}/cancel`, {})) },
    retry(jobId) { return this.remember(api.post(`${root}/jobs/${jobId}/retry`, {})) },
    async loadJobs() {
      const jobs = await api.get(`${root}/jobs`)
      this.jobs = Object.fromEntries(jobs.map(job => [job.job_id, job]))
      useMangaStore().animeMoves = { ...this.jobs }
      return jobs
    },
  },
})
