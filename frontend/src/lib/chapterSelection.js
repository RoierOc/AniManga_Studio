export function chapterSelection(chapters, selected) {
  const rows = chapters.filter(c => selected.has(String(c.chapter)))
  const remote = c => !!(c._sourceId || c._mdChapterId || c._covMulti)
  return { all: rows.map(c => String(c.chapter)), local: rows.filter(c => !remote(c)).map(c => String(c.chapter)), remote: rows.filter(remote).map(c => String(c.chapter)) }
}
