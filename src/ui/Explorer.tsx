import { useEffect, useMemo, useRef, useState } from 'react'
import { askAbout } from '../ask.ts'
import type { Entry } from '../model.ts'
import { get, placeOf, refreshGit, setIde, useStore, type Workbench } from '../store.ts'
import { newTerminal } from '../terminals.ts'
import { go, setView } from '../views.ts'
import { finishNaming, inside, nameOf, openFile, parentOf, refreshTree, startNaming, toggleDir, trash } from '../workbench.ts'
import { Icon } from './bits.tsx'
import { usePlaces } from './Sidebar.tsx'

type Line = { entry: Entry; depth: number } | { naming: true; folder: boolean; depth: number }

function flatten(root: string, w: Workbench): Line[] {
  const out: Line[] = []
  const open = new Set(w.expanded[root] ?? [])
  const walk = (dir: string, depth: number) => {
    if (w.naming && w.naming.kind !== 'rename' && w.naming.at === dir) out.push({ naming: true, folder: w.naming.kind === 'folder', depth })
    for (const entry of w.dirs[dir] ?? []) {
      out.push({ entry, depth })
      if (entry.folder && open.has(entry.path)) walk(entry.path, depth + 1)
    }
  }
  walk(root, 0)
  return out
}

function NameField({ root, value, folder, depth }: { root: string; value: string; folder: boolean; depth: number }) {
  const box = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    const el = box.current!
    el.focus()
    const dot = value.lastIndexOf('.')
    el.setSelectionRange(0, dot > 0 && !folder ? dot : value.length)
    el.scrollIntoView({ block: 'nearest' })
  }, [])
  const finish = (name: string) => {
    if (done.current) return
    done.current = true
    void finishNaming(root, name)
  }
  return (
    <div className="leaf naming" style={{ '--depth': depth } as React.CSSProperties}>
      <Icon name={folder ? 'folder' : 'file'} size={14} />
      <input
        ref={box}
        aria-label={folder ? 'Folder name' : 'File name'}
        defaultValue={value}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onBlur={e => finish(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            finish(e.currentTarget.value)
          }
          if (e.key === 'Escape') finish('')
        }}
      />
    </div>
  )
}

interface Spot {
  x: number
  y: number
  path: string
  folder: boolean
}

function Actions({ spot, root, close }: { spot: Spot; root: string; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: spot.x, top: spot.y })
  const [sure, setSure] = useState(false)
  useEffect(() => {
    const r = box.current!.getBoundingClientRect()
    setAt({ left: Math.min(spot.x, innerWidth - r.width - 8), top: Math.min(spot.y, innerHeight - r.height - 8) })
    box.current!.querySelector('button')?.focus()
    const outside = (e: Event) => !box.current?.contains(e.target as Node) && close()
    addEventListener('pointerdown', outside)
    addEventListener('blur', close)
    return () => {
      removeEventListener('pointerdown', outside)
      removeEventListener('blur', close)
    }
  }, [])
  const dir = spot.folder ? spot.path : parentOf(spot.path)
  const own = spot.path === root
  const items: [string, () => void][] = [
    ['New file', () => startNaming(root, dir, 'file')],
    ['New folder', () => startNaming(root, dir, 'folder')],
    ...(own ? [] : ([['Rename', () => startNaming(root, spot.path, 'rename')]] as [string, () => void][])),
    ['Ask AI about it', () => askAbout(root, { path: spot.path })],
    [
      'Open terminal here',
      () => {
        newTerminal(dir)
        setView('terminal')
      },
    ],
    ['Copy path', () => void navigator.clipboard.writeText(spot.path)],
  ]
  return (
    <div
      ref={box}
      className="popover actions"
      style={at}
      role="menu"
      onKeyDown={e => {
        if (e.key === 'Escape') close()
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const all = [...box.current!.querySelectorAll('button')]
        const i = all.indexOf(document.activeElement as HTMLButtonElement)
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus()
      }}
    >
      <div className="menu">
        {items.map(([label, run]) => (
          <button key={label} role="menuitem" onClick={() => (close(), run())}>
            {label}
          </button>
        ))}
        {!own && (
          <button role="menuitem" onClick={() => (sure ? (close(), void trash(root, spot.path)) : setSure(true))}>
            {sure ? `Move ${nameOf(spot.path)} to the Trash?` : 'Move to Trash'}
          </button>
        )}
      </div>
    </div>
  )
}

