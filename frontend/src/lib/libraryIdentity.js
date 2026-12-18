import { toRaw } from 'vue'

function sameData(left, right) {
  left = toRaw(left); right = toRaw(right)
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameData(left[key], right[key]))
}

// Reuse unchanged records so polling does not invalidate every card and detail computed.
export function retainLibraryIdentity(previous, incoming) {
  const byId = new Map(previous.map(item => [item.id, item]))
  const result = incoming.map(item => {
    const old = byId.get(item.id)
    return old && sameData(old, item) ? old : item
  })
  return result.length === previous.length && result.every((item, index) => item === previous[index]) ? previous : result
}
