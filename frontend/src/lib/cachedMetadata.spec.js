import { expect, it, vi } from 'vitest'
import { api } from './api'
import { loadMetadata } from './cachedMetadata'

vi.mock('./api', () => ({ api: { get: vi.fn() } }))

it('reutiliza peticiones en curso y resultados sin volver a consultar', async () => {
  api.get.mockResolvedValue({ recommendations: [] })
  const a = loadMetadata('/metadata/single-flight')
  expect(loadMetadata('/metadata/single-flight')).toBe(a)
  await a
  await loadMetadata('/metadata/single-flight')
  expect(api.get).toHaveBeenCalledTimes(1)
})

it('no conserva respuestas parciales fallidas ni errores de red', async () => {
  api.get.mockClear()
  api.get.mockResolvedValueOnce({ errors: { collection: 'offline' } }).mockResolvedValueOnce({ recommendations: [] })
  await loadMetadata('/metadata/partial')
  await loadMetadata('/metadata/partial')
  expect(api.get).toHaveBeenCalledTimes(2)
  api.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ recommendations: [] })
  await expect(loadMetadata('/metadata/retry')).rejects.toThrow('offline')
  await loadMetadata('/metadata/retry')
  expect(api.get).toHaveBeenCalledTimes(4)
})
