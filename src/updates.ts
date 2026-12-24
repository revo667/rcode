import { agentMeta, type AgentId } from './agents/types.ts'
import { api } from './bridge.ts'
import { agentBusy, probe, releaseIdle } from './engine.ts'
import { get, set, toast, type AgentUpdate } from './store.ts'

const GAP = 10 * 60 * 1000
const PATIENCE = 60 * 1000

const checked = new Map<AgentId, number>()
const due = new Map<AgentId, boolean>()
const running = new Map<AgentId, Promise<void>>()

const mark = (agent: AgentId, update: AgentUpdate) => set(s => ({ updates: { ...s.updates, [agent]: update } }))

export const updateDone = (agent: AgentId) =>
  Promise.race([running.get(agent), running.has(agent) ? new Promise<void>(r => setTimeout(r, PATIENCE)) : undefined])

export function checkUpdate(agent: AgentId, force = false) {
  const s = get()
  if (!s.agents.find(a => a.id === agent)?.path || running.has(agent)) return
  if (!force && (!s.autoUpdate || Date.now() - (checked.get(agent) ?? 0) < GAP)) return
  if (agentBusy(agent)) {
    due.set(agent, force || !!due.get(agent))
    return mark(agent, { state: 'waiting' })
  }
  due.delete(agent)
  checked.set(agent, Date.now())
  const work = update(agent).finally(() => {
    running.delete(agent)
  })
  running.set(agent, work)
  void work.then(() => probe(agent))
}

export function runDueUpdates() {
  for (const [agent, force] of [...due]) checkUpdate(agent, force)
}

async function update(agent: AgentId) {
  mark(agent, { state: 'checking' })
  try {
    const { before, after, path } = await api.update(agent)
    set(s => ({ agents: s.agents.map(a => (a.id === agent ? { ...a, path, version: after ?? a.version } : a)) }))
    mark(agent, { state: 'done', from: before, to: after })
    if (!after || before === after) return
    releaseIdle(agent)
    toast(`${agentMeta(agent).name} updated to ${after}.`)
  } catch (e) {
    mark(agent, { state: 'failed', error: String((e as Error)?.message ?? e) })
  }
}
