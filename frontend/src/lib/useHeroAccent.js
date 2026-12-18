import { bannerPalette } from './prismaPalette'
import { onScopeDispose, watch } from 'vue'
import { imageRGB } from './coverColor'

// Luminosidad mínima para tinta oscura y navegación sobre fondos oscuros.
export function accentRGB({ r, g, b }) {
  const lo = Math.min(r, g, b)
  const range = Math.max(r, g, b) - lo
  if (range < 9) return null
  const channels = [r, g, b].map(c => 80 + (c - lo) * 175 / range)
  const luminance = () => channels.reduce((sum, c, i) =>
    sum + [0.2126, 0.7152, 0.0722][i] * ((c / 255 + 0.055) / 1.055) ** 2.4, 0)
  while (luminance() < 0.39) {
    channels.forEach((c, i) => { channels[i] = c + (255 - c) * 0.1 })
  }
  return channels.map(Math.round)
}

let owner
export function useHeroAccent(url, onTint, fullPalette = false) {
  const root = document.documentElement
  const enabled = root.hasAttribute('data-prisma-lab') || root.dataset.theme === 'prisma'
  const token = Symbol()
  function clear() {
    for (const key of ['accent', 'base', 'other', 'deep', 'light', 'contrast']) root.style.removeProperty('--hero-' + key)
  }
  function apply(palette) {
    for (const [key, value] of Object.entries(palette))
      root.style.setProperty('--hero-' + key, 'rgb(' + value.join(', ') + ')')
  }
  let current
  watch(url, src => {
    current = src
    if (!enabled) return
    // Mantener la luz anterior mientras se decodifica el siguiente fondo.
    // En una revisita, aplicar los colores antes de calcular estilos por primera vez.
    const cached = src && fullPalette && bannerPalette(src)
    if (cached) apply(cached)
    else if (!src || owner !== token) clear()
    owner = token
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => {
    current = null
    if (owner === token) clear()
  })

  return event => {
    const img = event.target
    if (!current || img.getAttribute('src') !== current || !img.isConnected) return
    if (fullPalette && enabled && owner === token) {
      const palette = bannerPalette(current, img)
      if (palette) {
        apply(palette)
        onTint?.('rgb(' + palette.accent.join(', ') + ')')
        return
      }
    }
    const rgb = imageRGB(current, img)
    onTint?.(rgb ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` : 'rgb(77, 141, 255)')
    const accent = enabled && owner === token && rgb && accentRGB(rgb)
    if (accent) root.style.setProperty('--hero-accent', `rgb(${accent.join(', ')})`)
  }
}
