// Solo capítulos declarados: una portada o una interpolación no prueban el rango de un tomo.
export function mergeVolumeEvidence(mangadex, updates) {
  const result = mangadex.map(v => ({ ...v, sources: v.chapters?.length ? ['MangaDex'] : [] }))
  for (const evidence of updates) {
    const conflict = !!evidence.conflict || mangadex.some(v => Number(v.volume) !== Number(evidence.volume) && !v.noChapterData && v.chapters?.length && evidence.chapters.some(ch =>
      v.fromScrape ? Number(ch) >= Math.min(...v.chapters.map(Number)) && Number(ch) <= Math.max(...v.chapters.map(Number)) : v.chapters.some(c => Number(c) === Number(ch))))
    const existing = result.find(v => Number(v.volume) === Number(evidence.volume))
    if (!existing) { result.push({ ...evidence, conflict, sources: ['MangaUpdates'] }); continue }
    if (!existing.chapters?.length || existing.noChapterData) {
      Object.assign(existing, evidence, { conflict, noChapterData: false, sources: ['MangaUpdates'] })
      continue
    }
    existing.sources.push('MangaUpdates')
    existing.alternativeChapters = evidence.chapters
    const nums = existing.chapters.map(Number).filter(Number.isFinite)
    const lo = Math.min(...nums), hi = Math.max(...nums)
    existing.conflict = conflict || evidence.chapters.some(ch => Number(ch) < lo || Number(ch) > hi)
  }
  return result.sort((a, b) => Number(a.volume) - Number(b.volume))
}

export function buildVolumeExportPlan(volumes, localChapters, name) {
  const key = value => Number.isFinite(Number(value)) && String(value).trim() !== '' ? String(Number(value)) : String(value)
  const local = new Map(localChapters.map(ch => [key(ch), String(ch)]))
  const seen = new Set()
  return volumes.map(vol => {
    const declared = [...new Set((vol.chapters || []).map(key))].sort((a, b) => Number(a) - Number(b))
    const known = !vol.noChapterData && declared.length > 0
    // El detector web devuelve los extremos del rango; la API devuelve la lista de capítulos.
    const ranged = vol.fromScrape && declared.every(ch => Number.isFinite(Number(ch)))
    const lo = Number(declared[0]), hi = Number(declared.at(-1))
    const candidates = ranged ? [...local.keys()].filter(ch => Number(ch) >= lo && Number(ch) <= hi).sort((a, b) => Number(a) - Number(b)) : declared
    const chapters = known ? candidates.filter(ch => local.has(ch) && !seen.has(ch)).map(ch => local.get(ch)) : []
    chapters.forEach(ch => seen.add(key(ch)))
    const included = new Set(chapters.map(key))
    const missing = known ? declared.filter(ch => !included.has(ch)) : []
    const integers = ranged ? Math.max(0, Math.floor(hi) - Math.ceil(lo) + 1) : 0
    const total = ranged ? Math.max(Number(vol.count) || 0, integers + declared.filter(ch => !Number.isInteger(Number(ch))).length) : declared.length
    const missingCount = Math.max(missing.length, total - chapters.length, ranged ? integers - chapters.filter(ch => Number.isInteger(Number(ch))).length : 0)
    return {
      volume: String(vol.volume), label: name(vol), chapters, known, missing, missingCount,
      coveragePartial: !!vol.coveragePartial, conflict: !!vol.conflict,
      sourceLabel: vol.sources?.join(' + ') || (vol.source === 'mangaupdates' ? 'MangaUpdates' : known ? (vol.fromScrape ? 'MangaDex · web' : 'MangaDex') : ''),
      alternativeChapters: vol.alternativeChapters || [],
      complete: known && missingCount === 0 && !vol.coveragePartial && !vol.conflict,
      range: known ? (declared.length === 1 ? declared[0] : `${declared[0]}–${declared.at(-1)}`) : '',
    }
  })
}
