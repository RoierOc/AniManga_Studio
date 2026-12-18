import { defineStore } from 'pinia'
import { api } from '@/lib/api'
import { useUiStore } from './ui'

// Taller: importar CBZ/CBR propios a la biblioteca (ver import_cbz.py).
// Flujo: analyze (sube + detecta capítulos, NO escribe) → el usuario confirma/ajusta
// los cortes → commit (escribe el split). Una vez importado es un manga normal:
// Traducir/Upscalear se hacen desde el MangaModal de siempre.
const METHOD_LABEL = {
  filenames: 'por nombres de archivo',
  comicinfo: 'ComicInfo.xml',
  anchored: 'anclado por contenido (dHash)',
  flat: 'archivo plano (sin estructura)',
}

export const useWorkshopStore = defineStore('workshop', {
  state: () => ({
    items: [],
    loading: false,
    loadError: '',
    analyzing: false,
    committing: false,
    // staged = { token, filename, title, method, count, cover, chapters:[{chapter,start,count}], busy }
    staged: null,
    stagedFiles: [],
    importError: '',
    analyzedCount: 0,
    analyzingTotal: 0,
    reviewId: 0,
  }),
  getters: {
    methodLabel: (s) => METHOD_LABEL[s.staged?.method] || s.staged?.method || '',
    // primera página de "cuerpo" (la portada, si es la página 0, no entra en capítulos)
    bodyStart: (s) => (s.staged && s.staged.cover === 0 ? 1 : 0),
    totalChapterPages: (s) => (s.staged?.chapters || []).reduce((a, c) => a + (c.count || 0), 0),
  },
  actions: {
    async loadList() {
      this.loading = true
      this.loadError = ''
      try {
        this.items = await api.get('/api/import/list')
      } catch (e) {
        this.loadError = e?.body || e?.message || 'No se pudo cargar el Taller.'
        useUiStore().toast('No se pudo cargar el Taller', 'error')
      } finally {
        this.loading = false
      }
    },

    thumbUrl(idx) {
      return this.staged ? `/api/import/thumb?token=${this.staged.token}&idx=${idx}` : ''
    },

    // Analiza en serie para no multiplicar la memoria de archivos grandes.
    async analyzeFiles(files, title = '') {
      if (this.analyzing || this.committing) return
      this.cancelStaged()
      const reviewId = this.reviewId
      this.analyzing = true
      this.analyzedCount = 0
      this.analyzingTotal = files.length
      try {
        for (const file of files) {
          const fd = new FormData()
          fd.append('file', file)
          const d = await api.upload('/api/import/analyze', fd)
          if (reviewId !== this.reviewId) return
          this.stagedFiles.push({
            token: d.token, filename: d.filename, title: title || d.suggestedTitle || '',
            suggestedTitle: d.suggestedTitle || '',
            method: d.method, count: d.count, cover: d.cover,
            chapters: (d.chapters || []).map(c => ({ ...c })), busy: false,
          })
          this.analyzedCount++
        }
        this.staged = this.stagedFiles[0] || null
      } catch (e) {
        if (reviewId !== this.reviewId) return
        let m = 'No se pudo analizar el archivo'
        try { m = JSON.parse(e.body)?.error || m } catch {}
        m = `${this.analyzedCount} de ${this.analyzingTotal} archivos analizados. ${m}`
        this.importError = m
        this.staged = this.stagedFiles[0] || null
        useUiStore().toast(m, 'error')
      } finally {
        if (reviewId === this.reviewId) this.analyzing = false
      }
    },

    cancelStaged() { this.reviewId++; this.analyzing = false; this.staged = null; this.stagedFiles = []; this.importError = '' },

    selectFile(file) { this.staged = file },
    setTarget(title) { for (const file of this.stagedFiles) file.title = title || file.suggestedTitle },

    // Recalcula los counts (cada capítulo llena hasta el inicio del siguiente / fin).
    _rebuild(starts) {
      const n = this.staged.count
      const arr = [...starts].sort((a, b) => a.start - b.start)
      arr.forEach((c, i) => { c.count = (i + 1 < arr.length ? arr[i + 1].start : n) - c.start })
      this.staged.chapters = arr
    },

    setChapterNum(i, val) {
      if (this.staged?.chapters[i]) this.staged.chapters[i].chapter = String(val).trim()
    },

    // Renumera los capítulos secuencialmente desde `base` (útil tras anclar o cortar a mano).
    renumberFrom(base) {
      const b = parseFloat(base)
      if (isNaN(b)) return
      this.staged.chapters.forEach((c, i) => { c.chapter = String(Number.isInteger(b + i) ? b + i : (b + i)) })
    },

    // Marca/desmarca una página como INICIO de capítulo (corte manual = nivel N4).
    toggleCut(pageIdx) {
      if (!this.staged) return
      const chs = this.staged.chapters
      const existing = chs.find(c => c.start === pageIdx)
      if (existing) {
        if (chs.length <= 1 || pageIdx === Math.min(...chs.map(c => c.start))) return  // no quitar el 1er corte
        this._rebuild(chs.filter(c => c.start !== pageIdx))
      } else {
        if (pageIdx < this.bodyStart) return
        this._rebuild([...chs, { start: pageIdx, chapter: '?' }])
      }
      const base = parseFloat(chs[0]?.chapter)
      if (!isNaN(base)) this.renumberFrom(base)
    },

    setCover(idx) {
      if (!this.staged) return
      this.staged.cover = (this.staged.cover === idx ? null : idx)
    },

    // N3 — anclado por contenido (para archivos planos): ubica la 1ª página de cada
    // capítulo (de una fuente) dentro del archivo por dHash.
    async anchor(startChapter, anilistId) {
      if (!this.staged) return
      const staged = this.staged
      staged.busy = true
      try {
        const d = await api.post('/api/import/anchor', {
          token: staged.token, title: staged.title,
          startChapter, anilistId: anilistId || null,
        })
        if (d.chapters?.length) {
          staged.method = d.method; staged.cover = d.cover
          staged.chapters = d.chapters.map(c => ({ ...c }))
          useUiStore().toast(`Detectados ${d.chapters.length} capítulo(s) por contenido`, 'success')
        } else if (d.error) {
          useUiStore().toast(d.error, 'info')
        }
      } catch (e) {
        useUiStore().toast('No se pudo auto-detectar por contenido', 'error')
      } finally {
        staged.busy = false
      }
    },

    async commit(sourceMeta = null) {
      if (!this.staged) return
      if (this.analyzing || this.committing || this.stagedFiles.some(file => file.busy)) return false
      if (this.stagedFiles.some(file => !file.title.trim())) { useUiStore().toast('Ponle un título a cada serie', 'error'); return false }
      this.committing = true
      this.importError = ''
      try {
        const d = await api.post('/api/import/commit', {
          files: this.stagedFiles.map(file => ({ token: file.token, title: file.title.trim(), cover: file.cover, chapters: file.chapters, source_meta: sourceMeta })),
        })
        useUiStore().toast(`"${d.title}" importado (${d.chapter_count} cap.)`, 'success')
        this.cancelStaged()
        await this.loadList()
        return true
      } catch (e) {
        let m = 'Error al importar'
        try { m = JSON.parse(e.body)?.error || m } catch {}
        this.importError = m
        useUiStore().toast(m, 'error')
        return false
      } finally {
        this.committing = false
      }
    },
  },
})
