import type { ToolKind } from './types.ts'
import type { Json } from './rpc.ts'

const KINDS: Record<string, ToolKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'think',
  Agent: 'think',
  TodoWrite: 'plan',
  TaskCreate: 'plan',
  TaskUpdate: 'plan',
  TaskList: 'plan',
  EnterPlanMode: 'plan',
  ExitPlanMode: 'plan',
}

export const claudeKind = (name: string): ToolKind => KINDS[name] ?? 'other'

export const acpKind = (kind?: string): ToolKind => {
  switch (kind) {
    case 'read':
      return 'read'
    case 'edit':
    case 'delete':
    case 'move':
      return 'edit'
    case 'execute':
      return 'run'
    case 'search':
      return 'search'
    case 'fetch':
      return 'web'
    case 'think':
      return 'think'
    default:
      return 'other'
  }
}

export function claudeTitle(name: string, input: Json, cwd: string): string {
  const path = input.file_path ?? input.notebook_path ?? input.path
  if (typeof path === 'string') return relative(path, cwd)
  if (Array.isArray(input.todos)) {
    const now = input.todos.find((t: Json) => t.status === 'in_progress') ?? input.todos[0]
    return String(now?.activeForm ?? now?.content ?? name)
  }
  if (typeof input.subject === 'string') return input.subject
  if (typeof input.description === 'string' && name !== 'Agent') return input.description
  const text = input.command ?? input.pattern ?? input.query ?? input.url ?? input.description ?? input.skill
  if (typeof text === 'string') return text.split('\n')[0]
  return name.startsWith('mcp__') ? name.split('__').slice(1).join(' ') : name
}

export function claudeInput(name: string, input: Json): string {
  if (name === 'Bash') return String(input.command ?? '')
  if (name === 'Edit') return patch(input.old_string, input.new_string)
  if (name === 'Write') return patch('', input.content)
  if (name === 'MultiEdit' && Array.isArray(input.edits))
    return input.edits.map((e: Json) => patch(e.old_string, e.new_string)).join('\n')
  return Object.keys(input).length ? JSON.stringify(input, null, 2) : ''
}

export function patch(before: unknown, after: unknown): string {
  const lines = (v: unknown, sign: string) =>
    typeof v === 'string' && v ? v.replace(/\n$/, '').split('\n').map(l => sign + l) : []
  return [...lines(before, '-'), ...lines(after, '+')].join('\n')
}

export const relative = (path: string, cwd: string): string =>
  path.startsWith(cwd + '/') ? path.slice(cwd.length + 1) : path

export function blockText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b: Json) => (typeof b?.text === 'string' ? b.text : b?.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n')
}

export const clip = (text: string, max = 24000): string =>
  text.length > max ? `${text.slice(0, max)}\n… ${text.length - max} more characters` : text
