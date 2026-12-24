import { useSyncExternalStore } from 'react'
import { AGENTS, type AgentId, type Mode } from './agents/types.ts'
import { api } from './bridge.ts'
import { pathsOf, type Attachment } from './files.ts'
import type { AgentInfo, Catalog, Entry, FileTab, Found, GitStatus, Project, Runtime, TerminalTab, Thread, View } from './model.ts'
import { EDITOR_PREFS, TERMINAL_PREFS, type EditorPrefs, type TerminalPrefs } from './prefs.ts'
import type { Presence } from './activity.ts'
import { readUsage, usageError, type AgentUsage } from './usage.ts'

export interface Draft {
  project: string | null
  agent: AgentId
  mode: Mode
  worktree: boolean
  models: Partial<Record<AgentId, string>>
  efforts: Partial<Record<AgentId, string>>
}

export interface VoiceState {
  on: boolean
  listening: boolean
  muted: boolean
  partial: string
  saying: string | null
  reading: string | null
  voices: { id: string; name: string; quality: number }[]
  microphones: { id: string; name: string }[]
  system: string
  microphone: string | null
  silent: string | null
  id: string | null
  rate: number
  pause: number
}

export interface Effects {
  intro: boolean
  rain: boolean
  dust: boolean
}

export interface UsageEntry {
  at: number
  loading: boolean
  data?: AgentUsage
  error?: string
}

export interface Workbench {
  tabs: FileTab[]
  active: Record<string, string | null>
  expanded: Record<string, string[]>
  dirs: Record<string, Entry[]>
  palette: 'files' | 'text' | null
  cursor: { line: number; column: number; selected: number; language: string; indent: string } | null
  jump: { path: string; line: number } | null
  page: 'files' | 'extensions'
  naming: { at: string; kind: 'file' | 'folder' | 'rename' } | null
  problems: Record<string, number>
  servers: Record<string, 'starting' | 'ready' | 'failed'>
}

export interface AgentUpdate {
  state: 'checking' | 'waiting' | 'done' | 'failed'
  from?: string | null
  to?: string | null
  error?: string
}

export interface State {
  updates: Partial<Record<AgentId, AgentUpdate>>
  autoUpdate: boolean
  presence: Presence
  view: View
  place: string | null
  terminals: TerminalTab[]
  terminal: string | null
  terminalPrefs: TerminalPrefs
  editorPrefs: EditorPrefs
  ide: Workbench
  extensions: Record<string, boolean>
  tools: Record<string, Found>
  installing: Record<string, string>
  ready: boolean
  agents: AgentInfo[]
  projects: Project[]
  threads: Record<string, Thread>
  runtime: Record<string, Runtime>
  active: string | null
  draft: Draft
  catalog: Partial<Record<AgentId, Catalog>>
  probing: Partial<Record<AgentId, boolean>>
  probeErrors: Partial<Record<AgentId, string>>
  git: Record<string, GitStatus>
  paper: boolean
  sidebar: boolean
  inspector: 'changes' | 'handoff' | null
  toast: string | null
  voice: VoiceState
  effects: Effects
  settings: boolean
  usage: Partial<Record<AgentId, UsageEntry>>
  attachments: Record<string, Attachment[]>
  attaching: Record<string, number>
  dropping: boolean
}

let state: State = {
  updates: {},
  autoUpdate: true,
  presence: { on: true, project: false },
  view: 'ai',
  place: null,
  terminals: [],
  terminal: null,
  terminalPrefs: TERMINAL_PREFS,
  editorPrefs: EDITOR_PREFS,
  extensions: {},
  tools: {},
  installing: {},
  ide: { tabs: [], active: {}, expanded: {}, dirs: {}, palette: null, cursor: null, jump: null, page: 'files', naming: null, problems: {}, servers: {} },
  ready: false,
  agents: AGENTS.map(a => ({ id: a.id, path: null, version: null })),
  projects: [],
  threads: {},
  runtime: {},
  active: null,
  draft: { project: null, agent: 'claude', mode: 'ask', worktree: false, models: {}, efforts: {} },
  catalog: {},
  probing: {},
  probeErrors: {},
  git: {},
  paper: false,
  sidebar: true,
  inspector: null,
  toast: null,
  voice: {
    on: false,
    listening: false,
    muted: false,
    partial: '',
    saying: null,
    reading: null,
    voices: [],
    microphones: [],
    system: '',
    microphone: null,
    silent: null,
    id: null,
    rate: 1.1,
    pause: 1.1,
  },
  effects: { intro: true, rain: true, dust: true },
  settings: false,
  usage: {},
  attachments: {},
  attaching: {},
  dropping: false,
}

const listeners = new Set<() => void>()

export const get = () => state

export function set(patch: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  listeners.forEach(f => f())
}

export const onChange = (f: () => void) => void listeners.add(f)

const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}

export const useStore = <T>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state))

const IDLE: Runtime = { running: false, queue: [], startedAt: 0, unread: false, phase: 'think' }
export const runtimeOf = (s: State, id: string | null): Runtime => (id && s.runtime[id]) || IDLE

