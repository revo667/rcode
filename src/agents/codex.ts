import type { Answer, Driver, Emit, Mode, Options, Sent, ToolPatch, Transport } from './types.ts'
import { Rpc, type Json } from './rpc.ts'
import { clip, relative } from './tools.ts'

const readOnly = { type: 'readOnly', networkAccess: false }
const workspace = {
  type: 'workspaceWrite',
  writableRoots: [],
  networkAccess: false,
  excludeTmpdirEnvVar: false,
  excludeSlashTmp: false,
}

const POLICY: Record<Mode, { approvalPolicy: string; approvalsReviewer: string; sandboxPolicy: Json }> = {
  ask: { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: readOnly },
  edits: { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: workspace },
  auto: { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review', sandboxPolicy: workspace },
  plan: { approvalPolicy: 'never', approvalsReviewer: 'user', sandboxPolicy: readOnly },
}

const PLAN = 'You are in plan mode: change no files, only look around and write the steps to take.\n\n'

export class CodexDriver implements Driver {
  private rpc: Rpc
  private transport: Transport
  private options: Options
  private emit: Emit
  private thread = ''
  private turn = ''
  private busy = false
  private stopping = false
  private asks = new Map<string, number | string>()
  private streamed = new Set<string>()
  private stderr = ''

  constructor(transport: Transport, options: Options, emit: Emit) {
    this.transport = transport
    this.options = options
    this.emit = emit
    this.rpc = new Rpc(transport, false)
    this.rpc.onNotify = (method, params) => this.notified(method, params)
    this.rpc.onRequest = (id, method, params) => this.requested(id, method, params)
    transport.onStderr(line => (this.stderr = (this.stderr + '\n' + line).slice(-600)))
    transport.onExit(code => {
      const error = this.stderr.trim() || `Codex closed (code ${code ?? '?'})`
      this.rpc.fail(new Error(error))
      if (this.busy) this.finish({ ok: false, error })
      this.emit({ type: 'closed', error: code ? error : undefined })
    })
  }

  async start() {
    await this.rpc.request('initialize', {
      clientInfo: { name: 'rcode', title: 'rcode', version: '0.1.0' },
      capabilities: null,
    })
    this.rpc.notify('initialized')
    const list = await this.rpc.request('model/list', {})
    const models = (list.data ?? []).filter((m: Json) => !m.hidden)
    const preferred = models.find((m: Json) => m.isDefault) ?? models[0]
    this.emit({
      type: 'models',
      models: models.map((m: Json) => ({
        id: m.model ?? m.id,
        name: m.displayName ?? m.id,
        description: m.description,
        efforts: (m.supportedReasoningEfforts ?? []).map((e: Json) => e.reasoningEffort),
      })),
      current: preferred?.model ?? preferred?.id,
      effort: preferred?.defaultReasoningEffort,
    })
  }

  private async open() {
    if (this.thread) return
    const account = await this.rpc.request('account/read', {})
    if (account?.requiresOpenaiAuth && !account.account) throw new Error('Codex is not logged in.')
    const { cwd, model, resume, mode } = this.options
    const { approvalPolicy, approvalsReviewer } = POLICY[mode]
    const base = { cwd, model: model ?? null, approvalPolicy, approvalsReviewer }
    let opened: Json | undefined
    if (resume) {
      try {
        opened = await this.rpc.request('thread/resume', { ...base, threadId: resume, excludeTurns: true })
      } catch {
        this.emit({ type: 'notice', text: 'Codex couldn\'t find the old session and started a new one.' })
      }
    }
    opened ??= await this.rpc.request('thread/start', base)
    this.thread = opened!.thread.id
    this.emit({ type: 'session', id: this.thread })
  }

  async prompt(text: string, sent?: Sent) {
    this.busy = true
    this.stopping = false
    try {
      await this.open()
      const { model, effort, mode } = this.options
      const result = await this.rpc.request('turn/start', {
        threadId: this.thread,
        input: [
          { type: 'text', text: mode === 'plan' ? PLAN + text : text, text_elements: [] },
          ...(sent?.pictures ?? []).map(p => ({ type: 'localImage', path: p.path })),
        ],
        model: model ?? null,
        effort: effort ?? null,
        ...POLICY[mode],
      })
      this.turn = result?.turn?.id ?? this.turn
      if (this.stopping) this.cancel()
    } catch (e) {
      this.finish({ ok: false, error: String((e as Error)?.message ?? e) })
    }
  }

  cancel() {
    this.stopping = true
    if (this.turn)
      this.rpc.request('turn/interrupt', { threadId: this.thread, turnId: this.turn }).catch(() => {})
  }

  async configure(next: Pick<Options, 'model' | 'effort' | 'mode'>) {
    this.options = { ...this.options, ...next }
    return true
  }

  answer(id: string, answer: Answer) {
    const request = this.asks.get(id)
    if (request === undefined) return
    this.asks.delete(id)
    this.rpc.reply(request, { decision: answer.choice ?? 'decline' })
  }

  close() {
    this.transport.close()
  }

  private finish(end: { ok: boolean; stopped?: boolean; error?: string }) {
    if (!this.busy) return
    this.busy = false
    this.turn = ''
    for (const id of this.asks.keys()) this.emit({ type: 'askGone', id })
    this.asks.clear()
    this.emit({ type: 'end', ...end })
  }

  private requested(id: number | string, method: string, p: Json) {
    const command = method === 'item/commandExecution/requestApproval'
    if (!command && method !== 'item/fileChange/requestApproval') return this.rpc.refuse(id, 'not supported')
    const key = `codex-${id}`
    this.asks.set(key, id)
    this.emit({
      type: 'ask',
      ask: {
        id: key,
        title: p.reason || (command ? 'Wants to run a command' : 'Wants to change files'),
        detail: command ? (p.command ?? undefined) : (p.grantRoot ?? undefined),
        choices: [
          { id: 'accept', label: 'Allow', kind: 'allow' },
          { id: 'acceptForSession', label: 'Always this session', kind: 'always' },
          { id: 'decline', label: 'Deny', kind: 'deny' },
        ],
      },
    })
  }

  private notified(method: string, p: Json) {
    if (p.threadId && this.thread && p.threadId !== this.thread) return
    switch (method) {
      case 'turn/started':
        this.turn = p.turn?.id ?? this.turn
        return
      case 'item/agentMessage/delta':
        this.streamed.add(p.itemId)
        return this.emit({ type: 'text', key: p.itemId, delta: p.delta })
      case 'item/reasoning/summaryTextDelta':
        return this.emit({ type: 'thought', key: `${p.itemId}:${p.summaryIndex}`, delta: p.delta })
      case 'item/commandExecution/outputDelta':
        return this.emit({ type: 'tool', tool: { id: p.itemId, append: p.delta } })
      case 'item/started':
      case 'item/completed':
        return this.item(p.item ?? {}, method === 'item/completed')
      case 'thread/tokenUsage/updated':
        return this.emit({
          type: 'usage',
          used: p.tokenUsage?.last?.totalTokens,
          size: p.tokenUsage?.modelContextWindow ?? undefined,
        })
      case 'error':
        if (p.willRetry) this.emit({ type: 'notice', text: `${p.error?.message ?? 'Connection error'} Retrying.` })
        return
      case 'turn/completed': {
        const status = p.turn?.status
        if (status === 'interrupted' || this.stopping) return this.finish({ ok: false, stopped: true })
        if (status === 'failed')
          return this.finish({ ok: false, error: p.turn?.error?.message ?? 'Codex returned an error' })
        return this.finish({ ok: true })
      }
    }
  }

  private item(item: Json, completed: boolean) {
    const status = (): ToolPatch['status'] =>
      !completed ? 'running' : item.status === 'failed' || item.status === 'declined' ? 'failed' : 'done'
    switch (item.type) {
      case 'agentMessage':
        if (completed && !this.streamed.has(item.id) && item.text)
          this.emit({ type: 'text', key: item.id, delta: item.text })
        return
      case 'commandExecution':
        return this.emit({
          type: 'tool',
          tool: {
            id: item.id,
            kind: 'run',
            title: String(item.command ?? '').split('\n')[0],
            status: status(),
            input: clip(String(item.command ?? '')),
            ...(item.aggregatedOutput ? { output: clip(item.aggregatedOutput) } : {}),
          },
        })
      case 'fileChange': {
        const changes: Json[] = item.changes ?? []
        return this.emit({
          type: 'tool',
          tool: {
            id: item.id,
            kind: 'edit',
            title: changes.map(c => relative(c.path, this.options.cwd)).join(', ') || 'File change',
            status: status(),
            input: clip(changes.map(c => c.diff).join('\n')),
          },
        })
      }
      case 'mcpToolCall':
        return this.emit({
          type: 'tool',
          tool: {
            id: item.id,
            kind: 'other',
            title: `${item.server} ${item.tool}`,
            status: status(),
            input: clip(JSON.stringify(item.arguments ?? {}, null, 2)),
          },
        })
      case 'webSearch':
        return this.emit({
          type: 'tool',
          tool: { id: item.id, kind: 'web', title: item.query || 'Web search', status: status() },
        })
    }
  }
}
