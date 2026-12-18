// La recuperación es compartida por todas las vistas, no por cada manga.
export function installMangaCoverRetry() {
  const states = new WeakMap()
  const pending = new Set()
  function source(img) {
    if (!(img instanceof HTMLImageElement)) return null
    let url
    try { url = new URL(img.src, location.href) } catch { return null }
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/library/thumb/')) return null
    url.searchParams.delete('_cover_retry')
    return url.href
  }
  function retry(img) {
    const src = source(img)
    if (!src) return
    let state = states.get(img)
    if (state?.src !== src) {
      if (state?.timer) { clearTimeout(state.timer); pending.delete(state.timer) }
      state = { src, attempts: 0 }
      states.set(img, state)
    }
    img.dataset.coverFailed = ''
    if (state.timer || state.attempts >= 2) return
    const timer = setTimeout(() => {
      pending.delete(timer)
      state.timer = null
      if (!img.isConnected || source(img) !== src) { delete img.dataset.coverFailed; return }
      state.attempts++
      const url = new URL(src)
      url.searchParams.set('_cover_retry', `${Date.now()}-${state.attempts}`)
      img.style.removeProperty('display') // ContinueRail oculta la imagen cuando falla.
      img.src = url.href
    }, state.attempts ? 5000 : 1500)
    state.timer = timer
    pending.add(timer)
  }
  function loaded({ target: img }) {
    const state = states.get(img)
    if (state?.timer) { clearTimeout(state.timer); pending.delete(state.timer) }
    states.delete(img)
    if (img instanceof HTMLImageElement) delete img.dataset.coverFailed
  }
  function error({ target }) { retry(target) }
  function online() {
    for (const img of document.querySelectorAll('img[data-cover-failed]')) {
      const state = states.get(img)
      if (state) state.attempts = 0
      retry(img)
    }
  }
  document.addEventListener('error', error, true)
  document.addEventListener('load', loaded, true)
  window.addEventListener('online', online)
  return () => {
    document.removeEventListener('error', error, true)
    document.removeEventListener('load', loaded, true)
    window.removeEventListener('online', online)
    for (const timer of pending) clearTimeout(timer)
    pending.clear()
    for (const img of document.querySelectorAll('img[data-cover-failed]')) delete img.dataset.coverFailed
  }
}
