import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { lintKeymap } from '@codemirror/lint'
import { formatDocument, LSPPlugin } from '@codemirror/lsp-client'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorSelection, EditorState } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import { api } from '../bridge.ts'
import { formatterFor, serverFor } from '../catalog.ts'
import { extensionOn } from '../extensions.ts'
import { patch } from '../fuzzy.ts'
import type { Unsaved } from '../model.ts'
import { get, onChange, placeOf, refreshGit, setIde, toast } from '../store.ts'
import { inside, nameOf, onMove, openFile, patchTab } from '../workbench.ts'
import { featuresOf } from './features.ts'
import { problemStore, report } from './problems.ts'
import { forgive, serverExtension, setHost, sweepServers } from './servers.ts'
import { themeOf } from './theme.ts'

const KEEP = 800
const AUTOSAVE = 1200
const LINT = 700

const external = Annotation.define<boolean>()

export interface Doc {
  path: string
  root: string
  view: EditorView
  host: HTMLElement
  stamp: string
  saved: string
  dirty: boolean
  language: string
}

const docs = new Map<string, Doc>()
const opening = new Map<string, Promise<Doc>>()
const kept = new Map<string, Unsaved>()
const [theme, language, keys, looks, lsp] = [0, 0, 0, 0, 0].map(() => new Compartment())

const loaded = api
  .unsaved()
  .then(all => {
    for (const [path, u] of Object.entries(all ?? {})) {
      kept.set(path, u)
      patchTab(path, { dirty: true })
    }
  })
  .catch(() => {})

let keepTimer = 0
function keep() {
  clearTimeout(keepTimer)
  keepTimer = window.setTimeout(() => {
    const open = new Set(get().ide.tabs.map(t => t.path))
    const all: Record<string, Unsaved> = {}
    for (const [path, u] of kept) if (open.has(path) && !docs.has(path)) all[path] = u
    for (const d of docs.values()) if (d.dirty) all[d.path] = { root: d.root, text: d.view.state.sliceDoc(), stamp: d.stamp }
    api.saveUnsaved(all).catch(e => toast(`Couldn't keep unsaved text: ${e}`))
  }, KEEP)
}

function mark(doc: Doc, dirty: boolean) {
  if (doc.dirty !== dirty) {
    doc.dirty = dirty
    patchTab(doc.path, { dirty, ...(dirty ? {} : { stale: undefined }) })
  }
  keep()
}

const current = () => {
  const s = get()
  const root = s.view === 'ide' && placeOf(s)
  return root ? (s.ide.active[root] ?? null) : null
}

function showCursor(doc: Doc) {
  const { state } = doc.view
  const { main } = state.selection
  const line = state.doc.lineAt(main.head)
  const unit = state.facet(indentUnit)
  setIde({
    cursor: {
      line: line.number,
      column: main.head - line.from + 1,
      selected: main.to - main.from,
      language: doc.language,
      indent: unit === '\t' ? 'Tabs' : `${unit.length} spaces`,
    },
  })
}

const timers = new WeakMap<Doc, { save?: number; lint?: number }>()
const later = (doc: Doc, what: 'save' | 'lint', ms: number, f: () => void) => {
  const t = timers.get(doc) ?? {}
  timers.set(doc, t)
  clearTimeout(t[what])
  t[what] = window.setTimeout(f, ms)
}

function guessIndent(text: string): string {
  let tabs = 0
  const widths = new Map<number, number>()
  let last = 0
  for (const line of text.slice(0, 40_000).split('\n')) {
    if (line[0] === '\t') tabs++
    const width = /^ */.exec(line)![0].length
    if (line.trim()) {
      const step = Math.abs(width - last)
      if (step > 1 && step <= 8) widths.set(step, (widths.get(step) ?? 0) + 1)
      last = width
    }
  }
  const [best] = [...widths].sort((a, b) => b[1] - a[1])
  return tabs > (best?.[1] ?? 0) ? '\t' : ' '.repeat(best?.[0] ?? 2)
}

async function dress(doc: Doc) {
  const subject = { path: doc.path, root: doc.root, clean: () => !doc.dirty, save: () => void save(doc.path) }
  const made = await featuresOf(extensionOn, subject)
  if (docs.get(doc.path) !== doc) return
  doc.view.dispatch({ effects: [keys.reconfigure(made.keys), looks.reconfigure(made.looks)] })
}

