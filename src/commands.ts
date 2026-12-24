import type { AgentId, Command } from './agents/types.ts'

const OWN: Partial<Record<AgentId, Record<string, string[]>>> = {
  claude: { plugin: ['list'], plugins: ['list'], mcp: ['list'] },
}
export const OWN_COMMANDS: Partial<Record<AgentId, Command[]>> = {
  claude: [
    { name: 'plugin', description: 'Install, list or remove Claude Code plugins' },
    { name: 'mcp', description: 'List or change MCP servers' },
  ],
}
const LONG = new Set(['eval', 'init', 'new', 'serve'])

const words = (text: string) =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3])

export function ownCommand(agent: AgentId, text: string): string[] | null {
  if (!text.startsWith('/') || text.includes('\n')) return null
  const [name, ...rest] = words(text.slice(1))
  const fallback = Object.hasOwn(OWN[agent] ?? {}, name ?? '') ? OWN[agent]![name] : null
  if (!fallback || LONG.has(rest[0])) return null
  const args = rest.length ? rest : fallback
  return [name === 'plugins' ? 'plugin' : name, ...args]
}

export function shownOutput(stdout: string, stderr: string) {
  const text = [stdout, stderr].map(t => t.trim()).filter(Boolean).join('\n') || 'Done.'
  return text.includes('\n') ? `\`\`\`\n${text}\n\`\`\`` : text
}
