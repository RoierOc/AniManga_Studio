import { expect, it, vi } from 'vitest'
import { confirmDownloadSpace } from './animeDownloadSpace'
import { api } from './api'
vi.mock('./api', () => ({ api: { post: vi.fn() } }))

it('advierte si falta espacio y permite cancelar; un fallo no se presenta como espacio libre', async () => {
  const ui = { confirm: vi.fn().mockResolvedValue(false) }
  api.post.mockResolvedValueOnce({ destination: 'E:\\Anime', required_bytes: 200, free_bytes: 100, insufficient: true })
  expect(await confirmDownloadSpace(ui, { required_bytes: 200 })).toBe(false)
  expect(ui.confirm.mock.calls[0][0]).toMatchObject({ danger: true, confirmLabel: 'Continuar igualmente' })
  expect(ui.confirm.mock.calls[0][0].body).toContain('100 B')
  api.post.mockRejectedValueOnce(new Error('timeout'))
  await confirmDownloadSpace(ui, {})
  expect(ui.confirm.mock.calls[1][0].body).toContain('desconocido')
})