async function serve(doc: Doc) {
  const { path } = doc
  const made = await serverExtension(path, doc.root)
  if (docs.get(path) !== doc) return sweepServers()
  if (!!made === !!LSPPlugin.get(doc.view) && LSPPlugin.get(doc.view)?.client === made?.client) return
  doc.view.dispatch({ effects: lsp.reconfigure(made?.extension ?? []) })
  if (!made) report(doc.view, path, 'server', [])
  sweepServers()
}

async function speak(doc: Doc) {
  const found = LanguageDescription.matchFilename(languages, nameOf(doc.path)) ?? LanguageDescription.matchFilename(languages, `x.${serverFor(doc.path)?.language === 'shellscript' ? 'sh' : ''}`)
  doc.language = found?.name ?? 'Plain text'
  if (current() === doc.path) showCursor(doc)
  if (!found) return
  const support = await found.load().catch(() => null)
  if (support && docs.get(doc.path) === doc) doc.view.dispatch({ effects: language.reconfigure(support) })
}

async function load(path: string, root: string): Promise<Doc> {
  await loaded
  const file = await api.read(path)
  const old = kept.get(path)
  kept.delete(path)
  const text = old?.text ?? file.text
  const { paper, editorPrefs } = get()
  const host = document.createElement('div')
  host.className = 'doc'
  const unit = guessIndent(text)
  const doc = { path, root, host, stamp: old?.stamp ?? file.stamp, saved: file.text, dirty: false, language: '' } as unknown as Doc
  doc.view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc: text,
      extensions: [
        keys.of([]),
        text.includes('\r\n') ? EditorState.lineSeparator.of('\r\n') : [],
        indentUnit.of(unit),
        EditorState.tabSize.of(unit === '\t' ? 4 : unit.length),
        EditorState.allowMultipleSelections.of(true),
        lineNumbers(),
        foldGutter({
          markerDOM: open => {
            const i = document.createElement('span')
            i.className = open ? 'fold open' : 'fold'
            return i
          },
        }),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion({ icons: false }),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        problemStore,
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap, indentWithTab]),
        looks.of([]),
        language.of([]),
        lsp.of([]),
        theme.of(themeOf(editorPrefs.theme, paper, editorPrefs.size)),
        EditorView.updateListener.of(u => {
          if (u.docChanged) {
            tell(doc)
            mark(doc, u.state.doc.length > 400_000 || u.state.sliceDoc() !== doc.saved)
            if (doc.dirty && extensionOn('autosave') && !u.transactions.some(t => t.annotation(external)))
              later(doc, 'save', AUTOSAVE, () => doc.dirty && void save(doc.path, true))
            later(doc, 'lint', LINT, () => void check(doc))
          }
          if ((u.docChanged || u.selectionSet || u.focusChanged) && current() === doc.path) showCursor(doc)
        }),
      ],
    }),
  })
  docs.set(path, doc)
  tell(doc)
  if (old && old.stamp !== file.stamp) patchTab(path, { stale: 'changed' })
  mark(doc, text !== file.text)
  void dress(doc)
  void speak(doc)
  void serve(doc)
  void check(doc)
  return doc
}

export function docOf(path: string, root: string): Promise<Doc> {
  const known = docs.get(path)
  if (known) return Promise.resolve(known)
  let work = opening.get(path)
  if (!work) {
    work = load(path, root).finally(() => opening.delete(path))
    opening.set(path, work)
  }
  return work
}

const readers = new Map<string, { f: (text: string) => void; timer: number }>()

export function onText(path: string, f: (text: string) => void) {
  const reader = { f, timer: 0 }
  readers.set(path, reader)
  const doc = docs.get(path)
  if (doc) f(doc.view.state.doc.toString())
  return () => {
    clearTimeout(reader.timer)
    if (readers.get(path) === reader) readers.delete(path)
  }
}

function tell(doc: Doc) {
  const reader = readers.get(doc.path)
  if (!reader) return
  clearTimeout(reader.timer)
  reader.timer = window.setTimeout(() => reader.f(doc.view.state.doc.toString()), 120)
}

export const loadedDoc = (path: string | null) => (path ? docs.get(path) : undefined)

export function jumpTo(doc: Doc, line: number) {
  const at = doc.view.state.doc.line(Math.max(1, Math.min(line, doc.view.state.doc.lines)))
  doc.view.dispatch({ selection: EditorSelection.cursor(at.from), effects: EditorView.scrollIntoView(at.from, { y: 'center' }) })
  doc.view.focus()
}

