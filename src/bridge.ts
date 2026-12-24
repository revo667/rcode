import type { Transport, AgentId, Options } from './agents/types.ts'
import type { AgentInfo, Blame, Entry, Found, GitStatus, Hit, Notes, Project, Thread, Unsaved } from './model.ts'

type ProcEvent =
  | { type: 'line'; line: string }
  | { type: 'stderr'; line: string }
  | { type: 'exit'; code: number | null }

export type Drag = { type: 'over' } | { type: 'leave' } | { type: 'drop'; paths: string[] }

export interface Backend {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>
  channel<T>(fn: (e: T) => void): unknown
  pickFolder(): Promise<string | null>
  pickFiles(): Promise<string[]>
  onDrag(fn: (e: Drag) => void): Promise<unknown>
  openUrl(url: string): Promise<void>
}

async function connect(): Promise<Backend> {
  if (import.meta.env.DEV && !('__TAURI_INTERNALS__' in window)) return (await import('./dev/mock.ts')).mock
  const [{ invoke, Channel }, { getCurrentWebview }, dialog, opener] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/webview'),
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/plugin-opener'),
  ])
  return {
    invoke,
    channel: <T>(fn: (e: T) => void) => {
      const channel = new Channel<T>()
      channel.onmessage = fn
      return channel
    },
    pickFolder: () => dialog.open({ directory: true, title: 'Choose a project folder' }),
    pickFiles: async () => (await dialog.open({ multiple: true, title: 'Choose files to attach' })) ?? [],
    onDrag: fn =>
      getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === 'drop') fn({ type: 'drop', paths: payload.paths })
        else fn({ type: payload.type === 'leave' ? 'leave' : 'over' })
      }),
    openUrl: url => opener.openUrl(url),
  }
}

const backend = connect()
const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
  (await backend).invoke<T>(command, args)

