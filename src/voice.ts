import { agentMeta } from './agents/types.ts'
import { openVoice, type VoiceLink } from './bridge.ts'
import { answer, configure, send, stop } from './engine.ts'
import type { Item, Thread } from './model.ts'
import { command, cut, isEcho, sentences, verdict } from './speech.ts'
import { get, onChange, runtimeOf, set, toast, type VoiceState } from './store.ts'

const HINTS = [
  'Claude', 'Codex', 'Antigravity', 'Copilot', 'rcode', 'commit', 'push', 'worktree', 'branch', 'merge', 'diff', 'fail', 'freeze', 'spec',
  'HUD', 'bug', 'test', 'build', 'release', 'server', 'client', 'API', 'log', 'TypeScript', 'Rust',
]

const PROBLEMS: Record<string, string> = {
  microphone: "No microphone access. Allow rcode in System Settings > Privacy & Security > Microphone.",
  language: 'Turkish speech recognition is not available on this Mac.',
  audio: "Couldn't open the audio device.",
  listen: "Couldn't start listening.",
  recognition: 'Speech recognition stopped.',
}

const RELEASE = 8000
const TAIL = 2500

export const levels = { in: 0, out: 0, inAt: 0, outAt: 0 }

let link: VoiceLink | null = null
let opening: Promise<VoiceLink> | null = null
let closing: ReturnType<typeof setTimeout> | undefined
let lines: { id: string; text: string }[] = []
let recent: string[] = []
let count = 0
let quietAt = 0

let following: string | null = null
let lastUser: string | undefined
let skipped = false
const read = new Map<string, number>()

const patch = (p: Partial<VoiceState>) => set(s => ({ voice: { ...s.voice, ...p } }))

function settings() {
  const { id, rate, microphone } = get().voice
  return { cmd: 'configure', language: 'tr-TR', voice: id ?? undefined, rate, microphone: microphone ?? undefined }
}

function connect(): Promise<VoiceLink> {
  clearTimeout(closing)
  if (opening) return opening
  const mine = (opening = openVoice(e => opening === mine && receive(e), () => {
    if (opening !== mine) return
    const failed = link !== null
    link = opening = null
    lines = []
    if (get().voice.on || get().voice.reading) {
      patch({ on: false, reading: null, saying: null, partial: '', listening: false })
      if (failed) toast('The voice engine closed.')
    }
  }).then(l => {
    if (opening !== mine) {
      l.close()
      throw new Error('closed')
    }
    link = l
    l.send(settings())
    return l
  }))
  mine.catch(e => {
    if (opening !== mine) return
    opening = null
    patch({ on: false, reading: null })
    toast(String((e as Error)?.message ?? e))
  })
  return mine
}

function release() {
  clearTimeout(closing)
  if (get().voice.on) return
  closing = setTimeout(() => {
    if (get().voice.on || lines.length) return
    const l = link
    link = opening = null
    l?.close()
  }, RELEASE)
}

function receive(e: any) {
  if (e.type === 'level') {
    const side = e.side === 'in' ? 'in' : 'out'
    levels[side] = e.value
    levels[`${side}At`] = performance.now()
  } else if (e.type === 'listening') patch({ listening: true })
  else if (e.type === 'downloading') toast('Downloading Turkish speech recognition.')
  else if (e.type === 'partial') partial(e.text)
  else if (e.type === 'heard') heard(e.text)
  else if (e.type === 'spoken') {
    lines = lines.filter(l => l.id !== e.id)
    patch({ saying: lines[0]?.text ?? null, ...(lines.length ? {} : { reading: null }) })
    quietAt = performance.now()
    if (!lines.length) release()
  } else if (e.type === 'voices') patch({ voices: e.voices })
  else if (e.type === 'microphones') patch({ microphones: e.microphones, system: e.system })
  else if (e.type === 'silent') patch({ silent: e.microphone || 'the microphone' })
  else if (e.type === 'sound') patch({ silent: null })
  else if (e.type === 'cut') {
    lines = []
    patch({ saying: null, reading: null })
    release()
  }
  else if (e.type === 'error') {
    const known = PROBLEMS[e.code] ?? 'The voice engine hit an error.'
    toast(e.detail && (e.code === 'audio' || e.code === 'listen') ? `${known} ${e.detail}` : known)
    if (e.code !== 'command') endVoice()
  }
}

function say(text: string) {
  const id = `s${++count}`
  lines.push({ id, text })
  recent = [...recent, text].slice(-6)
  link?.send({ cmd: 'say', id, text })
  if (lines.length === 1) patch({ saying: text })
}

export function hush() {
  if (!lines.length) return
  lines = []
  skipped = true
  link?.send({ cmd: 'hush' })
  patch({ saying: null, reading: null })
  release()
}

const echoed = (text: string) => (lines.length > 0 || performance.now() - quietAt < TAIL) && isEcho(text, recent.join(' '))

function partial(text: string) {
  if (!get().voice.on || (!command(text) && echoed(text))) return
  if (lines.length) {
    if (text.trim().split(/\s+/).length < 2 && !command(text)) return
    hush()
  }
  patch({ partial: text })
}

