import { CLAUDE_MODES } from './agents/claude.ts'
import { createDriver } from './agents/index.ts'
import { agentMeta, type AgentEvent, type AgentId, type Answer, type Driver, type Mode, type Options } from './agents/types.ts'
import { api, openTransport } from './bridge.ts'
import { handoffBody, handoffContext, slug } from './handoff.ts'
import { VOICE_HINT } from './speech.ts'
import { ownCommand, shownOutput } from './commands.ts'
import { filesReady, takeFiles } from './attach.ts'
import { namesOf, sentFiles, withFiles } from './files.ts'
import type { Phase } from './steps.ts'
import { findModel, uid, type Catalog, type Item, type Message, type Thread } from './model.ts'
import { get, persist, refreshGit, runtimeOf, set, setDraft, setRuntime, setThread, toast, type State } from './store.ts'
import { checkUpdate, runDueUpdates, updateDone } from './updates.ts'

const IDLE_CLOSE = 5 * 60 * 1000
const FLUSH = 33
const OWN_LIMIT = 180
const CATALOG_TTL = 12 * 60 * 60 * 1000

interface Live {
  agent: AgentId
  driver: Driver
  dead: boolean
  idle?: ReturnType<typeof setTimeout>
}

const live = new Map<string, Live>()
const pending = new Map<string, AgentEvent[]>()

const versionOf = (s: State, agent: AgentId) => s.agents.find(a => a.id === agent)?.version

function learn(agent: AgentId, event: AgentEvent) {
  if (event.type !== 'models' && event.type !== 'commands') return
  set(s => {
    const old: Catalog = s.catalog[agent] ?? { models: [], commands: [], at: 0 }
    const next =
      event.type === 'models'
        ? { ...old, models: event.models, current: old.current ?? event.current, effort: old.effort ?? event.effort, at: Date.now(), version: versionOf(s, agent) }
        : { ...old, commands: event.commands }
    return { catalog: { ...s.catalog, [agent]: next } }
  })
  persist()
}

async function open(agent: AgentId, options: Options, emit: (e: AgentEvent) => void): Promise<Driver> {
  await updateDone(agent)
  const transport = await openTransport(agent, options, CLAUDE_MODES[options.mode])
  const driver = createDriver(agent, transport, options, emit)
  await driver.start()
  return driver
}

export async function probe(agent: AgentId, force = false) {
  const s = get()
  const info = s.agents.find(a => a.id === agent)
  const cwd = s.draft.project
  if (!info?.path || !cwd || s.probing[agent]) return
  const cached = s.catalog[agent]
  if (!force && cached?.models.length && cached.version === info.version && Date.now() - cached.at < CATALOG_TTL) return
  const flag = (on: boolean, error?: string) =>
    set(x => ({
      probing: { ...x.probing, [agent]: on },
      probeErrors: { ...x.probeErrors, [agent]: error },
    }))
  flag(true)
  let listed = false
  try {
    const driver = await open(agent, { cwd, mode: 'ask' }, e => {
      if (e.type === 'models') listed = true
      learn(agent, e)
    })
    setTimeout(() => driver.close(), 400)
    if (!listed && agent === 'copilot') {
      const extra = await api.copilotModels().catch(() => [])
      learn(agent, {
        type: 'models',
        current: 'auto',
        models: [
          { id: 'auto', name: 'Auto', description: 'Copilot picks the model', efforts: [] },
          ...extra
            .filter(id => id !== 'auto')
            .map(id => ({ id, name: id, description: 'Fails if your Copilot plan lacks it', efforts: [], more: true })),
        ],
      })
    }
    flag(false)
  } catch (e) {
    flag(false, String((e as Error)?.message ?? e))
  }
}

function settingsFor(thread: Thread, agent: AgentId) {
  const catalog = get().catalog[agent]
  const model = thread.models[agent]
  const known = catalog && findModel(catalog.models, model ?? catalog.current)
  const effort = thread.efforts[agent]
  return { model, effort: effort && known?.efforts.includes(effort) ? effort : undefined, mode: thread.mode }
}