export const api = {
  attention: () => call<void>('attention'),
  discord: (app: string, activity: object | null) => call<boolean>('discord_show', { app, activity }),
  agents: () => call<AgentInfo[]>('agents_detect'),
  usage: (agent: AgentId) => call<unknown>('agent_usage', { agent }),
  update: (agent: AgentId) => call<{ before: string | null; after: string | null; path: string }>('agent_update', { agent }),
  copilotModels: () => call<string[]>('copilot_models'),
  projects: () => call<Project[]>('projects_list'),
  addProject: (path: string) => call<Project>('project_add', { path }),
  removeProject: (path: string) => call<void>('project_remove', { path }),
  status: (cwd: string) => call<GitStatus>('git_status', { cwd }),
  diff: (cwd: string, path: string) => call<string>('git_diff', { cwd, path }),
  worktree: (cwd: string, name: string) => call<string>('revo_worktree', { cwd, name }),
  mark: (cwd: string) => call<string>('revo_mark', { cwd }),
  handoff: (cwd: string, agent: AgentId, body: string) => call<string>('revo_handoff', { cwd, agent, body }),
  notes: (cwd: string) => call<Notes>('notes_read', { cwd }),
  saveNotes: (cwd: string, text: string, expected: string) => call<void>('notes_write', { cwd, text, expected }),
  threads: () => call<Thread[]>('threads_load'),
  saveThread: (thread: Thread) => call<void>('thread_save', { id: thread.id, data: thread }),
  deleteThread: (id: string) => call<void>('thread_delete', { id }),
  settings: () => call<Record<string, any>>('settings_load'),
  saveSettings: (data: Record<string, unknown>) => call<void>('settings_save', { data }),
  pickFolder: async () => (await backend).pickFolder(),
  pickFiles: async () => (await backend).pickFiles(),
  onDrag: async (fn: (e: Drag) => void) => void (await (await backend).onDrag(fn)),
  fileInfo: (path: string) => call<{ path: string; name: string; size: number; folder: boolean }>('file_info', { path }),
  fileRead: (path: string) => call<string>('file_read', { path }),
  saveAttachment: (name: string, data: string) => call<string>('attachment_save', { name, data }),
  sweepAttachments: (keep: string[]) => call<void>('attachments_sweep', { keep }),
  tools: (wanted: Record<string, string>) => call<Record<string, Found>>('tools_find', { wanted }),
  removeExtension: (id: string) => call<void>('extension_remove', { id }),
  tool: (program: string, args: string[], cwd: string, input: string, seconds?: number) =>
    call<{ code: number | null; stdout: string; stderr: string }>('tool_run', { program, args, cwd, input, seconds }),
  blame: (cwd: string, path: string, line: number) => call<Blame | null>('git_blame', { cwd, path, line }),
  unsaved: () => call<Record<string, Unsaved> | null>('unsaved_load'),
  saveUnsaved: (data: Record<string, Unsaved>) => call<void>('unsaved_save', { data }),
  list: (path: string) => call<Entry[]>('dir_list', { path }),
  read: (path: string) => call<{ text: string; stamp: string }>('text_read', { path }),
  write: (path: string, text: string, expected: string | null) => call<string>('text_write', { path, text, expected }),
  stamp: (path: string) => call<string | null>('text_stamp', { path }),
  create: (path: string, folder: boolean) => call<void>('path_create', { path, folder }),
  rename: (from: string, to: string) => call<void>('path_rename', { from, to }),
  trash: (path: string) => call<void>('path_trash', { path }),
  files: (cwd: string) => call<string[]>('project_files', { cwd }),
  search: (cwd: string, query: string) => call<Hit[]>('project_search', { cwd, query }),
  typeTerminal: (id: string, data: string) => call<void>('term_write', { id, data }),
  resizeTerminal: (id: string, cols: number, rows: number) => call<void>('term_resize', { id, cols, rows }),
  ackTerminal: (id: string, count: number) => call<void>('term_ack', { id, count }),
  closeTerminal: (id: string) => call<void>('term_close', { id }),
  openUrl: async (url: string) => {
    if (/^https?:\/\//.test(url)) await (await backend).openUrl(url)
  },
}

async function connectProcess(start: (id: string, events: unknown) => Promise<unknown>): Promise<Transport> {
  const id = crypto.randomUUID()
  const lines: ((l: string) => void)[] = []
  const errors: ((l: string) => void)[] = []
  const exits: ((c: number | null) => void)[] = []
  let early: ProcEvent[] | null = []
  const give = (e: ProcEvent) => {
    if (e.type === 'line') lines.forEach(f => f(e.line))
    else if (e.type === 'stderr') errors.forEach(f => f(e.line))
    else exits.forEach(f => f(e.code))
  }
  const events = (await backend).channel<ProcEvent>(e => (early ? void early.push(e) : give(e)))
  await start(id, events)
  setTimeout(() => {
    const kept = early ?? []
    early = null
    kept.forEach(give)
  }, 0)
  let queue: Promise<unknown> = Promise.resolve()
  return {
    send: line => {
      queue = queue.then(() => call('session_send', { id, line })).catch(() => {})
    },
    close: () => void call('session_stop', { id }).catch(() => {}),
    onLine: f => void lines.push(f),
    onStderr: f => void errors.push(f),
    onExit: f => void exits.push(f),
  }
}

export const openTransport = (agent: AgentId, options: Options, nativeMode: string) =>
  connectProcess((id, events) =>
    call('session_start', {
      id,
      agent,
      cwd: options.cwd,
      options: { model: options.model, effort: options.effort, mode: nativeMode, resume: options.resume },
      events,
    }),
  )

export const openServer = (program: string, args: string[], cwd: string) =>
  connectProcess((session, events) => call('server_start', { session, program, args, cwd, events }))

export async function installExtension(id: string, how: { program: string; args: string[] }, onLine: (line: string) => void) {
  let last = ''
  const lines: string[] = []
  await new Promise<void>((ok, no) => {
    void connectProcess((session, events) => call('extension_install', { session, id, program: how.program, args: how.args, events })).then(t => {
      const take = (line: string) => {
        if (!line.trim()) return
        last = line.trim()
        lines.push(last)
        onLine(last)
      }
      t.onLine(take)
      t.onStderr(take)
      t.onExit(code => (code === 0 ? ok() : no(new Error(lines.findLast(l => /error|fail|denied|not found/i.test(l)) ?? (last || `it stopped with code ${code}`)))))
    }, no)
  })
}

export interface VoiceLink {
  send(command: Record<string, unknown>): void
  close(): void
}

export async function openVoice(receive: (event: any) => void, closed: () => void): Promise<VoiceLink> {
  const id = crypto.randomUUID()
  let open = true
  const events = (await backend).channel<ProcEvent>(e => {
    if (!open) return
    if (e.type === 'line') receive(JSON.parse(e.line))
    else if (e.type === 'exit') {
      open = false
      closed()
    }
  })
  await call('voice_start', { id, events })
  let queue: Promise<unknown> = Promise.resolve()
  return {
    send: command => {
      queue = queue.then(() => call('session_send', { id, line: JSON.stringify(command) })).catch(() => {})
    },
    close: () => {
      open = false
      void call('session_stop', { id }).catch(() => {})
    },
  }
}

export type TerminalEvent = { type: 'process'; name: string; busy: boolean } | { type: 'exit'; code: number | null }

export async function openTerminal(
  options: { id: string; cwd: string; cols: number; rows: number; program: string | null },
  onData: (bytes: Uint8Array) => void,
  onEvent: (event: TerminalEvent) => void,
) {
  const events = (await backend).channel<ArrayBuffer | Uint8Array | number[] | TerminalEvent>(e => {
    if (e instanceof Uint8Array) onData(e)
    else if (e instanceof ArrayBuffer || Array.isArray(e)) onData(new Uint8Array(e))
    else onEvent(e)
  })
  await call('term_open', { ...options, events })
}