function heard(text: string) {
  patch({ partial: '' })
  const { voice, active, threads } = get()
  if (!voice.on) return
  const order = command(text)
  if (!order && echoed(text)) return
  if (order?.kind === 'hush') return hush()
  if (order?.kind === 'stop') {
    hush()
    if (active && runtimeOf(get(), active).running) stop(active)
    return
  }
  if (order?.kind === 'agent') {
    if (!get().agents.find(a => a.id === order.agent)?.path) return say(`${agentMeta(order.agent).name} bu bilgisayarda kurulu değil.`)
    configure({ agent: order.agent })
    return say(`${agentMeta(order.agent).name} dinliyor.`)
  }
  const thread = active ? threads[active] : null
  const ask = thread?.items.findLast(i => i.kind === 'ask' && !i.resolved)
  if (thread && ask?.kind === 'ask') {
    const choice = verdict(text, ask.ask.choices)
    if (choice && !ask.ask.questions) return answer(thread.id, ask.id, ask.ask.id, { choice: choice.id }, choice.label)
    return say(ask.ask.questions ? 'Önce ekrandaki soruyu yanıtlaman gerekiyor.' : 'Onaylamak için izin ver, reddetmek için hayır de.')
  }
  send(text).catch(() => {})
}

const lengthOf = (i: Item) => (i.kind === 'text' ? i.text.length : 1)

function settle(thread: Thread | null) {
  read.clear()
  for (const i of thread?.items ?? []) read.set(i.id, lengthOf(i))
  following = thread?.id ?? null
  lastUser = thread?.items.findLast(i => i.kind === 'user')?.id
  skipped = false
}

let busy = false

function follow() {
  if (busy || !get().voice.on) return
  busy = true
  try {
    speakNew()
  } finally {
    busy = false
  }
}

function speakNew() {
  const { active, threads } = get()
  const thread = active ? threads[active] : null
  if ((thread?.id ?? null) !== following) {
    const fresh = thread && thread.items.filter(i => i.kind === 'user').length <= 1 && runtimeOf(get(), thread.id).running
    if (following !== null || !fresh) return settle(thread)
    following = thread.id
  }
  if (!thread) return
  const { items } = thread
  const start = items.findLastIndex(i => i.kind === 'user')
  if (items[start]?.id !== lastUser) {
    lastUser = items[start]?.id
    skipped = false
  }
  const running = runtimeOf(get(), thread.id).running
  for (let i = start + 1; i < items.length; i++) {
    const item = items[i]
    const from = read.get(item.id) ?? 0
    if (item.kind === 'text') {
      if (from >= item.text.length) continue
      const { raw, end } = cut(item.text, from, i < items.length - 1 || !running)
      read.set(item.id, end)
      if (!skipped) sentences(raw).forEach(say)
    } else if (!from && (item.kind === 'ask' || item.kind === 'error')) {
      read.set(item.id, 1)
      if (item.kind === 'ask' && !item.resolved) {
        const first = item.ask.questions?.[0]
        say(first ? `Bir soru var. ${first.question}` : `${agentMeta(item.agent).name} senden onay bekliyor. ${sentences(item.ask.title).join(' ')}`)
      } else if (item.kind === 'error') say(`${agentMeta(item.agent).name} durdu. Ayrıntı ekranda.`)
    }
  }
}

onChange(follow)

export async function startVoice() {
  if (get().voice.on) return
  hush()
  settle(get().active ? get().threads[get().active!] : null)
  patch({ on: true, partial: '', listening: false, muted: false, silent: null })
  try {
    const l = await connect()
    if (!get().voice.on) return release()
    const names = get().projects.map(p => p.name)
    l.send({ cmd: 'listen', language: 'tr-TR', pause: get().voice.pause, hints: [...HINTS, ...names] })
  } catch {
    return
  }
}

export function endVoice() {
  lines = []
  const l = link
  link = opening = null
  patch({ on: false, listening: false, partial: '', saying: null, reading: null, muted: false })
  l?.close()
}

export const toggleVoice = () => (get().voice.on ? endVoice() : void startVoice())

export function mute(on: boolean) {
  link?.send({ cmd: 'mute', on })
  patch({ muted: on, partial: '' })
}

export async function readAloud(key: string, text: string) {
  if (get().voice.reading === key) return hush()
  hush()
  try {
    await connect()
  } catch {
    return
  }
  const all = sentences(text)
  if (!all.length) return release()
  patch({ reading: key })
  all.forEach(say)
}

export async function loadVoices() {
  try {
    const l = await connect()
    l.send({ cmd: 'voices', language: 'tr-TR' })
    l.send({ cmd: 'microphones' })
    release()
  } catch {
    return
  }
}

export function tuneVoice(p: Partial<Pick<VoiceState, 'id' | 'rate' | 'pause' | 'microphone'>>) {
  patch(p)
  if ('microphone' in p) patch({ silent: null })
  link?.send(settings())
}

export const tryVoice = () => readAloud('deneme', 'Merhaba, ben rcode. Yanıtları bu sesle okuyacağım.')
