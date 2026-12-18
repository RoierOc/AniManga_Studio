// mpv y los overrides ASS usan métricas referidas a una altura de 720.
// El overlay comparte esa escala y los ajustes; no usa la tipografía de UI.
export function studySubtitleStyle(segment, settings = {}, scale = 1, help = false) {
  const source = segment?.style || {}
  const metric = (key, fallback) => {
    const value = settings[key] !== '' && settings[key] != null ? settings[key] : source[key] ?? fallback
    return Number.isFinite(Number(value)) ? Math.max(0, Math.min(500, Number(value))) : fallback
  }
  const factor = (Number.isFinite(scale) && scale > 0 ? scale : 1) * (help ? .7 : 1) / 7.2
  const font = settings.font || source.font || 'sans-serif'
  const bold = settings.bold !== '' && settings.bold != null ? ['-1', '1'].includes(String(settings.bold)) : !!source.bold
  const color = value => /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#000000'
  const outline = metric('outline', 0) * factor, shadow = metric('shadow', 0) * factor
  return {
    fontFamily: `${JSON.stringify(font)}, ${/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(segment?.text || '') ? 'var(--font-jp), ' : ''}sans-serif`,
    fontSize: `${metric('size', 26) * factor}vh`,
    fontWeight: bold ? 700 : 400,
    color: /^#[0-9a-f]{6}$/i.test(source.color || '') ? source.color : '#ffffff',
    WebkitTextStroke: outline ? `${outline}vh ${color(source.outline_color)}` : '0',
    paintOrder: 'stroke fill',
    textShadow: shadow ? `${shadow}vh ${shadow}vh ${shadow * 1.5}vh ${color(source.shadow_color)}` : 'none',
  }
}
