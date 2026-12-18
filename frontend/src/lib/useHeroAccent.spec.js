// @vitest-environment happy-dom
import { effectScope, ref } from "vue"
import { vi } from "vitest"
import { expect, it } from 'vitest'
import { accentRGB, useHeroAccent } from './useHeroAccent'

it('reserva el azul para arte neutro y conserva el matiz de la obra', () => {
  expect(accentRGB({ r: 90, g: 87, b: 86 })).toBeNull()
  expect(accentRGB({ r: 14, g: 10, b: 35 })[2]).toBe(255)
})

it('mantiene contraste AA con la tinta y la superficie elevada', () => {
  for (let r = 0; r <= 255; r += 51)
    for (let g = 0; g <= 255; g += 51)
      for (let b = 0; b <= 255; b += 51) {
        const rgb = accentRGB({ r, g, b })
        if (!rgb) continue
        const light = rgb.reduce((v, c, i) =>
          v + [0.2126, 0.7152, 0.0722][i] * ((c / 255 + 0.055) / 1.055) ** 2.4, 0)
        expect(light).toBeGreaterThan(0.38)
      }
})

vi.mock('./coverColor', () => ({ imageRGB: () => ({ r: 205, g: 20, b: 120 }) }))

it('ignora la portada anterior y libera el acento al salir de la vista', () => {
  const root = document.documentElement
  root.dataset.prismaLab = ''
  const scope = effectScope()
  const url = ref('/a')
  const load = scope.run(() => useHeroAccent(url))
  const target = document.createElement('img')
  root.append(target)
  const color = () => root.style.getPropertyValue('--hero-accent')
  try {
    target.setAttribute('src', '/a')
    url.value = '/b'
    load({ target })
    expect(color()).toBe('')
    target.setAttribute('src', '/b')
    load({ target })
    expect(color()).toContain('rgb')
    scope.stop()
    expect(color()).toBe('')
  } finally {
    scope.stop()
    target.remove()
    delete root.dataset.prismaLab
  }
})

it('recupera la paleta de una obra conocida antes de que la imagen vuelva a cargar', () => {
  const root = document.documentElement
  root.dataset.theme = 'prisma'
  const url = ref('/hero-revisit')
  const scope = effectScope()
  const image = document.createElement('img')
  image.src = url.value
  root.append(image)
  const ctx = { drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray([30, 100, 240, 255]) }) }
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  try {
    const load = scope.run(() => useHeroAccent(url, null, true))
    load({ target: image })
    const base = root.style.getPropertyValue('--hero-base')
    expect(base).toBeTruthy()
    url.value = ''
    expect(root.style.getPropertyValue('--hero-base')).toBe('')
    url.value = '/hero-revisit'
    expect(root.style.getPropertyValue('--hero-base')).toBe(base)
    expect(ctx.drawImage).toHaveBeenCalledOnce()
  } finally {
    scope.stop()
    canvas.mockRestore()
    image.remove()
    delete root.dataset.theme
  }
})
