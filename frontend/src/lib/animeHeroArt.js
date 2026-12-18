import { api } from './api'
import { heroImage } from './img'

// El carrusel y la ficha pueden usar fondos distintos. No modificar la biblioteca.
export function heroArtFor(cache, anime) {
  const entry = cache?.[anime.id]
  const extra = entry?.source === anime.banner ? entry : null
  return {
    art: (!anime.banner_locked && extra?.banner) || anime.banner || '',
    logo: anime.logo || extra?.logo || '',
  }
}

function usable(width, height) {
  return Math.min(width, height * 16 / 9)
}

export async function improveHero(cache, anime, image) {
  if (!anime?.id || !image || image.getAttribute('src') !== heroImage(anime.banner)) return
  const { id, banner: source } = anime
  if (cache[id]?.source === source) return
  const width = usable(image.naturalWidth, image.naturalHeight)
  const compare = !anime.banner_locked && width < 3840
  if (!compare && anime.logo) return
  cache[id] = { source }
  const entry = cache[id]
  try {
    const art = await api.get(`/api/anime/library/${encodeURIComponent(id)}/hero-art`)
    if (art.logo) entry.logo = art.logo
    if (!compare || !art.banner || heroImage(art.banner) === heroImage(source)) return
    // No sustituir la imagen visible hasta saber que el original carga y mejora el recorte.
    const alternative = new Image()
    alternative.src = heroImage(art.banner)
    await alternative.decode()
    const { naturalWidth: w, naturalHeight: h } = alternative
    if (w / h >= 1.4 && w / h <= 2.2 && usable(w, h) > width) entry.banner = art.banner
  } catch {
    if (cache[id] === entry) delete cache[id]
  }
}
