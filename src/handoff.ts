import { agentMeta, type AgentId } from './agents/types.ts'
import { namesOf, pathsOf } from './files.ts'
import type { Item } from './model.ts'

const LIMIT = 9000

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text)
const oneLine = (text: string, max: number) => cut(text.replace(/\s+/g, ' ').trim(), max)

type User = Extract<Item, { kind: 'user' }>

const wanted = (i: User) => i.text || `Attached files: ${namesOf(i.files ?? [])}`

export function unseen(items: Item[], agent: AgentId, seen = 0): Item[] {
  return items.slice(seen).filter(i => 'agent' in i && i.agent !== agent)
}

export function handoffContext(items: Item[], agent: AgentId, seen = 0): string {
  const fresh = unseen(items, agent, seen)
  if (!fresh.some(i => i.kind === 'user' || i.kind === 'text' || i.kind === 'tool')) return ''
  const lines: string[] = []
  const edited = new Set<string>()
  for (const i of fresh) {
    if (i.kind === 'user') lines.push(`User: ${cut(wanted(i), 1500)}${i.files?.length ? ` [attached: ${pathsOf(i.files).join(', ')}]` : ''}`)
    if (i.kind === 'text') lines.push(`${agentMeta(i.agent).name}: ${cut(i.text, 1500)}`)
    if (i.kind === 'tool' && i.tool === 'edit' && i.status === 'done') edited.add(i.title)
    if (i.kind === 'tool' && i.tool === 'run') lines.push(`Command (${i.status === 'failed' ? 'failed' : 'ok'}): ${oneLine(i.title, 160)}`)
    if (i.kind === 'error') lines.push(`${agentMeta(i.agent).name} stopped: ${oneLine(i.text, 200)}`)
  }
  let size = 0
  const kept: string[] = []
  for (const line of lines.reverse()) {
    size += line.length
    if (size > LIMIT && kept.length) break
    kept.unshift(line)
  }
  const skipped = lines.length - kept.length
  const goal = items.find(i => i.kind === 'user')
  return [
    '<handoff>',
    'You are taking over this chat from another AI. Continue in the same folder where it left off, and reply in the language the user writes in.',
    'Uncommitted changes are the previous AI\'s work: keep them and build on them. If there is a revo667.md in the root, read its "Son durum" section.',
    ...(goal?.kind === 'user' && skipped > 0 ? [`Original request: ${cut(wanted(goal), 1000)}`] : []),
    ...(skipped > 0 ? [`(${skipped} older entries skipped)`] : []),
    ...kept,
    ...(edited.size ? [`Changed files: ${[...edited].slice(0, 40).join(', ')}`] : []),
    '</handoff>',
  ].join('\n')
}

export function handoffBody(items: Item[]): string {
  const users = items.filter(i => i.kind === 'user')
  const texts = items.filter(i => i.kind === 'text')
  const error = items.at(-1)?.kind === 'error' ? items.at(-1) : undefined
  const goal = users[0]
  const last = users.at(-1)
  const done = texts.at(-1)
  return [
    goal && `Hedef: ${oneLine(wanted(goal), 240)}`,
    done && `Yapıldı: ${oneLine(done.text, 420)}`,
    last && last !== goal && `Sıradaki: son istek "${oneLine(wanted(last), 240)}"`,
    error?.kind === 'error' && `Dikkat: ajan durdu, ${oneLine(error.text, 200)}`,
  ]
    .filter(Boolean)
    .join('\n')
}

export const HANDOFF_PROMPT = `Write the state of the current work to revo667.md. Run "~/.revo667/bin/revo devret {agent}" and pass at most 6 lines on stdin, in Turkish, with these labels: Hedef, Yapıldı, Sıradaki (with file and function names) and, if needed, Dikkat. Leave out what git already shows and don't commit. If you learned something lasting, add one line to the "Notlar" section. When done, say so in one line.`

export interface Handoff {
  branch: string
  when: string
  agent: string
  meta: string
  fields: { label: string; text: string }[]
}

export function parseHandoffs(text: string): Handoff[] {
  const section = text.split(/^## Son durum[ \t]*$/m)[1]?.split(/^## /m)[0] ?? ''
  return section
    .split(/^### /m)
    .slice(1)
    .map(block => {
      const [head, ...rest] = block.trim().split('\n')
      const parts = head.split(' · ')
      const meta = rest[0]?.startsWith('@') ? rest.shift()! : ''
      const fields: Handoff['fields'] = []
      for (const line of rest.filter(l => l.trim())) {
        const m = /^(Hedef|Yap[ıi]ld[ıi]|S[ıi]radaki|Dikkat)\s*:\s*(.*)$/i.exec(line)
        if (m) fields.push({ label: m[1], text: m[2] })
        else if (fields.length) fields[fields.length - 1].text += `\n${line}`
        else fields.push({ label: '', text: line })
      }
      return { branch: parts[0] ?? '', when: parts[1] ?? '', agent: parts[2] ?? '', meta, fields }
    })
}

export function slug(text: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }
  const words = text
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşü]/g, c => map[c])
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 4)
    .join('-')
  const suffix = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0')
  return `${(words || 'chat').slice(0, 40)}-${suffix}`
}

export const isAuthError = (text: string) =>
  /giriş yapılmamış|n.t logged in|sign-in|log ?in|sign.?in|unauthori[sz]ed|\b401\b|authenticat/i.test(text)

export const isLimitError = (text: string) =>
  /\blimit|s[ıi]n[ıi]r[ıi]na|quota|kota|\b429\b|credits?\b|exhausted|overloaded|capacity/i.test(text)