function patchItems(items: Item[], events: AgentEvent[], agent: AgentId): Item[] {
  let next = items
  const own = () => (next === items ? (next = [...items]) : next)
  for (const e of events) {
    if (e.type === 'text' || e.type === 'thought') {
      const i = next.findLastIndex(x => x.id === e.key)
      const old = next[i]
      if (old && (old.kind === 'text' || old.kind === 'thought')) own()[i] = { ...old, text: old.text + e.delta }
      else if (e.delta.trim()) own().push({ id: e.key, kind: e.type, text: e.delta.trimStart(), agent })
    } else if (e.type === 'tool') {
      const t = e.tool
      const i = next.findLastIndex(x => x.id === t.id)
      const old = next[i]
      if (old?.kind === 'tool')
        own()[i] = {
          ...old,
          title: t.title ?? old.title,
          tool: t.kind ?? old.tool,
          status: t.status ?? old.status,
          input: t.input ?? old.input,
          output: t.output ?? (t.append ? ((old.output ?? '') + t.append).slice(-24000) : old.output),
        }
      else if (t.title || t.kind)
        own().push({
          id: t.id,
          kind: 'tool',
          agent,
          title: t.title ?? 'Task',
          tool: t.kind ?? 'other',
          status: t.status ?? 'running',
          input: t.input,
          output: t.output ?? t.append,
        })
    } else if (e.type === 'ask') own().push({ id: `ask-${uid()}`, kind: 'ask', agent, ask: e.ask })
    else if (e.type === 'askGone') {
      const i = next.findLastIndex(x => x.kind === 'ask' && x.ask.id === e.id && !x.resolved)
      const old = next[i]
      if (old?.kind === 'ask') own()[i] = { ...old, resolved: 'Expired' }
    } else if (e.type === 'notice') {
      const last = next.at(-1)
      if (last?.kind === 'notice') own()[next.length - 1] = { ...last, text: e.text }
      else own().push({ id: uid(), kind: 'notice', text: e.text })
    }
  }
  return next
}

function phaseAfter(events: AgentEvent[], phase: Phase): Phase {
  for (const e of events) {
    if (e.type === 'phase') phase = e.phase
    else if (e.type === 'text') phase = 'write'
    else if (e.type === 'thought') phase = 'think'
    else if (e.type === 'tool' && e.tool.status && e.tool.status !== 'running') phase = 'think'
  }
  return phase
}

function flush(id: string) {
  const events = pending.get(id)
  pending.delete(id)
  const thread = get().threads[id]
  const agent = live.get(id)?.agent ?? thread?.agent
  if (!events?.length || !thread) return
  const { phase } = runtimeOf(get(), id)
  const next = phaseAfter(events, phase)
  if (next !== phase) setRuntime(id, { phase: next })
  let { usage, sessions } = thread
  for (const e of events) {
    if (e.type === 'usage')
      usage = { used: e.used ?? usage.used, size: e.size ?? usage.size, cost: e.cost ?? usage.cost }
    if (e.type === 'session') sessions = { ...sessions, [agent]: e.id }
  }
  setThread(id, { items: patchItems(thread.items, events, agent), usage, sessions })
}

function receive(id: string, entry: () => Live | undefined, event: AgentEvent) {
  const agent = entry()?.agent
  if (agent) learn(agent, event)
  if (event.type === 'closed') {
    const current = entry()
    if (current) current.dead = true
    if (current && live.get(id) === current) {
      live.delete(id)
      if (runtimeOf(get(), id).running) ended(id, current.agent, { ok: false, error: event.error ?? 'The agent closed unexpectedly.' })
    }
    return
  }
  if (event.type === 'end') {
    flush(id)
    if (agent) ended(id, agent, event)
    return
  }
  const list = pending.get(id)
  if (list) list.push(event)
  else {
    pending.set(id, [event])
    setTimeout(() => flush(id), FLUSH)
  }
}

