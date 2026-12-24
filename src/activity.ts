import { agentMeta } from './agents/types.ts'
import { findModel } from './model.ts'
import type { State } from './store.ts'

export interface Presence {
  on: boolean
  project: boolean
}

export interface Activity {
  details: string
  state?: string
}

const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text)

export function activityOf(s: State, folder: string | null): Activity {
  const place = s.presence.project ? folder?.split('/').at(-1) : undefined
  const line = (details: string, ...rest: (string | undefined)[]): Activity => {
    const state = rest.filter(Boolean).join(', ')
    return state.length > 1 ? { details: short(details), state: short(state) } : { details: short(details) }
  }
  if (s.view === 'terminal') return line('In the terminal', place)
  if (s.view === 'ide') {
    const language = s.ide.page === 'files' ? s.ide.cursor?.language : undefined
    return line(language ? `Editing ${language}` : 'In the editor', place)
  }
  const working = Object.keys(s.runtime).filter(id => s.runtime[id].running && s.threads[id])
  if (working.length > 1) return line(`${working.length} agents working`, place)
  const thread = s.threads[working[0] ?? s.active ?? '']
  const agent = thread?.agent ?? s.draft.agent
  const catalog = s.catalog[agent]
  const model = findModel(catalog?.models ?? [], (thread ?? s.draft).models[agent] ?? catalog?.current)?.name
  return line(`${working.length ? 'Working' : 'Chatting'} with ${agentMeta(agent).name}`, model, place)
}
