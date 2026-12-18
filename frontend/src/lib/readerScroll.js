// Page centers are ordered in the strip; unloaded zero-height pages may share a center.
export function nearestReaderPage(images, middle) {
  if (!images.length) return 0
  const center = index => images[index].offsetTop + images[index].offsetHeight / 2
  function firstAtOrAfter(value) {
    let low = 0, high = images.length
    while (low < high) {
      const index = (low + high) >>> 1
      if (center(index) < value) low = index + 1
      else high = index
    }
    return low
  }
  const right = firstAtOrAfter(middle)
  if (!right) return 0
  const leftCenter = center(right - 1)
  if (right === images.length || middle - leftCenter <= center(right) - middle)
    return firstAtOrAfter(leftCenter)
  return right
}
