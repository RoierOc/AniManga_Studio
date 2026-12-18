// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { vCoverLoad, wasCoverLoaded } from './coverLoad'
it('recuerda la URL cargada, oculta el blur y trata por separado otra portada', () => {
  const image = document.createElement('img')
  const wrapper = document.createElement('div')
  wrapper.innerHTML = '<img class="blurup">'
  wrapper.append(image)
  image.src = '/cover-ready.jpg'
  vCoverLoad.mounted(image)
  expect(image.classList.contains('is-loaded')).toBe(false)
  image.dispatchEvent(new Event('load'))
  expect(wasCoverLoaded('/cover-ready.jpg')).toBe(true)
  expect(wrapper.firstChild.style.opacity).toBe('0')
  const returned = document.createElement('img'); returned.src = '/cover-ready.jpg'
  vCoverLoad.mounted(returned)
  expect(returned.classList.contains('is-loaded')).toBe(true)
  image.src = '/new-cover.jpg'; vCoverLoad.updated(image)
  expect(image.classList.contains('is-loaded')).toBe(false)
  image.dispatchEvent(new Event('error'))
  expect(wasCoverLoaded('/new-cover.jpg')).toBe(false)
  vCoverLoad.beforeUnmount(image); vCoverLoad.beforeUnmount(returned)
})
