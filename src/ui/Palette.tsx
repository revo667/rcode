import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../bridge.ts'
import { rank } from '../fuzzy.ts'
import type { Hit } from '../model.ts'
import { setIde, toast } from '../store.ts'
import { nameOf, openFile } from '../workbench.ts'
import { Icon } from './bits.tsx'

const close = () => setIde({ palette: null })

function Marked({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query.toLowerCase())
  if (!query || at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  )
}

export function Palette({ root, kind }: { root: string; kind: 'files' | 'text' }) {
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<string[] | null>(null)
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [pick, setPick] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    if (kind === 'files') api.files(root).then(setFiles, e => toast(String(e)))
  }, [kind, root])
  useEffect(() => {
    if (kind !== 'text') return
    if (query.trim().length < 2) return setHits(null)
    let alive = true
    const timer = setTimeout(
      () =>
        api.search(root, query).then(
          found => alive && (setHits(found), setPick(0)),
          e => alive && toast(String(e)),
        ),
      140,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [kind, query, root])

  const names = useMemo(() => (kind === 'files' && files ? rank(files, query) : []), [kind, files, query])
  const count = kind === 'files' ? names.length : (hits?.length ?? 0)
  const choose = (i: number) => {
    const line = kind === 'files' ? undefined : hits![i].line
    openFile(`${root}/${kind === 'files' ? names[i] : hits![i].path}`, root, line)
    close()
  }
  useEffect(() => list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [pick])

  const empty =
    kind === 'files'
      ? files
        ? 'No file matches.'
        : 'Reading the project.'
      : query.trim().length < 2
        ? 'Type at least two letters.'
        : hits
          ? 'Nothing found.'
          : 'Searching.'
  return (
    <div className="palette-back" onPointerDown={e => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label={kind === 'files' ? 'Go to file' : 'Search in project'}>
        <label>
          <Icon name="search" />
          <input
            ref={input}
            value={query}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={kind === 'files' ? 'File name' : 'Text to find in the project'}
            onChange={e => {
              setQuery(e.target.value)
              setPick(0)
            }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') close()
              else if (e.key === 'Enter') {
                e.preventDefault()
                if (pick < count) choose(pick)
              }
              else if (count && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                setPick((pick + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
              }
            }}
          />
          {kind === 'text' && hits && <span className="mute">{hits.length >= 400 ? 'First 400' : hits.length}</span>}
        </label>
        <div className="palette-list" ref={list} role="listbox">
          {kind === 'files'
            ? names.map((p, i) => (
                <button key={p} role="option" aria-selected={i === pick} onPointerMove={() => i !== pick && setPick(i)} onClick={() => choose(i)}>
                  <strong>{nameOf(p)}</strong>
                  <span>{p.slice(0, -nameOf(p).length - 1)}</span>
                </button>
              ))
            : hits?.map((h, i) => (
                <button
                  key={`${h.path}:${h.line}`}
                  role="option"
                  className="hit"
                  aria-selected={i === pick}
                  onPointerMove={() => i !== pick && setPick(i)}
                  onClick={() => choose(i)}
                >
                  <code>
                    <Marked text={h.text.trim().slice(0, 200)} query={query} />
                  </code>
                  <span>
                    {h.path}:{h.line}
                  </span>
                </button>
              ))}
          {!count && <p className="mute">{empty}</p>}
        </div>
      </div>
    </div>
  )
}
