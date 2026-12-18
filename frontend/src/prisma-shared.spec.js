// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import CommandPalette from './components/ui/CommandPalette.vue'
import ContextMenu from './components/ui/ContextMenu.vue'

const { services } = vi.hoisted(() => ({
  services: {
    ui: { hiddenModeActive: false, goto: vi.fn(), showRetro: false, showShortcuts: false },
    anime: { library: [], sub: '' },
    media: { all: [], setSub: vi.fn(), openDetail: vi.fn() },
    manga: { open: vi.fn() },
    novels: { library: [], openDetail: vi.fn() },
    home: {
      continueAll: [
        { key: 'manga:1', title: 'Lectura Alfa', label: 'Tomo 1' },
        { key: 'manga:2', title: 'Lectura Beta', label: 'Tomo 2' },
      ],
      resume: vi.fn(), _mangaVisible: true, _cargarMangaVisible: vi.fn(),
    },
    api: { get: vi.fn().mockResolvedValue([]) },
  },
}))

vi.mock('@/lib/usePrisma', () => ({ usePrisma: () => ({ value: false }) }))
vi.mock('@/lib/prismaPalette', () => ({ tintArtwork: vi.fn() }))
vi.mock('@/lib/api', () => ({ api: services.api }))
vi.mock('@/lib/img', () => ({ imgProxy: url => url }))
vi.mock('@/lib/useModal', () => ({ useModal: vi.fn() }))
vi.mock('@/stores/ui', () => ({
  useUiStore: () => services.ui,
  VIEWS: [{ group: 'Inicio', items: [{ id: 'home', label: 'Inicio', icon: 'home' }] }],
}))
vi.mock('@/stores/anime', () => ({ useAnimeStore: () => services.anime }))
vi.mock('@/stores/media', () => ({ useMediaStore: () => services.media }))
vi.mock('@/stores/manga', () => ({ useMangaStore: () => services.manga }))
vi.mock('@/stores/novels', () => ({ useNovelsStore: () => services.novels }))
vi.mock('@/stores/home', () => ({ useHomeStore: () => services.home }))

const wrappers = []
const originalScrollIntoView = Element.prototype.scrollIntoView

function mounted(component, options) {
  const wrapper = mount(component, { attachTo: document.body, ...options })
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  services.api.get.mockResolvedValue([])
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.innerHTML = ''
  if (originalScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView
  else delete Element.prototype.scrollIntoView
})

async function openPalette() {
  const wrapper = mounted(CommandPalette)
  await wrapper.vm.show()
  await flushPromises()
  return wrapper
}

it('CommandPalette mueve la selección con flechas y Enter ejecuta esa fila', async () => {
  const wrapper = await openPalette()
  const input = document.querySelector('.cp__input')
  const rows = [...document.querySelectorAll('.cp__row')]

  expect(rows[0].textContent).toContain('Lectura Alfa')
  expect(rows[1].textContent).toContain('Lectura Beta')
  await input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await nextTick()
  expect(rows[1].classList.contains('is-sel')).toBe(true)
  await input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
  await nextTick()
  expect(rows[0].classList.contains('is-sel')).toBe(true)
  await input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await nextTick()
  expect(rows[1].classList.contains('is-sel')).toBe(true)
  await input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

  expect(services.home.resume).toHaveBeenCalledOnce()
  expect(services.home.resume).toHaveBeenCalledWith(services.home.continueAll[1])
  wrapper.unmount()
})

it('CommandPalette al pulsar un resultado ejecuta la fila pulsada', async () => {
  await openPalette()
  const rows = [...document.querySelectorAll('.cp__row')]
  rows[1].click()

  expect(services.home.resume).toHaveBeenCalledOnce()
  expect(services.home.resume).toHaveBeenCalledWith(services.home.continueAll[1])
})

it('ContextMenu Escape cierra el menú y devuelve el foco al ancla', async () => {
  const Host = defineComponent({
    components: { ContextMenu },
    setup() {
      return {
        open: ref(true),
        anchor: ref(null),
        items: [{ label: 'Abrir', action: vi.fn() }],
      }
    },
    template: '<button ref="anchor">Ancla</button><ContextMenu v-model:open="open" :anchor="anchor" :items="items" />',
  })
  mounted(Host)
  await flushPromises()
  const anchor = document.querySelector('button')
  expect(document.querySelector('[role="menu"] button')).toBe(document.activeElement)

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await nextTick()

  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(document.activeElement).toBe(anchor)
})
