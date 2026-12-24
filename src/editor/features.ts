import { syntaxTree } from '@codemirror/language'
import { forEachDiagnostic, setDiagnosticsEffect } from '@codemirror/lint'
import { RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, highlightTrailingWhitespace, MatchDecorator, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { api } from '../bridge.ts'
import type { Blame } from '../model.ts'

class Note extends WidgetType {
  private text: string
  private kind: string
  constructor(text: string, kind: string) {
    super()
    this.text = text
    this.kind = kind
  }
  eq(other: Note) {
    return other.text === this.text && other.kind === this.kind
  }
  toDOM() {
    const span = document.createElement('span')
    span.className = `cm-note ${this.kind}`
    span.textContent = this.text
    return span
  }
  ignoreEvent() {
    return true
  }
}

class Swatch extends WidgetType {
  private color: string
  constructor(color: string) {
    super()
    this.color = color
  }
  eq(other: Swatch) {
    return other.color === this.color
  }
  toDOM() {
    const i = document.createElement('i')
    i.className = 'cm-swatch'
    i.style.backgroundColor = this.color
    return i
  }
}

const drawn = (build: (view: EditorView) => DecorationSet, when: (u: ViewUpdate) => boolean): Extension =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = build(view)
      }
      update(u: ViewUpdate) {
        if (when(u)) this.decorations = build(u.view)
      }
    },
    { decorations: v => v.decorations },
  )

const WEIGHT = { error: 3, warning: 2, info: 1, hint: 0 }

const lens = drawn(
  view => {
    const lines = new Map<number, { text: string; kind: keyof typeof WEIGHT }>()
    forEachDiagnostic(view.state, d => {
      if (d.severity === 'hint') return
      const { to } = view.state.doc.lineAt(d.from)
      const old = lines.get(to)
      if (!old || WEIGHT[d.severity] > WEIGHT[old.kind]) lines.set(to, { text: d.message.split('\n')[0].slice(0, 180), kind: d.severity })
    })
    return Decoration.set(
      [...lines].sort((a, b) => a[0] - b[0]).map(([at, l]) => Decoration.widget({ widget: new Note(l.text, l.kind), side: 2 }).range(at)),
    )
  },
  u => u.docChanged || u.transactions.some(t => t.effects.some(e => e.is(setDiagnosticsEffect))),
)

const OPEN = '([{'
const CLOSE = ')]}'
const PAIRS = [0, 1, 2].map(n => Decoration.mark({ class: `cm-pair${n}` }))
const BRACKET_LIMIT = 200_000

const brackets = drawn(
  view => {
    const out = new RangeSetBuilder<Decoration>()
    const { from, to } = view.viewport
    if (to > BRACKET_LIMIT) return out.finish()
    const tree = syntaxTree(view.state)
    const text = view.state.sliceDoc(0, to)
    let depth = 0
    for (let i = 0; i < text.length; i++) {
      const opens = OPEN.includes(text[i])
      if (!opens && !CLOSE.includes(text[i])) continue
      if (/string|comment|regexp|template/i.test(tree.resolveInner(i, 1).name)) continue
      if (!opens) depth = Math.max(0, depth - 1)
      if (i >= from) out.add(i, i + 1, PAIRS[depth % 3])
      if (opens) depth++
    }
    return out.finish()
  },
  u => u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state),
)

const matched = (matcher: MatchDecorator): Extension =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = matcher.createDeco(view)
      }
      update(u: ViewUpdate) {
        this.decorations = matcher.updateDeco(u, this.decorations)
      }
    },
    { decorations: v => v.decorations },
  )

const todo = matched(new MatchDecorator({ regexp: /\b(?:TODO|FIXME|HACK|BUG)\b/g, decoration: Decoration.mark({ class: 'cm-todo' }) }))

const colors = matched(
  new MatchDecorator({
    regexp: /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgb|hsl|oklch|oklab|lab|lch|hwb)a?\([^()\n]{3,60}\)/gi,
    decorate: (add, from, _to, match) => {
      if (CSS.supports('color', match[0])) add(from, from, Decoration.widget({ widget: new Swatch(match[0]), side: 0 }))
    },
  }),
)