function ended(id: string, agent: AgentId, end: { ok: boolean; stopped?: boolean; error?: string }) {
  if (!runtimeOf(get(), id).running) return
  setThread(id, t => {
    const items = t.items.map(i => {
      if (i.kind === 'tool' && i.status === 'running') return { ...i, status: end.ok ? 'done' : 'failed' } as Item
      if (i.kind === 'ask' && !i.resolved) return { ...i, resolved: 'Expired' }
      return i
    })
    if (end.stopped) items.push({ id: uid(), kind: 'notice', text: 'Stopped.' })
    else if (end.error) items.push({ id: uid(), kind: 'error', text: end.error, agent })
    return { items, seen: end.ok || end.stopped ? { ...t.seen, [agent]: items.length } : t.seen, updated: Date.now() }
  })
  const { queue } = runtimeOf(get(), id)
  const visible = get().active === id && document.hasFocus()
  setRuntime(id, { running: false, unread: !visible })
  api.attention().catch(() => {})
  const thread = get().threads[id]
  if (thread) refreshGit(thread.cwd)
  const entry = live.get(id)
  if (entry) {
    clearTimeout(entry.idle)
    entry.idle = setTimeout(() => release(id), IDLE_CLOSE)
  }
  if (queue.length && end.ok) {
    setRuntime(id, { queue: queue.slice(1) })
    void run(id, queue[0])
  } else runDueUpdates()
}

export function release(id: string) {
  const entry = live.get(id)
  if (!entry) return
  live.delete(id)
  clearTimeout(entry.idle)
  entry.driver.close()
}

export const agentBusy = (agent: AgentId) =>
  !!get().probing[agent] ||
  [...live].some(([id, l]) => l.agent === agent && runtimeOf(get(), id).running) ||
  Object.values(get().threads).some(t => t.agent === agent && runtimeOf(get(), t.id).running)

export function releaseIdle(agent: AgentId) {
  for (const [id, entry] of [...live]) if (entry.agent === agent && !runtimeOf(get(), id).running) release(id)
}

async function driverFor(thread: Thread): Promise<Driver> {
  const agent = thread.agent
  const wanted = settingsFor(thread, agent)
  const current = live.get(thread.id)
  if (current && !current.dead && current.agent === agent) {
    clearTimeout(current.idle)
    if (await current.driver.configure(wanted)) return current.driver
  }
  release(thread.id)
  let entry: Live | undefined
  const early: AgentEvent[] = []
  const driver = await open(
    agent,
    { cwd: thread.cwd, resume: thread.sessions[agent], ...wanted },
    e => (entry ? receive(thread.id, () => entry, e) : void early.push(e)),
  )
  entry = { agent, driver, dead: false }
  live.set(thread.id, entry)
  for (const e of early) receive(thread.id, () => entry, e)
  return driver
}

async function runOwn(id: string, agent: AgentId, args: string[]) {
  await updateDone(agent)
  const path = get().agents.find(a => a.id === agent)?.path
  const thread = get().threads[id]
  if (!path || !thread) throw new Error(`${agentMeta(agent).name} isn't installed.`)
  const step = uid()
  const title = [agent, ...args].join(' ')
  setThread(id, t => ({ items: [...t.items, { id: step, kind: 'tool', agent, title, tool: 'run', status: 'running', input: title }] }))
  const out = await api.tool(path, args, thread.cwd, '', OWN_LIMIT).catch(e => ({ code: null, stdout: '', stderr: String(e) }))
  const ok = out.code === 0
  setThread(id, t => ({
    items: [
      ...t.items.map(i => (i.id === step && i.kind === 'tool' ? { ...i, status: ok ? ('done' as const) : ('failed' as const) } : i)),
      { id: uid(), kind: 'text' as const, text: shownOutput(out.stdout, out.stderr), agent },
    ],
  }))
  release(id)
  ended(id, agent, { ok: true })
  if (ok) releaseIdle(agent)
}

async function run(id: string, { text, files }: Message) {
  const before = get().threads[id]
  if (!before) return
  const agent = before.agent
  const context = handoffContext(before.items, agent, before.seen[agent])
  const previous = before.items.findLast(i => i.kind === 'user')
  const switched = previous?.kind === 'user' && previous.agent !== agent
  setThread(id, t => ({
    items: [
      ...t.items,
      ...(switched ? [{ id: uid(), kind: 'switch' as const, from: previous.agent, to: agent }] : []),
      { id: uid(), kind: 'user' as const, text, agent, ...(files.length ? { files } : {}) },
    ],
    updated: Date.now(),
  }))
  setRuntime(id, { running: true, startedAt: Date.now(), unread: false, phase: 'think' })
  try {
    const own = ownCommand(agent, text)
    if (own) return await runOwn(id, agent, own)
    const sent = await sentFiles(files, api.fileRead)
    const driver = await driverFor(get().threads[id])
    if (!runtimeOf(get(), id).running) return
    const spoken = get().voice.on && get().active === id ? VOICE_HINT : null
    await driver.prompt([context, spoken, withFiles(text, files)].filter(Boolean).join('\n\n'), sent)
  } catch (e) {
    release(id)
    ended(id, agent, { ok: false, error: String((e as Error)?.message ?? e) })
  }
}