export const placeOf = (s: State): string | null => {
  if (s.view === 'terminal') {
    const terminal = s.terminals.find(t => t.id === s.terminal)
    if (terminal) return terminal.cwd
  }
  const own = (s.active && s.threads[s.active]?.cwd) || s.draft.project
  return s.view === 'ai' ? own : (s.place ?? own)
}

export const setIde = (patch: Partial<Workbench> | ((w: Workbench) => Partial<Workbench>)) =>
  set(s => ({ ide: { ...s.ide, ...(typeof patch === 'function' ? patch(s.ide) : patch) } }))

export function setRuntime(id: string, patch: Partial<Runtime>) {
  set(s => ({ runtime: { ...s.runtime, [id]: { ...runtimeOf(s, id), ...patch } } }))
}

const saves = new Map<string, ReturnType<typeof setTimeout>>()

export function setThread(id: string, patch: Partial<Thread> | ((t: Thread) => Partial<Thread>)) {
  const thread = state.threads[id]
  if (!thread) return
  const next = { ...thread, ...(typeof patch === 'function' ? patch(thread) : patch) }
  set({ threads: { ...state.threads, [id]: next } })
  if (!saves.has(id))
    saves.set(
      id,
      setTimeout(() => {
        saves.delete(id)
        const latest = state.threads[id]
        if (latest) api.saveThread(latest).catch(e => toast(`Couldn't save the chat: ${e}`))
      }, 700),
    )
}

export function dropThread(id: string) {
  clearTimeout(saves.get(id))
  saves.delete(id)
  const { [id]: _, ...threads } = state.threads
  const { [id]: __, ...runtime } = state.runtime
  set({ threads, runtime, active: state.active === id ? null : state.active })
  api.deleteThread(id).catch(e => toast(String(e)))
}

let settingsTimer: ReturnType<typeof setTimeout> | undefined

export function persist() {
  clearTimeout(settingsTimer)
  settingsTimer = setTimeout(() => {
    const { draft, paper, sidebar, inspector, catalog, effects, voice, view, ide, terminalPrefs, editorPrefs, extensions, autoUpdate, presence } = state
    const workbench = { tabs: ide.tabs.map(({ path, root }) => ({ path, root })), active: ide.active, expanded: ide.expanded }
    const { id, rate, pause, microphone } = voice
    api.saveSettings({ draft, paper, sidebar, inspector, catalog, effects, view, terminalPrefs, editorPrefs, extensions, autoUpdate, presence, ide: workbench, voice: { id, rate, pause, microphone } }).catch(() => {})
  }, 400)
}

export function setDraft(patch: Partial<Draft>) {
  set(s => ({ draft: { ...s.draft, ...patch } }))
  persist()
}

let toastTimer: ReturnType<typeof setTimeout> | undefined

export function toast(text: string) {
  clearTimeout(toastTimer)
  set({ toast: text })
  toastTimer = setTimeout(() => set({ toast: null }), 5000)
}

export async function refreshGit(cwd: string) {
  try {
    const status = await api.status(cwd)
    set(s => ({ git: { ...s.git, [cwd]: status } }))
  } catch {
    return
  }
}

const USAGE_TTL = 60_000

export async function loadUsage(agent: AgentId, force = false) {
  const old = state.usage[agent]
  if (old?.loading || (!force && old && !old.error && Date.now() - old.at < USAGE_TTL)) return
  const put = (entry: UsageEntry) => set(s => ({ usage: { ...s.usage, [agent]: entry } }))
  put({ at: old?.at ?? 0, data: old?.data, loading: true })
  try {
    put({ at: Date.now(), loading: false, data: readUsage(agent, await api.usage(agent)) })
  } catch (e) {
    put({ at: Date.now(), loading: false, data: old?.data, error: usageError(agent, String(e)) })
  }
}

export async function refreshProjects() {
  set({ projects: await api.projects() })
}

export async function load() {
  const [settings, projects, threads] = await Promise.all([api.settings(), api.projects(), api.threads()])
  const paper = !!settings.paper
  document.documentElement.toggleAttribute('data-paper', paper)
  const draft = { ...state.draft, ...settings.draft }
  if (!projects.some(p => p.path === draft.project)) draft.project = projects[0]?.path ?? null
  set({
    ready: true,
    projects,
    threads: Object.fromEntries(threads.map(t => [t.id, t])),
    draft,
    paper,
    sidebar: settings.sidebar ?? true,
    inspector: settings.inspector ?? null,
    catalog: settings.catalog ?? {},
    effects: { ...state.effects, ...settings.effects },
    voice: { ...state.voice, ...settings.voice },
    view: settings.view ?? 'ai',
    terminalPrefs: { ...TERMINAL_PREFS, ...settings.terminalPrefs },
    editorPrefs: { ...EDITOR_PREFS, ...settings.editorPrefs },
    extensions: settings.extensions ?? {},
    autoUpdate: settings.autoUpdate ?? true,
    presence: { ...state.presence, ...settings.presence },
    ide: { ...state.ide, ...settings.ide, tabs: (settings.ide?.tabs ?? []).map((t: FileTab) => ({ ...t, dirty: false })) },
  })
  const kept = threads.flatMap(t => t.items.flatMap(i => (i.kind === 'user' && i.files ? pathsOf(i.files) : [])))
  api.sweepAttachments(kept).catch(() => {})
  set({ agents: await api.agents() })
}