export function ago(time: number, now = Date.now()): string {
  const days = Math.floor((now / 1000 - time) / 86400)
  if (days < 1) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 45) return `${days} days ago`
  if (days < 365) return `${Math.round(days / 30.4)} months ago`
  const years = Math.floor(days / 365)
  return years === 1 ? 'a year ago' : `${years} years ago`
}

const setNote = StateEffect.define<{ line: number; blame: Blame } | null>()

const noteField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) value = Decoration.none
    for (const e of tr.effects)
      if (e.is(setNote))
        value =
          e.value && e.value.line <= tr.state.doc.lines
            ? Decoration.set(
                Decoration.widget({
                  widget: new Note(`${e.value.blame.author}, ${ago(e.value.blame.time)}: ${e.value.blame.summary}`, ''),
                  side: 3,
                }).range(tr.state.doc.line(e.value.line).to),
              )
            : Decoration.none
    return value
  },
  provide: f => EditorView.decorations.from(f),
})

const blame = (cwd: string, path: string, clean: () => boolean): Extension => [
  noteField,
  ViewPlugin.fromClass(
    class {
      timer = 0
      line = 0
      update(u: ViewUpdate) {
        const line = u.state.doc.lineAt(u.state.selection.main.head).number
        if (line === this.line && !u.docChanged) return
        this.line = line
        clearTimeout(this.timer)
        this.timer = window.setTimeout(async () => {
          const found = clean() ? await api.blame(cwd, path, line).catch(() => null) : null
          if (this.line === line) u.view.dispatch({ effects: setNote.of(found && { line, blame: found }) })
        }, 450)
      }
      destroy() {
        this.line = -1
        clearTimeout(this.timer)
      }
    },
  ),
]

export interface Subject {
  path: string
  root: string
  clean: () => boolean
  save: () => void
}

export async function featuresOf(on: (id: string) => boolean, subject: Subject): Promise<{ keys: Extension; looks: Extension }> {
  const looks: Extension[] = []
  let keys: Extension = []
  if (on('vim')) {
    const { vim, Vim } = await import('@replit/codemirror-vim')
    Vim.defineEx('write', 'w', () => saveHook?.())
    keys = [vim(), EditorView.domEventHandlers({ focus: () => void (saveHook = subject.save) }), EditorView.updateListener.of(u => void (u.view.hasFocus && (saveHook = subject.save)))]
  } else if (on('emacs')) keys = (await import('@replit/codemirror-emacs')).emacs()
  if (on('wrap')) looks.push(EditorView.lineWrapping)
  if (on('lens')) looks.push(lens)
  if (on('brackets')) looks.push(brackets)
  if (on('colors')) looks.push(colors)
  if (on('todo')) looks.push(todo)
  if (on('spaces')) looks.push(highlightTrailingWhitespace())
  if (on('blame')) looks.push(blame(subject.root, subject.path, subject.clean))
  if (on('guides')) {
    const { indentationMarkers } = await import('@replit/codemirror-indentation-markers')
    looks.push(indentationMarkers({ hideFirstIndent: true, colors: { light: '#dcdcdc', dark: '#2c2c2c', activeLight: '#8a8a8a', activeDark: '#7a7a7a' } }))
  }
  if (on('minimap')) {
    const { showMinimap } = await import('@replit/codemirror-minimap')
    looks.push(showMinimap.compute([], () => ({ create: () => ({ dom: document.createElement('div') }), displayText: 'blocks', showOverlay: 'always' })))
  }
  if (on('emmet') && /\.(html?|css|scss|less|jsx|tsx|vue|svelte|astro|php)$/i.test(subject.path)) {
    const { abbreviationTracker } = await import('@emmetio/codemirror6-plugin')
    looks.push(abbreviationTracker())
  }
  return { keys, looks }
}

let saveHook: (() => void) | null = null
