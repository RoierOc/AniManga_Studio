const key = live => (live ? 'cinema' : 'anime') + '-image-v1'

export function imageSettings(live) {
  let saved
  try { saved = JSON.parse(localStorage.getItem(key(live))) } catch { /* use legacy settings */ }
  const level = name => {
    const n = Number(saved?.[name] ?? localStorage.getItem('anime-native-' + name) ?? 1)
    return n >= 0.5 && n <= 3 ? n : 1
  }
  return {
    bright: level('bright'), sat: level('sat'),
    peak: Number.isInteger(saved?.peak) && saved.peak >= 250 && saved.peak <= 10000 ? saved.peak : 0,
    original: saved?.original === true, expand: saved?.expand === true,
  }
}

export function saveImageSettings(player) {
  const { bright, sat, peak, original, expand } = player
  localStorage.setItem(key(player.isLive), JSON.stringify({ bright, sat, peak, original, expand }))
}
