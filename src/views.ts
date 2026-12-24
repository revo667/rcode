import { flushSync } from 'react-dom'
import type { View } from './model.ts'
import { get, persist, set } from './store.ts'

export const VIEWS: { id: View; name: string }[] = [
  { id: 'ai', name: 'AI' },
  { id: 'terminal', name: 'Terminal' },
  { id: 'ide', name: 'IDE' },
]

export function sweep(apply: () => void, kind: 'colors' | 'view') {
  const root = document.documentElement
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
  root.dataset.sweep = kind
  void document.startViewTransition(() => flushSync(apply)).finished.finally(() => delete root.dataset.sweep)
}

export function setView(view: View) {
  if (get().view === view) return set({ settings: false })
  sweep(() => set({ view, settings: false }), 'view')
  persist()
}

export function go(place: string) {
  set({ place })
}
