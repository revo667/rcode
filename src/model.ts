import type { Attachment } from './files.ts'
import type { AgentId, Ask, Command, Mode, Model, ToolKind, ToolStatus } from './agents/types.ts'
import type { Phase } from './steps.ts'

export type Item =
  | { id: string; kind: 'user'; text: string; agent: AgentId; files?: Attachment[] }
  | { id: string; kind: 'text'; text: string; agent: AgentId }
  | { id: string; kind: 'thought'; text: string; agent: AgentId }
  | {
      id: string
      kind: 'tool'
      agent: AgentId
      title: string
      tool: ToolKind
      status: ToolStatus
      input?: string
      output?: string
    }
  | { id: string; kind: 'ask'; agent: AgentId; ask: Ask; resolved?: string }
  | { id: string; kind: 'notice'; text: string }
  | { id: string; kind: 'switch'; from: AgentId; to: AgentId }
  | { id: string; kind: 'error'; text: string; agent: AgentId }

export interface Usage {
  used?: number
  size?: number
  cost?: number
}

export interface Thread {
  id: string
  title: string
  project: string
  cwd: string
  worktree?: string
  agent: AgentId
  mode: Mode
  models: Partial<Record<AgentId, string>>
  efforts: Partial<Record<AgentId, string>>
  sessions: Partial<Record<AgentId, string>>
  seen: Partial<Record<AgentId, number>>
  items: Item[]
  usage: Usage
  created: number
  updated: number
}

export interface Message {
  text: string
  files: Attachment[]
}

export interface Runtime {
  running: boolean
  queue: Message[]
  startedAt: number
  unread: boolean
  phase: Phase
}

export type View = 'ai' | 'terminal' | 'ide'

export interface TerminalTab {
  id: string
  cwd: string
  name: string
  busy: boolean
  flowing: boolean
}

export interface Entry {
  name: string
  path: string
  folder: boolean
}

export interface FileTab {
  path: string
  root: string
  dirty: boolean
  stale?: 'changed' | 'gone'
}

export interface Hit {
  path: string
  line: number
  text: string
}

export interface Blame {
  author: string
  time: number
  summary: string
}

export interface Found {
  path: string
  ours: boolean
}

export interface Unsaved {
  root: string
  text: string
  stamp: string
}

export interface AgentInfo {
  id: AgentId
  path: string | null
  version: string | null
}

export interface Project {
  name: string
  path: string
  marked: boolean
  git: boolean
}

export interface GitFile {
  path: string
  status: string
  added: number
  removed: number
}

export interface GitStatus {
  repo: boolean
  branch: string
  files: GitFile[]
}

export interface Notes {
  path: string | null
  text: string
}

export interface Catalog {
  models: Model[]
  current?: string
  effort?: string
  commands: Command[]
  at: number
  version?: string | null
}

export const findModel = (models: Model[], id?: string) =>
  id ? (models.find(m => m.id === id) ?? models.find(m => m.resolved === id)) : undefined

export const MODES: { id: Mode; name: string; hint: string }[] = [
  { id: 'ask', name: 'Ask', hint: 'Asks before edits and commands' },
  { id: 'edits', name: 'Edit', hint: 'Edits files freely, asks before commands' },
  { id: 'auto', name: 'Auto', hint: 'Does what looks safe, asks when risky' },
  { id: 'plan', name: 'Plan', hint: 'Leaves files alone and plans first' },
]

export const uid = () => crypto.randomUUID()