function replace(doc: Doc, text: string, outside = false) {
  const change = patch(doc.view.state.doc.toString(), text.replaceAll('\r\n', '\n'))
  if (change) doc.view.dispatch({ changes: change, ...(outside ? { annotations: external.of(true) } : {}) })
}

const firstLine = (text: string) => text.split('\n').find(l => l.trim())?.trim().slice(0, 200) ?? 'unknown error'

async function local(root: string, name: string) {
  const path = `${root}/node_modules/.bin/${name}`
  return (await api.stamp(path).catch(() => null)) ? path : null
}

async function format(doc: Doc) {
  const by = formatterFor(doc.path, extensionOn)
  if (!by) {
    if (!extensionOn('format')) return
    const plugin = LSPPlugin.get(doc.view)
    if (!plugin?.client.serverCapabilities?.documentFormattingProvider) return
    const before = doc.view.state.doc
    formatDocument(doc.view)
    for (let i = 0; i < 25 && doc.view.state.doc === before; i++) await new Promise(r => setTimeout(r, 40))
    return
  }
  const program = (by.id === 'prettier' && (await local(doc.root, 'prettier'))) || get().tools[by.id].path
  const args = by.id === 'ruff' ? ['format', '--stdin-filename', doc.path, '-'] : ['--stdin-filepath', doc.path]
  const before = doc.view.state.doc
  const out = await api.tool(program, args, doc.root, before.toString()).catch(e => ({ code: 1, stdout: '', stderr: String(e) }))
  if (out.code !== 0) return toast(`${by.name} couldn't format this file: ${firstLine(out.stderr)}`)
  if (doc.view.state.doc === before) replace(doc, out.stdout)
}

const saving = new Map<string, Promise<void>>()

export function save(path: string, quiet = false, force = false): Promise<void> {
  const work = (saving.get(path) ?? Promise.resolve()).then(() => write(path, quiet, force))
  saving.set(path, work)
  return work.finally(() => saving.get(path) === work && saving.delete(path))
}

async function write(path: string, quiet: boolean, force: boolean) {
  const doc = docs.get(path)
  if (!doc || (!doc.dirty && !force && quiet)) return
  if (!quiet) await format(doc)
  const text = doc.view.state.sliceDoc()
  try {
    doc.stamp = await api.write(path, text, force ? null : doc.stamp)
    doc.saved = text
    mark(doc, doc.view.state.sliceDoc() !== text)
    patchTab(path, { stale: undefined })
    LSPPlugin.get(doc.view)?.client.notification('textDocument/didSave', { textDocument: { uri: LSPPlugin.get(doc.view)!.uri }, text })
    void refreshGit(doc.root)
    void check(doc)
  } catch (e) {
    if (/changed/.test(String(e))) patchTab(path, { stale: 'changed' })
    else toast(`Couldn't save ${nameOf(path)}: ${e}`)
  }
}

export async function reload(path: string) {
  const doc = docs.get(path)
  if (!doc) return
  try {
    const file = await api.read(path)
    doc.saved = file.text
    doc.stamp = file.stamp
    replace(doc, file.text, true)
    mark(doc, doc.view.state.sliceDoc() !== file.text)
    patchTab(path, { stale: undefined })
  } catch (e) {
    toast(String(e))
  }
}

export async function checkDisk() {
  await Promise.all(
    [...docs.values()].map(async doc => {
      if (saving.has(doc.path)) return
      const stamp = await api.stamp(doc.path).catch(() => doc.stamp)
      if (stamp === doc.stamp || saving.has(doc.path) || docs.get(doc.path) !== doc) return
      if (stamp === null) return patchTab(doc.path, { stale: 'gone' })
      if (doc.dirty) return patchTab(doc.path, { stale: 'changed' })
      await reload(doc.path)
    }),
  )
}

