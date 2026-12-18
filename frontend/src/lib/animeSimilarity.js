export function buildSimilarityReference(anime, tags = []) {
  return {
    al_id: anime.al_id, title: anime.title, cover: anime.cover,
    episodes: typeof anime.episodes === 'number' ? anime.episodes : anime.total_episodes || 0,
    genres: [...new Set(anime.genres || [])],
    tags: tags.filter(tag => tag.rank >= 60).sort((a, b) => b.rank - a.rank).slice(0, 12),
  }
}

export function similarityReasons(reference, anime, rank) {
  return {
    genres: (anime.genres || []).filter(genre => reference.genres.includes(genre)),
    tags: (anime.tags || []).filter(tag => tag.rank >= rank && reference.tags.some(source => source.name === tag.name)).map(tag => tag.name),
    shorter: !!(reference.episodes && anime.episodes && anime.episodes < reference.episodes),
  }
}
