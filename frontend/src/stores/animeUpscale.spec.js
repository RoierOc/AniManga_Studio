import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'
import { useAnimeUpscaleStore } from './animeUpscale'

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./ui', () => ({ useUiStore: () => ({ toast }) }))

it('muestra ambos episodios activos y avisa si termina el segundo primero', () => {
  setActivePinia(createPinia())
  const store = useAnimeUpscaleStore()
  const primero = { id: '1', video: '01.mkv', estado: 'horneando' }
  const segundo = { id: '2', video: '02.mkv', estado: 'horneando' }
  const finalizado = { ...segundo, nombre: '02.mkv', estado: 'hecho' }

  store.aplicarEstado({ activos: [primero, segundo], cola: [], hechos: [] })
  expect(store.trabajoDe('01.mkv')).toEqual(primero)
  expect(store.trabajoDe('02.mkv')).toEqual(segundo)
  store.aplicarEstado({ activos: [primero], cola: [], hechos: [finalizado] })
  store.aplicarEstado({ activos: [primero], cola: [], hechos: [finalizado] })
  expect(store.trabajoDe('02.mkv')).toBeNull()
  expect(store.hayAlgo).toBe(true)
  expect(toast).toHaveBeenCalledExactlyOnceWith('Escalado listo: 02.mkv', 'success')
})
