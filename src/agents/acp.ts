import type { Answer, Choice, Driver, Emit, Mode, Model, Options, Sent, ToolPatch, Transport } from './types.ts'
import { Rpc, type Json } from './rpc.ts'
import { acpKind, blockText, clip, patch, relative } from './tools.ts'

const MODE_HINTS: Record<Mode, string[]> = {
  ask: ['default', 'agent', 'ask'],
  edits: ['accept-edits', 'acceptedits', 'agent', 'default'],
  auto: ['auto', 'agent', 'default'],
  plan: ['plan'],
}

const PERMISSION_HINTS: Record<Mode, string> = { ask: 'off', edits: 'off', auto: 'auto', plan: 'off' }

const tail = (value: string) => value.split('#').pop()!.toLowerCase()

const flat = (options: Json[] = []): Json[] => options.flatMap(o => (Array.isArray(o.options) ? o.options : [o]))

export class AcpDriver implements Driver {
  private rpc: Rpc
  private transport: Transport
  private options: Options
  private emit: Emit
  private name: string
  private session = ''
  private config: Json[] = []
  private modes: Json[] = []
  private legacyModel?: string
  private replaying = false
  private stopping = false
  private busy = false
  private segment = 0
  private last = ''
  private seesPictures = false
  private shared = new Set<string>()
  private asks = new Map<string, { id: number | string; options: Json[] }>()
  private stderr = ''

  constructor(name: string, transport: Transport, options: Options, emit: Emit) {
    this.name = name
    this.transport = transport
    this.options = options
    this.emit = emit
    this.rpc = new Rpc(transport, true)
    this.rpc.onNotify = (method, params) => {
      if (method === 'session/update') this.update(params.update ?? {})
    }
    this.rpc.onRequest = (id, method, params) => {
      if (method === 'session/request_permission') this.permission(id, params)
      else this.rpc.refuse(id, 'not supported')
    }
    transport.onStderr(line => (this.stderr = (this.stderr + '\n' + line).slice(-600)))
    transport.onExit(code => {
      const error = this.stderr.trim() || `${name} closed (code ${code ?? '?'})`
      this.rpc.fail(new Error(error))
      this.emit({ type: 'closed', error: code ? error : undefined })
    })
  }

