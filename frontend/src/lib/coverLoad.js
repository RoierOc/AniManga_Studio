const loaded = new Set()
export const wasCoverLoaded = src => loaded.has(src)
function refresh(image) {
  const src = image.getAttribute('src')
  image.classList.toggle('is-loaded', loaded.has(src))
  if (image.previousElementSibling?.classList.contains('blurup')) image.previousElementSibling.style.opacity = loaded.has(src) ? '0' : ''
  if (image.complete && image.naturalWidth > 0) ready(image)
}
function ready(image) {
  const src = image.getAttribute('src')
  if (!src) return
  loaded.add(src)
  if (loaded.size > 2000) loaded.delete(loaded.values().next().value)
  image.classList.add('is-loaded')
  if (image.previousElementSibling?.classList.contains('blurup')) image.previousElementSibling.style.opacity = '0'
}
function failed(event) {
  loaded.delete(event.target.getAttribute('src'))
  event.target.classList.remove('is-loaded')
  const placeholder = event.target.previousElementSibling
  if (placeholder?.classList.contains('blurup')) placeholder.style.opacity = ''
}
function onLoad(event) { ready(event.target) }
export const vCoverLoad = {
  mounted(image) { image.addEventListener('load', onLoad); image.addEventListener('error', failed); refresh(image) },
  updated: refresh,
  beforeUnmount(image) { image.removeEventListener('load', onLoad); image.removeEventListener('error', failed) },
}
