import { expect, it, vi } from 'vitest'
import { coverRGB } from './coverColor'

it('comparte cargas simultáneas y expulsa colores antiguos', async () => {
  let count = 0
  vi.stubGlobal('Image', class { set src(url) { count++; queueMicrotask(() => this.onerror()) } })
  try {
    await Promise.all([coverRGB('one'), coverRGB('one')])
    await coverRGB('one')
    expect(count).toBe(1)
    for (let i = 0; i < 256; i++) await coverRGB('cover-' + i)
    await coverRGB('one')
    expect(count).toBe(258)
  } finally {
    vi.unstubAllGlobals()
  }
})