  async start() {
    const info = await this.rpc.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        _meta: { 'github.com/copilot': { interactive: true, approveReadOnlyShellCommands: true } },
      },
      clientInfo: { name: 'rcode', title: 'rcode', version: '0.1.0' },
    })
    const { cwd, resume } = this.options
    const caps = info.agentCapabilities ?? {}
    this.seesPictures = !!caps.promptCapabilities?.image
    let opened: Json | undefined
    if (resume && (caps.sessionCapabilities?.resume || caps.loadSession)) {
      const method = caps.sessionCapabilities?.resume ? 'session/resume' : 'session/load'
      this.replaying = true
      try {
        opened = (await this.rpc.request(method, { sessionId: resume, cwd, mcpServers: [] })) ?? {}
        this.session = resume
      } catch {
        this.emit({ type: 'notice', text: `${this.name} couldn't find the old session and started a new one.` })
      }
      this.replaying = false
    }
    if (!opened) {
      opened = await this.rpc.request('session/new', { cwd, mcpServers: [] })
      this.session = opened!.sessionId
    }
    this.emit({ type: 'session', id: this.session })
    this.config = opened!.configOptions ?? []
    this.modes = opened!.modes?.availableModes ?? []
    this.publish(opened!.models)
    await this.apply(this.options)
  }

  private option(category: string) {
    return this.config.find(o => o.category === category || o.id === category)
  }

  private publish(legacy?: Json) {
    const model = this.option('model')
    const thought = this.option('thought_level')
    const efforts = flat(thought?.options).map(o => String(o.value))
    if (model) {
      const models: Model[] = flat(model.options).map(o => ({
        id: String(o.value),
        name: String(o.name ?? o.value),
        description: o.description ?? undefined,
        efforts,
      }))
      this.emit({ type: 'models', models, current: model.currentValue, effort: thought?.currentValue })
    } else if (legacy?.availableModels?.length) {
      this.legacyModel = legacy.currentModelId
      const models: Model[] = legacy.availableModels.map((m: Json) => ({
        id: String(m.modelId),
        name: String(m.name ?? m.modelId),
        description: m.description ?? undefined,
        efforts,
      }))
      this.emit({ type: 'models', models, current: legacy.currentModelId, effort: thought?.currentValue })
    }
  }

  private async set(option: Json | undefined, value: string | undefined) {
    if (!option || !value || option.currentValue === value) return
    if (!flat(option.options).some(o => o.value === value)) return
    const result = await this.rpc.request('session/set_config_option', {
      sessionId: this.session,
      configId: option.id,
      value,
    })
    option.currentValue = value
    if (Array.isArray(result?.configOptions)) this.config = result.configOptions
  }

  private async apply(next: Pick<Options, 'model' | 'effort' | 'mode'>) {
    if (this.option('model')) await this.set(this.option('model'), next.model)
    else if (this.legacyModel && next.model && next.model !== this.legacyModel) {
      await this.rpc.request('session/set_model', { sessionId: this.session, modelId: next.model })
      this.legacyModel = next.model
    }
    await this.set(this.option('thought_level'), next.effort)

    const mode = this.option('mode')
    const values = mode ? flat(mode.options).map(o => String(o.value)) : this.modes.map(m => String(m.id))
    const wanted = MODE_HINTS[next.mode].map(h => values.find(v => tail(v) === h)).find(Boolean)
    if (mode) await this.set(mode, wanted)
    else if (wanted) await this.rpc.request('session/set_mode', { sessionId: this.session, modeId: wanted })
    await this.set(this.option('permissions'), PERMISSION_HINTS[next.mode])
  }

  async configure(next: Pick<Options, 'model' | 'effort' | 'mode'>) {
    const fixedModel = !this.option('model') && !this.legacyModel
    if (fixedModel && next.model !== this.options.model) return false
    if (!this.option('thought_level') && next.effort !== this.options.effort) return false
    await this.apply(next)
    this.options = { ...this.options, ...next }
    return true
  }

  async prompt(text: string, sent?: Sent) {
    this.busy = true
    sent?.paths.forEach(p => this.shared.add(p))
    const pictures = this.seesPictures ? (sent?.pictures ?? []) : []
    const prompt = [...pictures.map(p => ({ type: 'image', mimeType: p.mime, data: p.data })), { type: 'text', text }]
    this.stopping = false
    this.segment++
    this.rpc
      .request('session/prompt', { sessionId: this.session, prompt })
      .then(r => {
        const reason = r?.stopReason
        if (this.stopping || reason === 'cancelled') this.finish({ ok: false, stopped: true })
        else if (reason === 'refusal') this.finish({ ok: false, error: `${this.name} refused the request.` })
        else if (reason === 'max_tokens' || reason === 'max_turn_requests')
          this.finish({ ok: false, error: 'Reached the turn limit. Send "continue" to keep going.' })
        else this.finish({ ok: true })
      })
      .catch(e => this.finish({ ok: false, error: String(e?.message ?? e) }))
  }

  cancel() {
    this.stopping = true
    this.rpc.notify('session/cancel', { sessionId: this.session })
    for (const [key, ask] of this.asks) {
      this.rpc.reply(ask.id, { outcome: { outcome: 'cancelled' } })
      this.emit({ type: 'askGone', id: key })
    }
    this.asks.clear()
  }

  answer(id: string, answer: Answer) {
    const ask = this.asks.get(id)
    if (!ask) return
    this.asks.delete(id)
    this.rpc.reply(ask.id, {
      outcome: answer.choice ? { outcome: 'selected', optionId: answer.choice } : { outcome: 'cancelled' },
    })
  }

  close() {
    this.transport.close()
  }

  private finish(end: { ok: boolean; stopped?: boolean; error?: string }) {
    if (!this.busy) return
    this.busy = false
    this.emit({ type: 'end', ...end })
  }

  private permission(id: number | string, params: Json) {
    const options: Json[] = params.options ?? []
    const call = params.toolCall ?? {}
    if (this.options.mode === 'edits' && acpKind(call.kind) === 'edit') {
      const allow = options.find(o => o.kind === 'allow_once')
      if (allow) return this.rpc.reply(id, { outcome: { outcome: 'selected', optionId: allow.optionId } })
    }
    if (acpKind(call.kind) === 'read' && this.allShared(call)) {
      const allow = options.find(o => o.kind === 'allow_once')
      if (allow) return this.rpc.reply(id, { outcome: { outcome: 'selected', optionId: allow.optionId } })
    }
    const key = `acp-${id}`
    this.asks.set(key, { id, options })
    const kinds: Record<string, Choice['kind']> = { allow_once: 'allow', allow_always: 'always' }
    const labels: Record<string, string> = {
      allow_once: 'Allow',
      allow_always: 'Always allow',
      reject_once: 'Deny',
      reject_always: 'Always deny',
    }
    const repeated = (kind: string) => options.filter(o => o.kind === kind).length > 1
    this.emit({
      type: 'ask',
      ask: {
        id: key,
        title: call.title ?? `${this.name} asks for permission`,
        detail: this.detail(call) || undefined,
        choices: options.map(o => ({
          id: String(o.optionId),
          label: labels[o.kind] && !repeated(o.kind) ? labels[o.kind] : String(o.name),
          kind: kinds[o.kind] ?? 'deny',
        })),
      },
    })
  }

  private allShared(call: Json): boolean {
    const raw = call.rawInput ?? {}
    const paths = [
      ...(call.locations ?? []).map((l: Json) => l.path),
      ...['path', 'Path', 'file_path', 'AbsolutePath'].map(k => raw[k]),
    ].filter(p => typeof p === 'string')
    return paths.length > 0 && paths.every(p => this.shared.has(p))
  }

  private detail(call: Json): string {
    const diffs = (call.content ?? []).filter((c: Json) => c.type === 'diff')
    if (diffs.length)
      return diffs
        .map((d: Json) => `${relative(d.path ?? '', this.options.cwd)}\n${patch(d.oldText, d.newText)}`)
        .join('\n\n')
    const raw = call.rawInput ?? {}
    const path = raw.Path ?? raw.path
    if (typeof path === 'string') {
      const content = raw.Content ?? raw.content
      if (typeof content === 'string') return patch('', content)
      if (Object.keys(raw).length === 1) return ''
    }
    const command = raw.command ?? raw.CommandLine ?? raw.cmd
    if (typeof command === 'string') return command
    return typeof raw === 'object' && Object.keys(raw).length ? JSON.stringify(raw, null, 2) : ''
  }

  private update(u: Json) {
    if (u.sessionUpdate === 'available_commands_update')
      return this.emit({
        type: 'commands',
        commands: (u.availableCommands ?? []).map((c: Json) => ({ name: c.name, description: c.description ?? '' })),
      })
    if (u.sessionUpdate === 'config_option_update') {
      this.config = u.configOptions ?? this.config
      return this.publish()
    }
    if (this.replaying) return
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const type = u.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thought'
        if (this.last !== type) this.segment++
        this.last = type
        const delta = u.content?.type === 'text' ? String(u.content.text) : ''
        if (delta) this.emit({ type, key: `${this.session}:${u.messageId ?? ''}:${this.segment}`, delta })
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        this.last = 'tool'
        return this.emit({ type: 'tool', tool: this.tool(u) })
      case 'usage_update':
        return this.emit({
          type: 'usage',
          used: u.used,
          size: u.size,
          cost: u.cost?.currency === 'USD' ? u.cost.amount : undefined,
        })
    }
  }

  private tool(u: Json): ToolPatch {
    const tool: ToolPatch = { id: String(u.toolCallId) }
    if (u.title) tool.title = String(u.title).split('\n')[0].replace(/^File /, '')
    if (u.kind) tool.kind = acpKind(u.kind)
    if (u.status) tool.status = u.status === 'completed' ? 'done' : u.status === 'failed' ? 'failed' : 'running'
    else if (u.sessionUpdate === 'tool_call') tool.status = 'running'
    const input = this.detail(u)
    if (input) tool.input = clip(input)
    const output = (u.content ?? [])
      .filter((c: Json) => c.type === 'content')
      .map((c: Json) => blockText([c.content]))
      .filter(Boolean)
      .join('\n')
    if (output)
      tool.output = clip(output.replace(/\r\n/g, '\n').replace(/^Command exited with code 0\.\s+Command output:\n/, ''))
    return tool
  }
}
