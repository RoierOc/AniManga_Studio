/* El store de media tuvo un fallo que tumbaba TODA la biblioteca con
 * "s.search.trim is not a function": el estado `search` (texto) y una acción `search()` se
 * llamaban igual, y en Pinia la acción queda por encima → `store.search` pasaba a ser una función.
 *
 * Es invisible al escribirlo y solo revienta en tiempo de ejecución, así que se fija aquí.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useMediaStore } from './media'
import { useTagsStore } from './tags'

describe('store de media', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
    setActivePinia(createPinia())
  })
  afterEach(() => vi.unstubAllGlobals())

  it('distingue película y serie con el mismo id y conserva el orden de continuación', () => {
    const s = useMediaStore()
    s.movies = [{ id: 1, kind: 'movie', banner: 'film.jpg' }]
    s.series = [{ id: 1, kind: 'series', banner: 'tv.jpg' }]
    s.continueItems = [
      { kind: 'movie', movie_id: 1, pos: 30, duration: 100 },
      { kind: 'series', series_id: 1, season: 2, num: 4, pos: 60, duration: 100 },
    ]
    const [film, show] = s.heroItems
    expect([film.id, film.progress, film.meta]).toEqual(['movie:1', 30, ['Película']])
    expect([show.id, show.progress]).toEqual(['series:1', 60])
    expect(show.meta).toContain('T2 · Episodio 4')
  })

  it('ningún nombre de acción pisa un campo de estado', () => {
    const s = useMediaStore()
    // Si una acción se llamara igual que un campo, aquí dejaría de ser el tipo esperado.
    expect(typeof s.search).toBe('string')
    expect(typeof s.filter).toBe('string')
    expect(typeof s.runSearch).toBe('function')
  })

  it('filtra y ordena la biblioteca sin romperse', () => {
    const s = useMediaStore()
    s.series = [
      { id: 2, kind: 'series', title: 'Breaking Bad', have: 5, total: 62 },
      { id: 9, kind: 'series', title: 'Arcane', have: 9, total: 9 },
    ]
    s.movies = [{ id: 1, kind: 'movie', title: 'Dune', have: 1, total: 1 }]

    // Sin historial ni progreso, las tres están «sin empezar» y ninguna vista: los contadores de
    // visionado se DERIVAN, así que su estado por defecto tiene que ser el neutro y no un hueco.
    expect(s.counts).toEqual({ all: 3, series: 2, movies: 1, missing: 1,
                              watching: 0, seen: 0, unseen: 3 })

    s.sort = 'title'
    expect(s.items.map(x => x.title)).toEqual(['Arcane', 'Breaking Bad', 'Dune'])

    // La búsqueda es sobre el CAMPO de texto: este era exactamente el camino que reventaba.
    s.search = 'bad'
    expect(s.items.map(x => x.title)).toEqual(['Breaking Bad'])

    s.search = ''
    s.filter = 'missing'
    expect(s.items.map(x => x.title)).toEqual(['Breaking Bad'])
  })

  it('combina tipo, género y estado sin confundir visionado con disponibilidad', () => {
    const s = useMediaStore()
    s.series = [
      { id: 1, kind: 'series', genres: ['Drama'], title: 'A', have: 10, total: 10, watched_count: 1 },
      { id: 2, kind: 'series', genres: ['Drama'], title: 'B', have: 5, total: 10, watched_count: 4 },
      { id: 3, kind: 'series', genres: ['Comedy'], title: 'C', have: 10, total: 10, watched_count: 2 },
    ]
    s.movies = [{ id: 4, kind: 'movie', genres: ['Drama'], title: 'D', have: 1, total: 1, watched_count: 1 }]
    s.libraryKind = 'series'; s.libraryGenre = 'Drama'; s.filter = 'watching'; s.sort = 'progress'
    expect(s.items.map(x => x.id)).toEqual([2, 1])
    s.sort = 'available'
    expect(s.items.map(x => x.id)).toEqual([1, 2])
    expect(s.watchState['series:1']).toBe('watching')
    expect(s.watchState['movie:4']).toBe('seen')
  })

  it('actualiza el resumen en vivo sin contar dos veces el final de un episodio', () => {
    const s = useMediaStore()
    s.series = [{ id: 2, kind: 'series', total: 10, watched_count: 3 }]
    s.progressByKey['series:2:77'] = { pos: 10, watched: false }
    s.notePlayback({ key: 'series:2:77', pos: 1400, duration: 1400, ended: true })
    s.notePlayback({ key: 'series:2:77', pos: 1400, duration: 1400, ended: true })
    expect(s.series[0].watched_count).toBe(4)
  })

  it('marcar todo como no visto no convierte la serie en iniciada solo por la fecha', () => {
    const s = useMediaStore()
    s.series = [{ id: 2, kind: 'series', total: 10, watched_count: 0, last_watched_at: 400, in_progress: false }]
    expect(s.watchState['series:2']).toBeUndefined()
  })

  /* El estado de visionado no lo marca el usuario: se DERIVA de dos listas que pueden decir cosas
     distintas de la misma obra. Ese cruce es justo donde se cuela el fallo. */
  describe('estado de visionado derivado', () => {
    const conBiblioteca = () => {
      const s = useMediaStore()
      s.series = [
        { id: 2, kind: 'series', title: 'Breaking Bad', have: 5, total: 62 },
        { id: 9, kind: 'series', title: 'Arcane', have: 9, total: 9 },
        { id: 4, kind: 'series', title: 'The Bear', have: 0, total: 46 },
      ]
      s.movies = [{ id: 1, kind: 'movie', title: 'Dune', have: 1, total: 1 }]
      return s
    }

    it('«viendo» gana a «vista» cuando la obra está en las dos listas', () => {
      const s = conBiblioteca()
      // Viste 8 episodios de Breaking Bad Y vas por el 9: las dos cosas son ciertas a la vez.
      s.watched = [{ kind: 'series', series_id: 2, watched: true }]
      s.continueItems = [{ series_id: 2, episode_id: 30 }]
      expect(s.watchState['series:2']).toBe('watching')
      expect(s.counts.watching).toBe(1)
      expect(s.counts.seen).toBe(0)
    })

    it('«sin empezar» exige tenerlo EN DISCO', () => {
      const s = conBiblioteca()
      // The Bear tiene 0 episodios descargados: no es un plan para esta noche.
      expect(s.items.map(x => x.title)).toContain('The Bear')
      s.filter = 'unseen'
      expect(s.items.map(x => x.title)).toEqual(['Arcane', 'Breaking Bad', 'Dune'].filter(
        t => s.items.map(x => x.title).includes(t)))
      expect(s.items.map(x => x.title)).not.toContain('The Bear')
    })

    it('el progreso EN VIVO de una película pisa al historial', () => {
      const s = conBiblioteca()
      s.watched = [{ kind: 'movie', movie_id: 1, watched: true }]
      expect(s.watchState['movie:1']).toBe('seen')
      // La vuelves a poner: deja de estar «vista» en cuanto el reproductor dice dónde vas.
      s.progressByKey['movie:1'] = { pos: 300, duration: 9000, watched: false }
      expect(s.watchState['movie:1']).toBe('watching')
    })

    it('una etiqueta filtra por la identidad <kind>:<id>, no por el id suelto', () => {
      const s = conBiblioteca()
      const tags = useTagsStore()
      tags.media = { 'movie:1': ['sci-fi'], 'series:9': ['sci-fi'] }
      s.filter = 'tag:sci-fi'
      // Si el filtro usara sólo el id, la serie 1 (que no existe) o la película 9 se colarían.
      expect(s.items.map(x => x.title).sort()).toEqual(['Arcane', 'Dune'])
    })
  })

  // El minuto al salir del episodio: es la costura que hacía que la ficha mostrara el progreso
  // VIEJO hasta recargar. Y "visto" tiene que exigir haber llegado al final de verdad.
  it('notePlayback parchea el progreso en vivo y sólo marca visto al final', () => {
    const s = useMediaStore()
    s.continueItems = [{ series_id: 2, episode_id: 77, pos: 0, duration: 0, at: 0 }]

    s.notePlayback({ key: 'series:2:77', pos: 610.4, duration: 2700, ended: false })
    expect(s.progressByKey['series:2:77']).toEqual({ pos: 610, duration: 2700, watched: false })
    expect(s.continueItems[0].pos).toBe(610)

    // Abandonar faltando <2 min = visto → la posición se limpia (no reanudar en el final).
    s.notePlayback({ key: 'series:2:77', pos: 2650, duration: 2700, ended: false })
    expect(s.progressByKey['series:2:77']).toEqual({ pos: 0, duration: 2700, watched: true })
  })
})
