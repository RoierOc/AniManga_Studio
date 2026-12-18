const observers = new WeakMap()
export const vHeroFrame = {
  mounted(img, binding) {
    if (!window.ResizeObserver) return
    const art = binding.modifiers.probe ? img.previousElementSibling : img
    const frame = art.parentElement
    let point, rect, disposed = false
    async function loaded() {
      point = null
      art.style.removeProperty('--focus')
      art.closest('.hero')?.style.removeProperty('--edge-wash')
      if (document.documentElement.dataset.theme !== 'prisma' || img.naturalWidth <= img.naturalHeight) return
      const src = img.currentSrc
      const result = await focusFor(src)
      if (disposed || src !== img.currentSrc) return
      if (Number.isFinite(result?.wash)) art.closest('.hero')?.style.setProperty('--edge-wash', result.wash + '%')
      if (Number.isFinite(result?.x) && Number.isFinite(result.y)) {
        point = result
        fit()
      }
    }
    function fit() {
      if (!point || !rect?.width || !rect.height) return
      const ratio = img.naturalWidth / img.naturalHeight * rect.height / rect.width
      art.style.setProperty('--focus', focusPosition(point.x, .68, ratio) + '% ' + focusPosition(point.y, .38, 1/ratio) + '%')
    }
    const observer = new ResizeObserver(([entry]) => {
      rect = entry.contentRect
      fit()
    })
    observer.observe(frame)
    img.addEventListener('load', loaded)
    if (img.complete && img.naturalWidth) loaded()
    observers.set(img, () => {
      disposed = true
      art.closest('.hero')?.style.removeProperty('--edge-wash')
      observer.disconnect()
      img.removeEventListener('load', loaded)
    })
  },
  beforeUnmount(img) { observers.get(img)?.() },
}

const focusCache = new Map()
function focusFor(src) {
  const url = new URL(src)
  if (url.origin !== location.origin) return
  const path = url.pathname === '/api/img' ? '/api/img/focus' + url.search
    : url.pathname.startsWith('/prisma-media/') ? url.pathname.replace('/prisma-media/', '/prisma-focus/') : ''
  if (!path) return
  if (!focusCache.has(path)) {
    if (focusCache.size >= 128) focusCache.delete(focusCache.keys().next().value)
    focusCache.set(path, fetch(path).then(r => {
      if (!r.ok) throw Error()
      return r.json()
    }).catch(() => { focusCache.delete(path); return {} }))
  }
  return focusCache.get(path)
}

export function focusPosition(subject, target, ratio) {
  if (ratio <= 1.001) return 50
  return Math.min(100, Math.max(0, 100 * (subject * ratio - target) / (ratio - 1)))
}

const logoCache = new Map()
export function styleLogo({ target: img }) {
  if (document.documentElement.dataset.theme !== 'prisma') return
  img.style.removeProperty('filter')
  const src = img.currentSrc
  let tone = logoCache.get(src)
  if (!tone) {
    tone = logoTone(img)
    if (!tone) return
    if (logoCache.size >= 100) logoCache.delete(logoCache.keys().next().value)
    if (src) logoCache.set(src, tone)
  }
  if (tone === 'invalid') img.dispatchEvent(new Event('error'))
  if (tone === 'dark') img.style.filter = 'drop-shadow(0 0 .12rem #fff) drop-shadow(0 0 .4rem #ffffff80)'
}

function logoTone(img) {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 32
  try {
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, 64, 32)
    const pixels = ctx.getImageData(0, 0, 64, 32).data
    let ink = 0, light = 0, clear = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i+3] < 40) clear++
      if (pixels[i+3] < 150) continue
      ink++
      light += pixels[i] * .21 + pixels[i+1] * .72 + pixels[i+2] * .07
    }
    if (!ink || clear < 20 || img.naturalWidth < 128) return 'invalid'
    return light / ink < 105 ? 'dark' : 'light'
  } catch { /* El CDN puede impedir la lectura del lienzo. */ }
}
