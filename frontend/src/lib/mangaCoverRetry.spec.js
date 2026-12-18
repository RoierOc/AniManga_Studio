// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installMangaCoverRetry } from './mangaCoverRetry'

let stop
beforeEach(() => { vi.useFakeTimers(); stop = installMangaCoverRetry() })
afterEach(() => { stop(); document.body.innerHTML = ''; vi.useRealTimers() })
function image(src = '/api/library/thumb/Obra?v=original') {
  const img = document.createElement('img')
  img.src = src
  document.body.append(img)
  return img
}
function fail(img) { img.dispatchEvent(new Event('error')) }

it('recupera una portada oculta conservando su revisión y limita los reintentos', () => {
  const img = image()
  fail(img)
  img.style.display = 'none'
  vi.advanceTimersByTime(1500)
  expect(img.style.display).toBe('')
  expect(new URL(img.src).searchParams.get('v')).toBe('original')
  expect(new URL(img.src).searchParams.get('_cover_retry')).toContain('-1')
  fail(img)
  vi.advanceTimersByTime(5000)
  expect(new URL(img.src).searchParams.get('_cover_retry')).toContain('-2')
  const last = img.src
  fail(img)
  vi.advanceTimersByTime(60000)
  expect(img.src).toBe(last)
})

it('no reintenta páginas, anime ni otros servidores', () => {
  for (const src of ['/uploads/pagina.jpg', '/api/anime/thumb/a', 'https://example.com/api/library/thumb/a']) {
    const img = image(src), original = img.src
    fail(img)
    vi.advanceTimersByTime(60000)
    expect(img.src).toBe(original)
  }
})

it('cancela tras cargar y no pide imágenes retiradas de la vista', () => {
  const img = image(), other = image()
  fail(img); fail(other)
  img.dispatchEvent(new Event('load'))
  other.remove()
  vi.advanceTimersByTime(60000)
  expect(img.src).not.toContain('_cover_retry')
  expect(other.src).not.toContain('_cover_retry')
})

it('recupera el presupuesto al volver la conexión', () => {
  const img = image()
  fail(img); vi.advanceTimersByTime(1500)
  fail(img); vi.advanceTimersByTime(5000)
  fail(img)
  window.dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(1500)
  expect(new URL(img.src).searchParams.get('_cover_retry')).toContain('-1')
})

it('no reutiliza un reintento pendiente al cambiar de manga', () => {
  const img = image()
  fail(img)
  img.src = '/api/library/thumb/Otra?v=nueva'
  fail(img)
  vi.advanceTimersByTime(1500)
  expect(new URL(img.src).pathname).toBe('/api/library/thumb/Otra')
})
