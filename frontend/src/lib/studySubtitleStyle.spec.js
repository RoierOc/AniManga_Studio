import { describe, expect, it } from 'vitest'
import { studySubtitleStyle } from './studySubtitleStyle'

describe('estilo del subtítulo de estudio', () => {
  it('conserva la fuente elegida y ofrece la fuente japonesa local para glifos ausentes', () => {
    const style = studySubtitleStyle({ text: '食べました。' }, { font: 'Arial' })
    expect(style.fontFamily).toBe('"Arial", var(--font-jp), sans-serif')
  })
  it('usa los ajustes del reproductor y su escala, no la fuente de interfaz', () => {
    const style = studySubtitleStyle({ style: { font: 'Source Font', size: 48, bold: false, outline: 3, shadow: 2 } },
      { font: 'Adobe Arabic', size: '26', bold: '-1', outline: '1', shadow: '0' }, 1.5)
    expect(style.fontFamily).toBe('"Adobe Arabic", sans-serif')
    expect(parseFloat(style.fontSize)).toBeCloseTo(26 * 1.5 / 7.2)
    expect(style.fontWeight).toBe(700)
    expect(style.WebkitTextStroke).toBe(`${1 * 1.5 / 7.2}vh #000000`)
    expect(style.textShadow).toBe('none')
  })
  it('mantiene la fuente y métricas originales ASS cuando el ajuste está vacío', () => {
    const style = studySubtitleStyle({ style: { font: 'Dialogue Font', size: 30, bold: true, outline: 2, shadow: 0, color: '#ffff00' } },
      { font: '', size: '', bold: '', outline: '', shadow: '' }, 1)
    expect(style.fontFamily).toBe('"Dialogue Font", sans-serif')
    expect(style.fontSize).toBe(`${30 / 7.2}vh`)
    expect(style.color).toBe('#ffff00')
    expect(style.fontWeight).toBe(700)
  })
})
