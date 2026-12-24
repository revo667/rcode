import type { Phase } from '../steps.ts'

export type AgentId = 'claude' | 'codex' | 'antigravity' | 'copilot'
export type Mode = 'ask' | 'edits' | 'auto' | 'plan'

export interface Model {
  id: string
  name: string
  description?: string
  efforts: string[]
  more?: boolean
  resolved?: string
}

export interface Command {
  name: string
  description: string
}

export interface Choice {
  id: string
  label: string
  kind: 'allow' | 'always' | 'deny'
}

export interface Question {
  question: string
  header?: string
  multi: boolean
  options: { label: string; description?: string }[]
}

export interface Ask {
  id: string
  title: string
  detail?: string
  choices: Choice[]
  questions?: Question[]
}

export type ToolStatus = 'running' | 'done' | 'failed'
export type ToolKind = 'read' | 'edit' | 'run' | 'search' | 'web' | 'plan' | 'think' | 'other'

export interface ToolPatch {
  id: string
  title?: string
  kind?: ToolKind
  status?: ToolStatus
  input?: string
  output?: string
  append?: string
}

export type AgentEvent =
  | { type: 'phase'; phase: Phase }
  | { type: 'session'; id: string }
  | { type: 'models'; models: Model[]; current?: string; effort?: string }
  | { type: 'commands'; commands: Command[] }
  | { type: 'text'; key: string; delta: string }
  | { type: 'thought'; key: string; delta: string }
  | { type: 'tool'; tool: ToolPatch }
  | { type: 'ask'; ask: Ask }
  | { type: 'askGone'; id: string }
  | { type: 'usage'; used?: number; size?: number; cost?: number }
  | { type: 'notice'; text: string }
  | { type: 'end'; ok: boolean; stopped?: boolean; error?: string }
  | { type: 'closed'; error?: string }

export interface Options {
  cwd: string
  model?: string
  effort?: string
  mode: Mode
  resume?: string
}

export interface Transport {
  send(line: string): void
  close(): void
  onLine(fn: (line: string) => void): void
  onStderr(fn: (line: string) => void): void
  onExit(fn: (code: number | null) => void): void
}

export interface Answer {
  choice?: string
  answers?: Record<string, string>
}

export interface Sent {
  paths: string[]
  pictures: { path: string; mime: string; data: string }[]
}

export interface Driver {
  start(): Promise<void>
  prompt(text: string, sent?: Sent): Promise<void>
  cancel(): void
  configure(next: Pick<Options, 'model' | 'effort' | 'mode'>): Promise<boolean>
  answer(id: string, answer: Answer): void
  close(): void
}

export type Emit = (event: AgentEvent) => void

export interface AgentMeta {
  id: AgentId
  name: string
  company: string
  login: string
  install: string
}

export const AGENTS: AgentMeta[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    company: 'Anthropic',
    login: 'claude auth login',
    install: 'npm install -g @anthropic-ai/claude-code',
  },
  {
    id: 'codex',
    name: 'Codex',
    company: 'OpenAI',
    login: 'codex login',
    install: 'npm install -g @openai/codex',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    company: 'Google',
    login: 'agy login',
    install: 'brew install --cask antigravity-cli',
  },
  {
    id: 'copilot',
    name: 'Copilot',
    company: 'GitHub',
    login: 'copilot login',
    install: 'npm install -g @github/copilot',
  },
]

export const agentMeta = (id: AgentId): AgentMeta => AGENTS.find(a => a.id === id)!
