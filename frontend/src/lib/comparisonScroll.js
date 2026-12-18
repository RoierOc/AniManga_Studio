export function syncComparisonScroll(from, to) {
  if (!from || !to) return
  const fraction = (position, size, viewport) => size > viewport ? Math.max(0, Math.min(1, position / (size - viewport))) : 0
  to.scrollTop = fraction(from.scrollTop, from.scrollHeight, from.clientHeight) * Math.max(0, to.scrollHeight - to.clientHeight)
  to.scrollLeft = fraction(from.scrollLeft, from.scrollWidth, from.clientWidth) * Math.max(0, to.scrollWidth - to.clientWidth)
}
