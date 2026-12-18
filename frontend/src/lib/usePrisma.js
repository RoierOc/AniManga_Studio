import { ref, onScopeDispose } from 'vue'

export function usePrisma() {
  const root = document.documentElement
  const active = ref(root.dataset.theme === 'prisma')
  if (root.hasAttribute('data-prisma-lab')) {
    const observer = new MutationObserver(() => { active.value = root.dataset.theme === 'prisma' })
    observer.observe(root, { attributeFilter: ['data-theme'] })
    onScopeDispose(() => observer.disconnect())
  }
  return active
}
