import { describe, expect, it } from 'vitest'
import { recommendationsOutsideLibrary as outside } from './recommendations'

describe('recomendaciones fuera de la biblioteca', () => {
  it('excluye IDs aunque cambie el idioma o el tipo del identificador', () => {
    expect(outside([{ al_id: 1, title: 'English' }, { al_id: 2 }], [{ al_id: '1', name: '日本語' }])).toEqual([{ al_id: 2 }])
  })
  it('no mezcla los identificadores AniList y MAL', () => {
    expect(outside([{ al_id: 1 }], [{ mal_id: 1 }])).toHaveLength(1)
    expect(outside([{ mal_id: '1' }], [{ mal_id: 1 }])).toEqual([])
  })
  it('reconoce títulos alternativos exactos y normaliza puntuación', () => {
    expect(outside([{ title: 'English', title_romaji: 'Kaoru Hana' }], [{ name: 'KAORU-HANA' }])).toEqual([])
  })
  it('no oculta otra temporada por un título compartido ni por coincidencias parciales', () => {
    expect(outside([{ al_id: 2, title: 'Serie' }, { title: 'Serie Season 2' }], [{ al_id: 1, title: 'Serie' }])).toHaveLength(2)
  })
  it('no confunde obras sin identidad ni modifica los resultados cacheados', () => {
    const items = [{ al_id: 1 }, {}]
    expect(outside(items, [{ al_id: 1 }])).toEqual([{}])
    expect(items).toHaveLength(2)
  })
})
