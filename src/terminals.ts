import { api } from './bridge.ts'
import { uid, type TerminalTab } from './model.ts'
import { get, placeOf, set } from './store.ts'

export function patchTerminal(id: string, patch: Partial<TerminalTab>) {
  set(s => ({ terminals: s.terminals.map(t => (t.id === id ? { ...t, ...patch } : t)) }))
}

export function newTerminal(cwd = placeOf(get())) {
  if (!cwd) return
  const id = uid()
  const tab: TerminalTab = { id, cwd, name: 'shell', busy: false, flowing: false }
  set(s => ({ terminals: [...s.terminals, tab], terminal: id, place: cwd, settings: false }))
}

export function showTerminal(id: string) {
  const terminal = get().terminals.find(t => t.id === id)
  if (terminal) set({ terminal: id, place: terminal.cwd, settings: false })
}

export function dropTerminal(id: string) {
  set(s => {
    const at = s.terminals.findIndex(t => t.id === id)
    if (at < 0) return {}
    const terminals = s.terminals.filter(t => t.id !== id)
    const next = terminals[Math.min(at, terminals.length - 1)]
    return { terminals, terminal: s.terminal === id ? (next?.id ?? null) : s.terminal }
  })
}

export function closeTerminal(id: string) {
  api.closeTerminal(id).catch(() => {})
  dropTerminal(id)
}

export const shellQuote = (path: string) => (/^[\w@%+=:,./~-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`)
