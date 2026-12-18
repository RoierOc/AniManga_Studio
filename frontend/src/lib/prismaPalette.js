// Los 72 sectores de tono y los umbrales reproducen el muestreo de Prisma.
function rgb(hue, light, saturation) {
  const amplitude = saturation * Math.min(light, 1 - light)
  return [0, 8, 4].map(offset => {
    const k = (offset + hue / 6) % 12
    return Math.round(255 * (light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  })
}

function luminance(channels) {
  return channels.reduce((sum, c, i) => {
    const v = c / 255
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  }, .05)
}

export function artworkPalette(pixels) {
  const bins = new Float64Array(72)
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b)
    const light = (hi + lo) / 510
    if (light <= .075 || light >= .95) continue
    const delta = hi - lo
    const saturation = delta / (255 - Math.abs(hi + lo - 255))
    if (saturation <= .13) continue
    const h = hi === r ? (g - b) / delta : hi === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
    bins[(Math.round(h * 12) + 72) % 72] += saturation ** 1.6 * (1 - Math.abs(.5 - light))
  }
  const sorted = Array.from(bins.keys()).sort((a, b) => bins[b] - bins[a])
  const neutral = !bins[sorted[0]]
  const hue = neutral ? 45 : sorted[0]
  const second = sorted.find(k => {
    const d = Math.abs(k - hue)
    return Math.min(d, 72 - d) >= 10 && bins[k] > bins[hue] * .04
  }) ?? (hue + 36) % 72
  const base = rgb(hue, .085, neutral ? .16 : .58)
  const accent = k => [.68, .73, .78, .83, .88].map(l => rgb(k, l, neutral ? .16 : .91))
    .find(c => luminance(c) / luminance(base) > 5)
  return {
    base, accent: accent(hue), other: accent(second),
    deep: rgb(hue, .047, neutral ? .12 : .43),
    light: rgb(hue, .86, neutral ? .18 : .88),
    contrast: accent((hue + 36) % 72),
  }
}

const cache = new Map()
export function bannerPalette(url, image) {
  if (!image || cache.has(url)) return cache.get(url)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 56
    canvas.height = 36
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(image, 0, 0, 56, 36)
    const palette = artworkPalette(ctx.getImageData(0, 0, 56, 36).data)
    if (cache.size >= 100) cache.delete(cache.keys().next().value)
    cache.set(url, palette)
    return palette
  } catch { return null }
}

// Local a cada tarjeta o diálogo. Conserva la paleta de la pantalla al cerrar.
export function tintArtwork({ target: image }) {
  if (document.documentElement.dataset.theme !== 'prisma') return
  const host = image.closest('[data-artwork]')
  if (!host) return
  const palette = bannerPalette(image.currentSrc || image.src, image)
  for (const key of ['base', 'accent', 'other']) {
    if (palette) host.style.setProperty('--art-' + key, 'rgb(' + palette[key].join(',') + ')')
    else host.style.removeProperty('--art-' + key)
  }
}
