import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import {
  findReferences,
  findReferencesKeymap,
  hoverTooltips,
  jumpToDefinitionKeymap,
  LSPClient,
  LSPPlugin,
  renameKeymap,
  serverCompletion,
  serverDiagnostics,
  signatureHelp,
  Workspace,
  type WorkspaceFile,
} from '@codemirror/lsp-client'
import type { Extension, Text, TransactionSpec } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import { openServer } from '../bridge.ts'
import { serverFor } from '../catalog.ts'
import { extensionOn } from '../extensions.ts'
import { get, setIde, toast } from '../store.ts'
import { report } from './problems.ts'
import { outgoing, pathOf, replyTo, uriOf } from './protocol.ts'

const LINGER = 90_000

export interface Host {
  view(path: string): EditorView | null
  open(path: string, root: string): Promise<EditorView | null>
  show(path: string, root: string): Promise<EditorView | null>
}

let host: Host
export const setHost = (h: Host) => void (host = h)

class File implements WorkspaceFile {
  uri: string
  languageId: string
  version: number
  doc: Text
  view: EditorView
  constructor(uri: string, languageId: string, version: number, view: EditorView) {
    this.uri = uri
    this.languageId = languageId
    this.version = version
    this.view = view
    this.doc = view.state.doc
  }
  getView() {
    return this.view
  }
}

class Desk extends Workspace {
  files: File[] = []
  root = ''
  private versions = new Map<string, number>()

  private next(uri: string) {
    const version = (this.versions.get(uri) ?? -1) + 1
    this.versions.set(uri, version)
    return version
  }

  getFile(uri: string) {
    const path = pathOf(uri)
    return this.files.find(f => f.uri === uri || pathOf(f.uri) === path) ?? null
  }

  syncFiles() {
    const out = []
    for (const file of this.files) {
      const plugin = LSPPlugin.get(file.view)
      if (!plugin || plugin.unsyncedChanges.empty) continue
      out.push({ changes: plugin.unsyncedChanges, file, prevDoc: file.doc })
      file.doc = file.view.state.doc
      file.version = this.next(file.uri)
      plugin.clear()
    }
    return out
  }

  openFile(uri: string, languageId: string, view: EditorView) {
    const file = new File(uri, languageId, this.next(uri), view)
    this.files = [...this.files.filter(f => f.uri !== uri), file]
    if (this.client.connected) this.client.didOpen(file)
  }

  closeFile(uri: string, view: EditorView) {
    const file = this.files.find(f => f.uri === uri && f.view === view)
    if (!file) return
    this.files = this.files.filter(f => f !== file)
    if (this.client.connected) this.client.didClose(uri)
  }

  updateFile(uri: string, update: TransactionSpec) {
    this.getFile(uri)?.view.dispatch(update)
  }

  displayFile(uri: string) {
    return host.show(pathOf(uri), this.root)
  }
}

interface Edit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } }
  newText: string
}

class Client extends LSPClient {
  async request<P, R>(method: string, params: P): Promise<R> {
    const result = await super.request<P, R>(method, params)
    if (method === 'textDocument/rename' && result) await this.renameElsewhere(result as { changes?: Record<string, Edit[]> })
    return result
  }

  private async renameElsewhere(result: { changes?: Record<string, Edit[]>; documentChanges?: { textDocument?: { uri: string }; edits?: Edit[] }[] }) {
    if (!result.changes && result.documentChanges) {
      result.changes = {}
      for (const c of result.documentChanges)
        if (c.textDocument && c.edits) result.changes[c.textDocument.uri] = [...(result.changes[c.textDocument.uri] ?? []), ...c.edits]
    }
    const desk = this.workspace as Desk
    let touched = 0
    for (const [uri, edits] of Object.entries(result.changes ?? {})) {
      if (desk.getFile(uri) || !edits.length) continue
      const view = await host.open(pathOf(uri), desk.root)
      if (!view) {
        toast(`Couldn't rename inside ${pathOf(uri).split('/').at(-1)}.`)
        continue
      }
      const { doc } = view.state
      const at = (p: { line: number; character: number }) => Math.min(doc.length, doc.line(Math.min(doc.lines, p.line + 1)).from + p.character)
      view.dispatch({ changes: edits.map(e => ({ from: at(e.range.start), to: at(e.range.end), insert: e.newText })), userEvent: 'rename' })
      delete result.changes![uri]
      touched++
    }
    if (touched) toast(`Also renamed in ${touched} other ${touched === 1 ? 'file' : 'files'}. Save them to keep the change.`)
  }
}

const strip = (html: string) => {
  const page = new DOMParser().parseFromString(html, 'text/html')
  page.querySelectorAll('script, style, iframe, object, embed, img, video, audio, form, link, meta, svg').forEach(e => e.remove())
  for (const e of page.body.querySelectorAll('*'))
    for (const a of [...e.attributes]) {
      if (a.name === 'class') continue
      if (a.name === 'href' && /^https?:/i.test(a.value)) continue
      e.removeAttribute(a.name)
    }
  return page.body.innerHTML
}