function Tree({ root, onMenu }: { root: string; onMenu: (spot: Spot) => void }) {
  const ide = useStore(s => s.ide)
  const git = useStore(s => s.git[root])
  const { dirs, expanded, naming } = ide
  const lines = useMemo(() => flatten(root, ide), [root, dirs, expanded, naming])
  const active = ide.active[root]
  const marks = useMemo(() => {
    const out = new Map<string, string>()
    for (const f of git?.files ?? []) {
      const path = `${root}/${f.path}`
      out.set(path, f.status.trim() === '??' ? 'new' : 'edited')
      for (let p = parentOf(path); p.length > root.length; p = parentOf(p)) out.set(p, 'edited')
    }
    return out
  }, [git, root])
  useEffect(() => {
    refreshTree(root)
    const again = () => refreshTree(root)
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [root])
  useEffect(() => {
    if (get().ide.dirs[root]) refreshTree(root)
  }, [git])
  useEffect(() => {
    if (!active) return
    for (let p = parentOf(active); p.length > root.length; p = parentOf(p)) toggleDir(root, p, true)
    requestAnimationFrame(() => document.querySelector('.leaf.on')?.scrollIntoView({ block: 'nearest' }))
  }, [active])
  return (
    <div className="tree" role="tree" aria-label="Files">
      {lines.map(line => {
        if ('naming' in line) return <NameField key="naming" root={root} value="" folder={line.folder} depth={line.depth} />
        const { entry, depth } = line
        if (naming?.kind === 'rename' && naming.at === entry.path)
          return <NameField key={entry.path} root={root} value={entry.name} folder={entry.folder} depth={depth} />
        const open = entry.folder && expanded[root]?.includes(entry.path)
        const mark = marks.get(entry.path)
        return (
          <button
            key={entry.path}
            role="treeitem"
            aria-expanded={entry.folder ? !!open : undefined}
            aria-selected={entry.path === active}
            className={`leaf ${entry.path === active ? 'on' : ''} ${mark ?? ''}`}
            style={{ '--depth': depth } as React.CSSProperties}
            title={mark ? `${inside(root, entry.path)}, ${mark}` : inside(root, entry.path)}
            onClick={() => (entry.folder ? toggleDir(root, entry.path) : openFile(entry.path, root))}
            onContextMenu={e => {
              e.preventDefault()
              onMenu({ x: e.clientX, y: e.clientY, path: entry.path, folder: entry.folder })
            }}
          >
            {entry.folder ? <Icon name={open ? 'down' : 'right'} size={12} /> : <i className="dot" />}
            <span>{entry.name}</span>
          </button>
        )
      })}
    </div>
  )
}

export function Explorer() {
  const root = useStore(placeOf)
  const page = useStore(s => s.ide.page)
  const places = usePlaces()
  const [spot, setSpot] = useState<Spot | null>(null)
  useEffect(() => {
    if (root) void refreshGit(root)
  }, [root])
  return (
    <>
      <button className="new" disabled={!root} onClick={() => setIde({ palette: 'files' })}>
        <Icon name="search" />
        <span>Go to file</span>
        <kbd>⌘P</kbd>
      </button>
      <button
        className={`new quiet ${page === 'extensions' ? 'on' : ''}`}
        aria-pressed={page === 'extensions'}
        onClick={() => setIde({ page: page === 'extensions' ? 'files' : 'extensions' })}
      >
        <Icon name="blocks" />
        <span>Extensions</span>
        <kbd>⇧⌘X</kbd>
      </button>
      <nav className="projects">
        {places.map(p => (
          <section key={p.path}>
            <div
              className={`project ${p.path === root ? 'on' : ''}`}
              onContextMenu={e => {
                e.preventDefault()
                go(p.path)
                setSpot({ x: e.clientX, y: e.clientY, path: p.path, folder: true })
              }}
            >
              <button title={p.path} aria-expanded={p.path === root} onClick={() => (go(p.path), setIde({ page: 'files' }))}>
                <span>{p.name}</span>
              </button>
              {p.path === root && (
                <>
                  <button className="icon-button" aria-label="New file" title="New file (⌘N)" onClick={() => startNaming(p.path, p.path, 'file')}>
                    <Icon name="filePlus" size={14} />
                  </button>
                  <button className="icon-button" aria-label="New folder" title="New folder" onClick={() => startNaming(p.path, p.path, 'folder')}>
                    <Icon name="folderPlus" size={14} />
                  </button>
                </>
              )}
            </div>
            {p.path === root && <Tree root={root} onMenu={setSpot} />}
          </section>
        ))}
      </nav>
      {spot && root && <Actions key={`${spot.x},${spot.y}`} spot={spot} root={root} close={() => setSpot(null)} />}
    </>
  )
}