export async function send(text: string) {
  const key = get().active ?? 'new'
  await filesReady(key)
  const s = get()
  const clean = text.trim()
  if (!clean && !s.attachments[key]?.length) return
  if (s.active) {
    const rt = runtimeOf(s, s.active)
    const message = { text: clean, files: takeFiles(key) }
    if (rt.running) setRuntime(s.active, { queue: [...rt.queue, message] })
    else await run(s.active, message)
    return
  }
  const { draft } = s
  if (!draft.project) return
  let cwd = draft.project
  let worktree: string | undefined
  if (draft.worktree) {
    try {
      worktree = slug(clean || 'files')
      cwd = await api.worktree(draft.project, worktree)
    } catch (e) {
      toast(`Couldn't open the worktree: ${e}`)
      throw e
    }
  }
  const files = takeFiles(key)
  const now = Date.now()
  const thread: Thread = {
    id: uid(),
    title: (clean.split('\n')[0] || namesOf(files)).slice(0, 80),
    project: draft.project,
    cwd,
    worktree,
    agent: draft.agent,
    mode: draft.mode,
    models: draft.models,
    efforts: draft.efforts,
    sessions: {},
    seen: {},
    items: [],
    usage: {},
    created: now,
    updated: now,
  }
  set({ threads: { ...get().threads, [thread.id]: thread }, active: thread.id })
  await run(thread.id, { text: clean, files })
}

export function stop(id: string) {
  setRuntime(id, { queue: [] })
  const entry = live.get(id)
  const thread = get().threads[id]
  if (!entry) {
    if (thread) ended(id, thread.agent, { ok: false, stopped: true })
    return
  }
  entry.driver.cancel()
  setTimeout(() => {
    if (runtimeOf(get(), id).running && live.get(id) === entry) {
      release(id)
      ended(id, entry.agent, { ok: false, stopped: true })
    }
  }, 5000)
}

export function answer(id: string, itemId: string, askId: string, reply: Answer, label: string) {
  live.get(id)?.driver.answer(askId, reply)
  setThread(id, t => ({
    items: t.items.map(i => (i.id === itemId && i.kind === 'ask' ? { ...i, resolved: label } : i)),
  }))
}

export function configure(patch: { agent?: AgentId; model?: string; effort?: string; mode?: Mode }) {
  const s = get()
  const thread = s.active ? s.threads[s.active] : null
  const agent = patch.agent ?? thread?.agent ?? s.draft.agent
  const base = thread ?? s.draft
  const next = {
    agent,
    mode: patch.mode ?? base.mode,
    models: patch.model ? { ...base.models, [agent]: patch.model } : base.models,
    efforts: patch.effort ? { ...base.efforts, [agent]: patch.effort } : base.efforts,
  }
  if (thread) setThread(thread.id, next)
  setDraft(next)
  if (patch.agent) void probe(patch.agent).then(() => checkUpdate(agent))
}

export async function continueWith(id: string, agent: AgentId) {
  configure({ agent })
  await run(id, { text: 'Continue where it left off.', files: [] })
}

export async function retry(id: string) {
  const last = get().threads[id]?.items.findLast(i => i.kind === 'user')
  if (last?.kind === 'user') await run(id, { text: last.text, files: last.files ?? [] })
}

export async function writeHandoff(id: string) {
  const thread = get().threads[id]
  if (!thread) return
  const last = thread.items.findLast(i => i.kind === 'text' || i.kind === 'user')
  const agent = last && 'agent' in last ? last.agent : thread.agent
  await api.handoff(thread.cwd, agent, handoffBody(thread.items))
  toast(`Handoff note written for ${agentMeta(agent).name}.`)
}