const diagnostics = () => {
  const base = serverDiagnostics()
  return {
    clientCapabilities: base.clientCapabilities,
    editorExtension: base.editorExtension,
    notificationHandlers: {
      'textDocument/publishDiagnostics': (client: LSPClient, params: any) => {
        const file = client.workspace.getFile(params.uri) as File | null
        const plugin = file && LSPPlugin.get(file.view)
        if (!file || !plugin) return true
        const { version } = params
        if (version != null && version !== file.version) return true
        const place = (p: any) => plugin.unsyncedChanges.mapPos(plugin.fromPosition(p, plugin.syncedDoc))
        const levels = ['error', 'error', 'warning', 'info', 'hint'] as const
        report(
          file.view,
          pathOf(file.uri),
          'server',
          params.diagnostics.map((d: any) => ({
            from: place(d.range.start),
            to: place(d.range.end),
            severity: levels[d.severity ?? 1] ?? 'info',
            message: typeof d.message === 'string' ? d.message : String(d.message?.value ?? ''),
            source: d.source ? String(d.source) : undefined,
          })),
        )
        return true
      },
    },
  }
}

interface Running {
  client: Client
  close: () => void
  linger?: ReturnType<typeof setTimeout>
}

const running = new Map<string, Promise<Running | null>>()
const failures = new Map<string, number>()

const state = (id: string, value: 'starting' | 'ready' | 'failed' | null) =>
  setIde(w => {
    const { [id]: _, ...rest } = w.servers
    return { servers: value ? { ...rest, [id]: value } : rest }
  })

async function start(key: string, id: string, program: string, spec: ReturnType<typeof serverFor> & {}, root: string): Promise<Running | null> {
  state(id, 'starting')
  try {
    const link = await openServer(program, spec.server.args, root)
    const client = new Client({
      rootUri: uriOf(root),
      initializationOptions: spec.server.options,
      timeout: 15_000,
      sanitizeHTML: strip,
      highlightLanguage: name => LanguageDescription.matchLanguageName(languages, name)?.support?.language ?? null,
      workspace: c => {
        const desk = new Desk(c)
        desk.root = root
        return desk
      },
      extensions: [
        serverCompletion(),
        hoverTooltips(),
        signatureHelp(),
        diagnostics(),
        keymap.of([...renameKeymap, ...jumpToDefinitionKeymap, ...findReferencesKeymap, { key: 'Mod-F12', run: findReferences }]),
      ],
    })
    let stopped = false
    const handlers = new Set<(value: string) => void>()
    link.onLine(raw => {
      const reply = replyTo(raw, root, spec.server.settings)
      if (reply) link.send(reply)
      else handlers.forEach(f => f(raw))
    })
    link.onExit(() => {
      if (stopped) return
      stopped = true
      running.delete(key)
      client.disconnect()
      const count = (failures.get(key) ?? 0) + 1
      failures.set(key, count)
      state(id, 'failed')
      toast(`${spec.extension.name} support stopped. ${count < 3 ? 'It restarts when you open a file.' : 'Turn it off and on in Extensions to try again.'}`)
    })
    client.connect({
      send: message => {
        if (stopped) throw new Error('the language server has stopped')
        for (const m of outgoing(message, root, spec.server.settings)) link.send(m)
      },
      subscribe: f => void handlers.add(f),
      unsubscribe: f => void handlers.delete(f),
    })
    await client.initializing
    if (stopped) return null
    state(id, 'ready')
    return {
      client,
      close: () => {
        stopped = true
        running.delete(key)
        client.disconnect()
        link.close()
        state(id, null)
      },
    }
  } catch (e) {
    running.delete(key)
    failures.set(key, 3)
    state(id, 'failed')
    toast(`Couldn't start ${spec.extension.name} support: ${String((e as Error)?.message ?? e)}`)
    return null
  }
}

export async function serverExtension(path: string, root: string): Promise<{ extension: Extension; client: LSPClient } | null> {
  const spec = serverFor(path)
  if (!spec || !extensionOn(spec.extension.id)) return null
  const found = get().tools[spec.extension.id]
  if (!found) return null
  const program = spec.server.program === spec.extension.program ? found.path : found.path.replace(/[^/]+$/, spec.server.program)
  const key = `${program}\n${root}`
  if ((failures.get(key) ?? 0) >= 3) return null
  let entry = running.get(key)
  if (!entry) {
    entry = start(key, spec.extension.id, program, spec, root)
    running.set(key, entry)
  }
  const ready = await entry
  if (!ready) return null
  clearTimeout(ready.linger)
  return { extension: ready.client.plugin(uriOf(path), spec.language), client: ready.client }
}

export function forgive() {
  failures.clear()
}

export function sweepServers() {
  for (const entry of running.values())
    void entry.then(r => {
      if (!r) return
      clearTimeout(r.linger)
      if (!r.client.workspace.files.length)
        r.linger = setTimeout(() => {
          if (!r.client.workspace.files.length) r.close()
        }, LINGER)
    })
}
