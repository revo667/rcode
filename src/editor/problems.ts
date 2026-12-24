import { forEachDiagnostic, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { StateEffect, StateField } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { get, setIde } from '../store.ts'

const put = StateEffect.define<{ source: string; list: Diagnostic[] }>()

export const problemStore = StateField.define<Record<string, Diagnostic[]>>({
  create: () => ({}),
  update(value, tr) {
    let next = value
    if (tr.docChanged)
      next = Object.fromEntries(
        Object.entries(value).map(([source, list]) => [
          source,
          list.map(d => ({ ...d, from: tr.changes.mapPos(d.from, -1), to: tr.changes.mapPos(d.to, 1) })),
        ]),
      )
    for (const e of tr.effects) if (e.is(put)) next = { ...next, [e.value.source]: e.value.list }
    return next
  },
})

export function report(view: EditorView, path: string, source: string, list: Diagnostic[]) {
  const old = view.state.field(problemStore, false)
  if (!old || (!list.length && !old[source]?.length)) return
  const { length } = view.state.doc
  const safe = list.map(d => ({ ...d, from: Math.min(d.from, length), to: Math.min(Math.max(d.from, d.to), length) }))
  view.dispatch({ effects: put.of({ source, list: safe }) })
  const all = Object.values(view.state.field(problemStore)).flat()
  view.dispatch(setDiagnostics(view.state, all.toSorted((a, b) => a.from - b.from)))
  let count = 0
  forEachDiagnostic(view.state, d => void (d.severity === 'error' || d.severity === 'warning' ? count++ : 0))
  if ((get().ide.problems[path] ?? 0) !== count) setIde(w => ({ problems: { ...w.problems, [path]: count } }))
}
