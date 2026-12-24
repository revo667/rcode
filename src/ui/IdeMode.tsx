import { openLintPanel } from '@codemirror/lint'
import { useEffect, useRef, useState } from 'react'
import { askAbout } from '../ask.ts'
import { api } from '../bridge.ts'
import { serverFor } from '../catalog.ts'
import { checkDisk, docOf, jumpTo, loadedDoc, onText, reload, save, selectionOf, type Doc } from '../editor/docs.ts'
import { addExtension, isOn } from '../extensions.ts'
import { pictureType } from '../files.ts'
import type { FileTab } from '../model.ts'
import { setIde, useStore } from '../store.ts'
import { closeTab, inside, nameOf, openFile } from '../workbench.ts'
import { Icon, Lines } from './bits.tsx'
import { Extensions } from './Extensions.tsx'
import { Markdown } from './Markdown.tsx'

function Tab({ tab, active }: { tab: FileTab; active: boolean }) {
  const [sure, setSure] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const problems = useStore(s => s.ide.problems[tab.path])
  useEffect(() => {
    if (active) box.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])
  return (
    <div
      ref={box}
      className={`tab ${active ? 'on' : ''} ${tab.dirty ? 'dirty' : ''}`}
      onPointerLeave={() => setSure(false)}
      onAuxClick={e => e.button === 1 && (tab.dirty ? setSure(true) : closeTab(tab.path))}
    >
      <button role="tab" aria-selected={active} title={inside(tab.root, tab.path)} onClick={() => openFile(tab.path, tab.root)}>
        {nameOf(tab.path)}
        {!!problems && <sup>{problems}</sup>}
      </button>
      <button
        className="tab-close"
        aria-label={sure ? 'Discard changes and close' : `Close ${nameOf(tab.path)}`}
        onClick={() => (tab.dirty && !sure ? setSure(true) : closeTab(tab.path))}
      >
        {sure ? 'Discard?' : <Icon name="close" size={10} />}
      </button>
    </div>
  )
}

function Picture({ path }: { path: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let alive = true
    const mime = /\.svg$/i.test(path) ? 'image/svg+xml' : pictureType(path)?.mime
    api.fileRead(path).then(data => alive && setUrl(`data:${mime};base64,${data}`), () => {})
    return () => void (alive = false)
  }, [path])
  return <div className="picture-view">{url && <img src={url} alt={nameOf(path)} />}</div>
}

function Stale({ tab }: { tab: FileTab }) {
  if (!tab.stale) return null
  return (
    <div className="stale" role="alert">
      <p>{tab.stale === 'gone' ? 'This file was deleted on disk.' : 'This file changed on disk while you were editing it.'}</p>
      {tab.stale === 'changed' && (
        <button className="outline" onClick={() => void reload(tab.path)}>
          Reload from disk
        </button>
      )}
      <button className="outline" onClick={() => void save(tab.path, true, true)}>
        {tab.stale === 'gone' ? 'Save it again' : 'Keep my version'}
      </button>
    </div>
  )
}

function Editor({ tab }: { tab: FileTab }) {
  const box = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [error, setError] = useState('')
  const jump = useStore(s => s.ide.jump)
  const { path, root } = tab
  useEffect(() => {
    let alive = true
    setError('')
    docOf(path, root).then(
      d => {
        if (!alive) return
        box.current!.replaceChildren(d.host)
        setDoc(d)
        d.view.requestMeasure()
        d.view.focus()
        d.view.dispatch({ selection: d.view.state.selection })
      },
      e => alive && setError(String(e)),
    )
    return () => void (alive = false)
  }, [path, root])
  useEffect(() => {
    if (!jump || jump.path !== path || doc?.path !== path) return
    jumpTo(doc, jump.line)
    setIde({ jump: null })
  }, [jump, doc, path])
  if (error)
    return (
      <div className="unreadable">
        <p>{error}</p>
      </div>
    )
  return <div className="editor-box" ref={box} />
}

function Preview({ path }: { path: string }) {
  const [text, setText] = useState('')
  useEffect(() => {
    return onText(path, setText)
  }, [path])
  return (
    <div className="preview">
      <Markdown text={text} />
    </div>
  )
}

function Status({ root, tab }: { root: string; tab: FileTab | undefined }) {
  const cursor = useStore(s => s.ide.cursor)
  const branch = useStore(s => s.git[root]?.branch)
  const problems = useStore(s => (tab ? (s.ide.problems[tab.path] ?? 0) : 0))
  const spec = tab && serverFor(tab.path)
  const helper = useStore(s => spec && (isOn(spec.extension.id, s.extensions, s.tools) ? s.ide.servers[spec.extension.id] : 'off'))
  const installing = useStore(s => !!spec && s.installing[spec.extension.id] !== undefined)
  return (
    <footer className="status">
      {branch && <strong>{branch}</strong>}
      {tab && <span className="status-path">{inside(root, tab.path)}</span>}
      <span className="gap" />
      {spec && helper === 'off' && (
        <button className="text-button" disabled={installing} onClick={() => void addExtension(spec.extension)}>
          {installing ? `Adding ${spec.extension.name}` : `Add ${spec.extension.name} support`}
        </button>
      )}
      {helper === 'starting' && <span>Starting {spec!.extension.name}</span>}
      {problems > 0 && (
        <button
          className="text-button"
          onClick={() => {
            const view = loadedDoc(tab!.path)?.view
            if (view) openLintPanel(view)
          }}
        >
          {problems} {problems === 1 ? 'problem' : 'problems'}
        </button>
      )}
      {tab && cursor && (
        <>
          <span className="numbers">
            Ln {cursor.line}, Col {cursor.column}
            {cursor.selected > 0 && ` (${cursor.selected} selected)`}
          </span>
          <span>{cursor.indent}</span>
          <span>{cursor.language}</span>
        </>
      )}
      {tab && (
        <button className="text-button" title="Sends this file, or the selected lines, to a chat" onClick={() => askAbout(root, selectionOf(tab.path) ?? { path: tab.path })}>
          Ask AI
        </button>
      )}
    </footer>
  )
}

export default function IdeMode({ root }: { root: string | null }) {
  const tabs = useStore(s => s.ide.tabs)
  const active = useStore(s => (root ? s.ide.active[root] : null))
  const page = useStore(s => s.ide.page)
  const preview = useStore(s => isOn('preview', s.extensions, s.tools))
  const near = tabs.filter(t => t.root === root)
  const tab = near.find(t => t.path === active)
  const picture = !!tab && (!!pictureType(tab.path) || /\.svg$/i.test(tab.path))
  useEffect(() => void checkDisk(), [])
  if (page === 'extensions') return <Extensions />
  return (
    <div className="ide">
      {near.length > 0 && (
        <div className="file-tabs" role="tablist" aria-label="Open files">
          {near.map(t => (
            <Tab key={t.path} tab={t} active={t === tab} />
          ))}
        </div>
      )}
      {tab ? (
        <>
          <Stale tab={tab} />
          <div className="ide-body">
            {picture ? <Picture path={tab.path} /> : <Editor tab={tab} />}
            {preview && /\.(md|markdown|mdx)$/i.test(tab.path) && <Preview path={tab.path} />}
          </div>
        </>
      ) : (
        <div className="stage">
          <Lines variant="stage" figure="ide" running={false} />
          {root && (
            <button className="solid stage-action" onClick={() => setIde({ palette: 'files' })}>
              Go to file
            </button>
          )}
        </div>
      )}
      {root && <Status root={root} tab={tab} />}
    </div>
  )
}
