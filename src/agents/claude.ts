import type { Answer, Driver, Emit, Mode, Model, Options, Sent, Transport } from './types.ts'
import type { Json } from './rpc.ts'
import type { Phase } from '../steps.ts'
import { blockText, claudeInput, claudeKind, claudeTitle, clip } from './tools.ts'

export const CLAUDE_MODES: Record<Mode, string> = {
  ask: 'default',
  edits: 'acceptEdits',
  auto: 'auto',
  plan: 'plan',
}

const NEWEST = [
  { id: 'claude-opus-5-6', name: 'Opus 5.6', family: 'opus' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', family: 'sonnet' },
]

function withNewest(models: Model[]): Model[] {
  const next = [...models]
  for (const { id, name, family } of NEWEST.toReversed()) {
    if (next.some(m => m.id === id || m.resolved === id)) continue
    const at = next.findIndex(m => m.id === family)
    if (at >= 0) next.splice(at, 0, { ...next[at], id, name, resolved: id })
  }
  return next
}

export function claudeModels(raw: Json[]): { models: Model[]; current?: string } {
  const fallback = raw.find(m => m.value === 'default')
  const listed = raw
    .filter(m => m.value !== 'default')
    .map(m => ({
      id: String(m.value),
      name: String(m.displayName ?? m.value),
      description: m.description,
      efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [],
      more: String(m.value).startsWith('claude-'),
      resolved: m.resolvedModel as string | undefined,
    }))
  const models = withNewest(listed)
  const same = raw.find(m => m.value !== 'default' && m.resolvedModel === fallback?.resolvedModel)
  return { models, current: same?.value ?? listed[0]?.id }
}

const phaseOf = (block: Json): Phase => {
  if (block.type === 'text') return 'write'
  if (block.type !== 'tool_use') return 'think'
  const kind = claudeKind(block.name)
  return kind === 'edit' ? 'code' : kind === 'run' ? 'command' : 'think'
}

export class ClaudeDriver implements Driver {
  private transport: Transport
  private emit: Emit
  private options: Options
  private seq = 0
  private waiting = new Map<string, { ok: (v: Json) => void; no: (e: Error) => void }>()
  private asks = new Map<string, Json>()
  private shared = new Set<string>()
  private message = ''
  private streamed = new Set<string>()
  private stopping = false
  private busy = false
  private stderr = ''

  constructor(transport: Transport, options: Options, emit: Emit) {
    this.transport = transport
    this.options = options
    this.emit = emit
    transport.onLine(line => this.receive(line))
    transport.onStderr(line => (this.stderr = (this.stderr + '\n' + line).slice(-600)))
    transport.onExit(code => {
      const error = this.stderr.trim() || `Claude closed (code ${code ?? '?'})`
      for (const w of this.waiting.values()) w.no(new Error(error))
      this.waiting.clear()
      if (this.busy) this.finish({ ok: false, error })
      this.emit({ type: 'closed', error: code ? error : undefined })
    })
  }

  private control(request: Json): Promise<Json> {
    const id = `rcode-${++this.seq}`
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no })
      this.transport.send(JSON.stringify({ type: 'control_request', request_id: id, request }))
    })
  }

  async start() {
    const info = await this.control({ subtype: 'initialize' })
    if (Array.isArray(info.models)) this.emit({ type: 'models', ...claudeModels(info.models) })
    if (Array.isArray(info.commands))
      this.emit({
        type: 'commands',
        commands: info.commands.map((c: Json) => ({ name: c.name, description: c.description ?? '' })),
      })
  }

  async prompt(text: string, sent?: Sent) {
    this.busy = true
    sent?.paths.forEach(p => this.shared.add(p))
    this.stopping = false
    const content = [
      ...(sent?.pictures ?? []).map(p => ({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } })),
      { type: 'text', text },
    ]
    this.transport.send(JSON.stringify({ type: 'user', message: { role: 'user', content } }))
  }

  cancel() {
    this.stopping = true
    this.control({ subtype: 'interrupt' }).catch(() => {})
  }

  async configure(next: Pick<Options, 'model' | 'effort' | 'mode'>) {
    if (next.model !== this.options.model || next.effort !== this.options.effort) return false
    if (next.mode !== this.options.mode) {
      await this.control({ subtype: 'set_permission_mode', mode: CLAUDE_MODES[next.mode] })
      this.options = { ...this.options, mode: next.mode }
    }
    return true
  }

  answer(id: string, answer: Answer) {
    const request = this.asks.get(id)
    if (!request) return
    this.asks.delete(id)
    const input = request.input ?? {}
    let response: Json
    if (answer.answers) response = { behavior: 'allow', updatedInput: { ...input, answers: answer.answers } }
    else if (answer.choice === 'allow') response = { behavior: 'allow', updatedInput: input }
    else if (answer.choice === 'always')
      response = {
        behavior: 'allow',
        updatedInput: input,
        updatedPermissions: (request.permission_suggestions ?? []).map((s: Json) => ({
          ...s,
          destination: 'session',
        })),
      }
    else response = { behavior: 'deny', message: 'The user denied permission.' }
    this.transport.send(
      JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } }),
    )
  }

  close() {
    this.transport.close()
  }

  private finish(end: { ok: boolean; stopped?: boolean; error?: string }) {
    this.busy = false
    for (const id of this.asks.keys()) this.emit({ type: 'askGone', id })
    this.asks.clear()
    this.emit({ type: 'end', ...end })
  }

  private receive(line: string) {
    let m: Json
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    switch (m.type) {
      case 'control_response': {
        const r = m.response ?? {}
        const w = this.waiting.get(r.request_id)
        this.waiting.delete(r.request_id)
        if (r.subtype === 'error') w?.no(new Error(String(r.error ?? 'Claude rejected the request')))
        else w?.ok(r.response ?? {})
        return
      }
      case 'control_request':
        return this.requested(m.request_id, m.request ?? {})
      case 'control_cancel_request':
        this.asks.delete(m.request_id)
        return this.emit({ type: 'askGone', id: m.request_id })
      case 'system':
        if (m.subtype === 'init' && m.session_id) this.emit({ type: 'session', id: m.session_id })
        if (m.subtype === 'compact_boundary') this.emit({ type: 'notice', text: 'The chat was summarized to save space.' })
        return
      case 'stream_event':
        if (!m.parent_tool_use_id) this.streaming(m.event ?? {})
        return
      case 'assistant':
        if (!m.parent_tool_use_id) this.assistant(m.message ?? {})
        return
      case 'user':
        if (!m.parent_tool_use_id) this.results(m.message ?? {})
        return
      case 'result':
        return this.result(m)
    }
  }

  private requested(id: string, request: Json) {
    if (request.subtype !== 'can_use_tool') {
      this.transport.send(
        JSON.stringify({
          type: 'control_response',
          response: { subtype: 'error', request_id: id, error: 'not supported' },
        }),
      )
      return
    }
    const name = String(request.tool_name)
    const input = request.input ?? {}
    if (name === 'Read' && this.shared.has(input.file_path)) {
      const response = { behavior: 'allow', updatedInput: input }
      this.transport.send(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } }))
      return
    }
    this.asks.set(id, request)
    if (name === 'AskUserQuestion' && Array.isArray(input.questions)) {
      this.emit({
        type: 'ask',
        ask: {
          id,
          title: 'Claude has a question',
          choices: [{ id: 'deny', label: 'Skip', kind: 'deny' }],
          questions: input.questions.map((q: Json) => ({
            question: q.question,
            header: q.header,
            multi: !!q.multiSelect,
            options: q.options ?? [],
          })),
        },
      })
      return
    }
    const plan = name === 'ExitPlanMode'
    const reusable = Array.isArray(request.permission_suggestions) && request.permission_suggestions.length > 0
    this.emit({
      type: 'ask',
      ask: {
        id,
        title: plan ? 'Plan ready' : claudeTitle(name, input, this.options.cwd),
        detail: plan ? String(input.plan ?? '') : claudeInput(name, input),
        choices: [
          { id: 'allow', label: plan ? 'Start the plan' : 'Allow', kind: 'allow' },
          ...(reusable && !plan ? [{ id: 'always', label: 'Always this session', kind: 'always' as const }] : []),
          { id: 'deny', label: plan ? 'Keep planning' : 'Deny', kind: 'deny' },
        ],
      },
    })
  }

  private streaming(e: Json) {
    if (e.type === 'message_start') this.message = e.message?.id ?? `m${++this.seq}`
    if (e.type === 'content_block_start') this.emit({ type: 'phase', phase: phaseOf(e.content_block ?? {}) })
    if (e.type !== 'content_block_delta') return
    const key = `${this.message}:${e.index}`
    if (e.delta?.type === 'text_delta') {
      this.streamed.add(this.message)
      this.emit({ type: 'text', key, delta: e.delta.text })
    }
    if (e.delta?.type === 'thinking_delta' && e.delta.thinking)
      this.emit({ type: 'thought', key, delta: e.delta.thinking })
  }

  private assistant(message: Json) {
    for (const [i, block] of (message.content ?? []).entries()) {
      if (block.type === 'text' && !this.streamed.has(message.id) && block.text)
        this.emit({ type: 'text', key: `${message.id}:full:${i}`, delta: block.text })
      if (block.type === 'tool_use' && block.name !== 'AskUserQuestion')
        this.emit({
          type: 'tool',
          tool: {
            id: block.id,
            title: claudeTitle(block.name, block.input ?? {}, this.options.cwd),
            kind: claudeKind(block.name),
            status: 'running',
            input: clip(claudeInput(block.name, block.input ?? {})),
          },
        })
    }
    const u = message.usage
    if (u)
      this.emit({
        type: 'usage',
        used:
          (u.input_tokens ?? 0) +
          (u.cache_read_input_tokens ?? 0) +
          (u.cache_creation_input_tokens ?? 0) +
          (u.output_tokens ?? 0),
      })
  }

  private results(message: Json) {
    if (!Array.isArray(message.content)) return
    for (const block of message.content)
      if (block.type === 'tool_result')
        this.emit({
          type: 'tool',
          tool: {
            id: block.tool_use_id,
            status: block.is_error ? 'failed' : 'done',
            output: clip(blockText(block.content)),
          },
        })
  }

  private result(m: Json) {
    const window = Object.values((m.modelUsage ?? {}) as Record<string, Json>)
      .map(u => u.contextWindow ?? 0)
      .reduce((a, b) => Math.max(a, b), 0)
    this.emit({ type: 'usage', cost: m.total_cost_usd, size: window || undefined })
    if (this.stopping) return this.finish({ ok: false, stopped: true })
    if (!m.is_error && m.subtype === 'success') return this.finish({ ok: true })
    const error = m.result || (m.errors ?? []).join('\n') || m.subtype || 'Claude returned an error'
    this.finish({ ok: false, error: String(error) })
  }
}
