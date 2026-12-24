import type { AgentId, Choice } from './agents/types.ts'

const BOUNDARY = /(?<!\d)[.!?…]+["'”’)*_`]*(?=\s)|\n/g

export function cut(text: string, from: number, done: boolean) {
  let end = text.length
  if (!done) {
    end = from
    for (const m of text.slice(from).matchAll(BOUNDARY)) end = from + m.index + m[0].length
    const fences = [...text.slice(0, end).matchAll(/```/g)]
    if (fences.length % 2) end = Math.max(from, fences.at(-1)!.index)
  }
  return { raw: text.slice(from, end), end }
}

export function speakable(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, '\nKodu ekrana yazdım.\n')
    .replace(/(^\s*\|.*\|\s*$\n?)+/gm, '\nTablo ekranda.\n')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'bağlantı')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(?:[\w.~-]*\/)+([\w-]+\.\w+)(:\d+)?/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*[#>]+\s*/gm, '')
    .replace(/\*\*|__|~~|\*/g, '')
    .replace(/(\w)_(?=\w)/g, '$1 ')
    .replace(/[→⇒]|->|=>/g, ',')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, '')
    .replace(/^\s*[-=]{3,}\s*$/gm, '')
}

export function sentences(markdown: string) {
  const out: string[] = []
  for (const line of speakable(markdown).split('\n'))
    for (const part of line.split(/(?<=(?<!\d)[.!?…])\s+/)) {
      const clean = part.replace(/\s+/g, ' ').trim()
      if (/[\p{L}\d]/u.test(clean)) out.push(clean)
    }
  return out
}

export const plain = (text: string) =>
  text
    .toLocaleLowerCase('tr')
    .replace(/['’](\p{L}+)/gu, '')
    .replace(/[^\p{L}\d\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export function isEcho(heard: string, spoken: string) {
  const words = plain(heard).split(' ').filter(Boolean)
  if (!words.length) return true
  const said = new Set(plain(spoken).split(' '))
  return words.filter(w => said.has(w)).length / words.length >= 0.6
}

export type Command = { kind: 'hush' } | { kind: 'stop' } | { kind: 'agent'; agent: AgentId }

const NAMES: [RegExp, AgentId][] = [
  [/^(claude|clode|klod|cloud|klot)( code| kod)?/, 'claude'],
  [/^(codex|kodeks|kodex|codeks)/, 'codex'],
  [/^(antigravity|anti gravity|antigraviti|anti graviti)/, 'antigravity'],
  [/^(copilot|kopilot|co pilot|github copilot)/, 'copilot'],
]

export function command(heard: string): Command | null {
  const text = plain(heard)
  if (/^(tamam )?(sus|yeter|kes|sessiz ol)$/.test(text)) return { kind: 'hush' }
  if (/^(dur|durdur|iptal|iptal et)$/.test(text)) return { kind: 'stop' }
  if (/ (geç|geçelim)$/.test(text) && text.split(' ').length <= 5)
    for (const [name, agent] of NAMES) if (name.test(text)) return { kind: 'agent', agent }
  return null
}

export function verdict(heard: string, choices: Choice[]) {
  const text = plain(heard)
  const wanted = /^(izin ver|izin veriyorum|onaylıyorum|onayla)$/.test(text) ? 'allow' : /^(hayır|reddet|izin verme|vazgeç)$/.test(text) ? 'deny' : null
  return choices.find(c => c.kind === wanted) ?? null
}

export const VOICE_HINT =
  '<sesli>Kullanıcı bu mesajı konuşarak yazdı ve yanıtın sesli okunacak. Kısa ve konuşma diliyle yanıtla: sonucu birkaç cümlede söyle, listeleri ve kodu ancak gerekiyorsa yaz. Mesajda konuşma tanımadan gelen yazım hataları olabilir.</sesli>'
