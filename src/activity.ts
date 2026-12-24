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
  const language = s.view === 'ide' && s.ide.page === 'files' ? s.ide.cursor?.language : undefined
  const details = s.view === 'ai' ? 'Workspace' : s.view === 'terminal' ? 'In the terminal' : language ? `Editing ${language}` : 'In the editor'
  return place && place.length > 1 ? { details: short(details), state: short(place) } : { details: short(details) }
}
