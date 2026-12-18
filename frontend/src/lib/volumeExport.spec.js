import { describe, expect, it } from 'vitest'
import { buildVolumeExportPlan, mergeVolumeEvidence } from './volumeExport'

describe('plan de exportación por tomos', () => {
  it('las publicaciones parciales de MangaUpdates no se marcan completas aunque estén descargadas', () => {
    const [t] = buildVolumeExportPlan([{ volume: '9', chapters: ['73', '74'], source: 'mangaupdates', coveragePartial: true }], ['73', '74'], v => v.volume)
    expect(t).toMatchObject({ complete: false, coveragePartial: true, sourceLabel: 'MangaUpdates' })
  })

  it('complementa tomos sin datos, pero no sustituye silenciosamente rangos contradictorios', () => {
    const merged = mergeVolumeEvidence([
      { volume: '1', chapters: ['1', '2'] },
      { volume: '2', chapters: null, noChapterData: true },
    ], [
      { volume: '1', chapters: ['5'], source: 'mangaupdates', coveragePartial: true },
      { volume: '2', chapters: ['3', '4'], source: 'mangaupdates', coveragePartial: true },
    ])
    expect(merged[0]).toMatchObject({ chapters: ['1', '2'], conflict: true })
    expect(merged[1]).toMatchObject({ chapters: ['3', '4'], coveragePartial: true, noChapterData: false })
  })

  it('advierte si MangaUpdates asigna a otro tomo un capítulo ya asociado en MangaDex', () => {
    const merged = mergeVolumeEvidence([{ volume: '1', chapters: ['1', '2'] }], [{ volume: '2', chapters: ['2'], coveragePartial: true }])
    expect(merged[1].conflict).toBe(true)
  })

  it('respeta los rangos del detector web, que entrega extremos y no una lista completa', () => {
    const [t] = buildVolumeExportPlan([{ volume: '1', chapters: ['1', '5'], count: 5, fromScrape: true }], ['1', '2', '3', '4', '5'], v => v.volume)
    expect(t).toMatchObject({ chapters: ['1', '2', '3', '4', '5'], complete: true, range: '1–5' })
  })

  it('no declara completo un rango web al que le falta un extra sin numeración conocida', () => {
    const [t] = buildVolumeExportPlan([{ volume: '1', chapters: ['1', '5'], count: 6, fromScrape: true }], ['1', '2', '3', '4', '5'], v => v.volume)
    expect(t).toMatchObject({ complete: false, missingCount: 1 })
  })

  it('distingue rangos completos, incompletos y desconocidos sin inventarlos', () => {
    const plan = buildVolumeExportPlan([
      { volume: '1', chapters: ['1', '2'] },
      { volume: '2', chapters: ['3', '4'] },
      { volume: '3', chapters: null, noChapterData: true },
    ], ['001', '2', '3', '9'], v => `Tomo ${v.volume}`)
    expect(plan[0]).toMatchObject({ chapters: ['001', '2'], complete: true, missing: [], range: '1–2' })
    expect(plan[1]).toMatchObject({ chapters: ['3'], complete: false, missing: ['4'] })
    expect(plan[2]).toMatchObject({ chapters: [], known: false, complete: false })
  })

  it('no reparte capítulos por aproximación ni los duplica entre tomos', () => {
    const plan = buildVolumeExportPlan([
      { volume: '1', chapters: ['1', '2'] },
      { volume: '2', chapters: ['2', '3'] },
    ], ['1', '2', '2.5', '3'], v => v.volume)
    expect(plan.map(t => t.chapters)).toEqual([['1', '2'], ['3']])
    expect(plan[1].complete).toBe(false)
  })
})
