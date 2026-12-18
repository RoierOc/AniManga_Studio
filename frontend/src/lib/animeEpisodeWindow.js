export const ANIME_EPISODE_PAGE_SIZE = 70

export function animeEpisodeWindow(episodes, visibleCount = ANIME_EPISODE_PAGE_SIZE) {
  const visible = episodes.slice(0, visibleCount)
  return {
    episodes: visible,
    hasMore: visible.length < episodes.length,
    nextCount: Math.min(episodes.length, visibleCount + ANIME_EPISODE_PAGE_SIZE),
  }
}
