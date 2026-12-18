export function scrollContainerSelector(element) {
  if (!(element instanceof Element) || element === document.documentElement || element === document.body) return null
  const parts = []
  for (let node = element; node && node !== document.body; node = node.parentElement) {
    const siblings = [...(node.parentElement?.children || [])].filter(child => child.tagName === node.tagName)
    parts.unshift(`${node.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(node) + 1})`)
  }
  return `body > ${parts.join(' > ')}`
}
export function restoreContainerScroll(positions = {}) {
  let pending = false
  for (const [selector, position] of Object.entries(positions)) {
    const element = document.querySelector(selector)
    if (!element) { pending = true; continue }
    element.scrollTop = position.top
    element.scrollLeft = position.left
    if (Math.abs(element.scrollTop - position.top) > 2 || Math.abs(element.scrollLeft - position.left) > 2) pending = true
  }
  return pending
}
