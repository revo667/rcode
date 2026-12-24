import { attachPaths, keyNow } from './attach.ts'
import { drafts } from './drafts.ts'
import { get, set, setDraft } from './store.ts'
import { setView } from './views.ts'

export function askAbout(cwd: string, about: { output?: string; path?: string; lines?: string }) {
  const s = get()
  const thread = s.active ? s.threads[s.active] : null
  if (thread?.cwd !== cwd) {
    const known = s.projects.some(p => p.path === cwd)
    if (known) setDraft({ project: cwd })
    set({ active: known || !thread ? null : s.active })
  }
  const key = keyNow()
  const old = drafts.get(key)?.trim()
  const fence = about.output?.includes('```') ? '````' : '```'
  const added = about.output ? `${fence}\n${about.output}\n${fence}\n` : about.lines ? `${about.lines}\n` : ''
  if (added) drafts.set(key, [old, added].filter(Boolean).join('\n\n'))
  if (about.path) attachPaths([about.path], key)
  setView('ai')
}
