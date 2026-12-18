export const CINEMA_MODES = [
  { id: 'off', label: 'Original' },
  { id: 'live_lite', label: 'Ligero · SSimSuperRes' },
  { id: 'live_ravu', label: 'RAVU · Antihalos' },
  { id: 'live', label: 'Detallado · FSRCNNX' },
  { id: 'live_rtx', label: 'RTX VSR · NVIDIA' },
]

export function cinemaTier(value) {
  return CINEMA_MODES.some(mode => mode.id === value) ? value : 'live'
}