async function check(doc: Doc) {
  const { view, path, root } = doc
  const offset = (line: number, column: number) => {
    const at = view.state.doc.line(Math.max(1, Math.min(line || 1, view.state.doc.lines)))
    return Math.min(at.to, at.from + Math.max(0, (column || 1) - 1))
  }
  const run = async (source: string, program: string, args: string[], read: (json: any) => any[]) => {
    const before = view.state.doc
    const out = await api.tool(program, args, root, before.toString()).catch(() => null)
    if (!out || view.state.doc !== before || docs.get(path) !== doc) return
    try {
      report(view, path, source, read(JSON.parse(out.stdout)))
    } catch {
      report(view, path, source, [])
    }
  }
  if (/\.(js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte)$/i.test(path)) {
    const program = extensionOn('eslint') ? await local(root, 'eslint') : null
    if (program)
      await run('eslint', program, ['--format', 'json', '--stdin', '--stdin-filename', path], json =>
        (json[0]?.messages ?? []).map((m: any) => ({
          from: offset(m.line, m.column),
          to: m.endLine ? offset(m.endLine, m.endColumn) : offset(m.line, m.column + 1),
          severity: m.severity === 2 ? 'error' : 'warning',
          message: m.message,
          source: m.ruleId ?? 'eslint',
        })),
      )
    else report(view, path, 'eslint', [])
  }
  if (/\.pyi?$/i.test(path)) {
    if (extensionOn('ruff'))
      await run('ruff', get().tools.ruff.path, ['check', '--output-format', 'json', '--stdin-filename', path, '-'], json =>
        json.map((m: any) => ({
          from: offset(m.location.row, m.location.column),
          to: offset(m.end_location.row, m.end_location.column),
          severity: 'warning',
          message: m.message,
          source: m.code ?? 'ruff',
        })),
      )
    else report(view, path, 'ruff', [])
  }
}

export function selectionOf(path: string): { path: string; lines?: string } | null {
  const doc = docs.get(path)
  if (!doc) return null
  const { state } = doc.view
  const { from, to, empty } = state.selection.main
  if (empty) return { path }
  const [a, b] = [state.doc.lineAt(from), state.doc.lineAt(to)]
  const code = state.sliceDoc(a.from, b.to)
  const fence = code.includes('```') ? '````' : '```'
  const where = a.number === b.number ? a.number : `${a.number}-${b.number}`
  return { path, lines: `${inside(doc.root, path)}:${where}\n${fence}\n${code}\n${fence}` }
}

setHost({
  view: path => docs.get(path)?.view ?? null,
  open: async (path, root) => {
    const active = get().ide.active[root] ?? null
    if (!docs.has(path)) {
      setIde(w => ({ tabs: w.tabs.some(t => t.path === path) ? w.tabs : [...w.tabs, { path, root, dirty: false }], active: { ...w.active, [root]: active } }))
    }
    return docOf(path, root).then(d => d.view).catch(() => null)
  },
  show: async (path, root) => {
    openFile(path, root)
    return docOf(path, root).then(d => d.view).catch(() => null)
  },
})

onMove((from, to) => {
  const doc = docs.get(from)
  if (!doc) return
  docs.delete(from)
  doc.path = to
  docs.set(to, doc)
  doc.view.dispatch({ effects: lsp.reconfigure([]) })
  void speak(doc)
  void dress(doc)
  void serve(doc)
  keep()
})

let { paper, editorPrefs, extensions, tools, runtime, terminals } = get()

onChange(() => {
  const s = get()
  if (s.paper !== paper || s.editorPrefs !== editorPrefs) {
    ;({ paper, editorPrefs } = s)
    const next = themeOf(editorPrefs.theme, paper, editorPrefs.size)
    for (const d of docs.values()) d.view.dispatch({ effects: theme.reconfigure(next) })
  }
  if (s.extensions !== extensions || s.tools !== tools) {
    ;({ extensions, tools } = s)
    forgive()
    queueMicrotask(() => {
      for (const d of docs.values()) {
        void dress(d)
        void serve(d)
        void check(d)
      }
    })
  }
  if (docs.size) {
    const open = new Set(s.ide.tabs.map(t => t.path))
    for (const [path, doc] of docs)
      if (!open.has(path)) {
        docs.delete(path)
        clearTimeout(timers.get(doc)?.save)
        clearTimeout(timers.get(doc)?.lint)
        doc.view.destroy()
        keep()
        sweepServers()
      }
  }
  const finished = Object.keys(runtime).some(id => runtime[id].running && !s.runtime[id]?.running)
  const quiet = terminals.some(t => t.busy && !s.terminals.find(x => x.id === t.id)?.busy)
  runtime = s.runtime
  terminals = s.terminals
  if (finished || quiet) void checkDisk()
})

addEventListener('focus', () => void checkDisk())
