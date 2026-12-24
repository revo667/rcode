import { useMemo, useState } from 'react'
import { api } from '../bridge.ts'
import { release } from '../engine.ts'
import type { TerminalTab, Thread } from '../model.ts'
import { dropThread, get, persist, placeOf, refreshProjects, runtimeOf, set, setDraft, setRuntime, toast, useStore } from '../store.ts'
import { newTerminal, closeTerminal, showTerminal } from '../terminals.ts'
import { go, sweep } from '../views.ts'
import { Glyph, Icon } from './bits.tsx'
import { Explorer } from './Explorer.tsx'

export function invert() {
  sweep(() => {
    const paper = !get().paper
    document.documentElement.toggleAttribute('data-paper', paper)
    set({ paper })
    persist()
  }, 'colors')
}

export function newThread(project?: string) {
  if (project) setDraft({ project })
  set({ active: null, settings: false })
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus())
}

export async function addProject() {
  const path = await api.pickFolder()
  if (!path) return
  try {
    const project = await api.addProject(path)
    await refreshProjects()
    if (get().view === 'ai') return newThread(project.path)
    setDraft({ project: project.path })
    go(project.path)
  } catch (e) {
    toast(String(e))
  }
}

function Row({ thread }: { thread: Thread }) {
  const active = useStore(s => s.active === thread.id)
  const running = useStore(s => runtimeOf(s, thread.id).running)
  const unread = useStore(s => runtimeOf(s, thread.id).unread)
  const waiting = running && thread.items.some(i => i.kind === 'ask' && !i.resolved)
  const [sure, setSure] = useState(false)
  return (
    <div className={`row ${active ? 'on' : ''} ${running ? 'running' : ''}`} onPointerLeave={() => setSure(false)}>
      <button
        className="row-main"
        aria-current={active}
        title={thread.title}
        onClick={() => {
          set({ active: thread.id, settings: false })
          setRuntime(thread.id, { unread: false })
        }}
      >
        <Glyph agent={thread.agent} size={14} />
        <span className="row-title">{thread.title}</span>
        {waiting ? <span className="row-note">approve</span> : unread && <span className="row-note">done</span>}
      </button>
      <button
        className="row-drop"
        aria-label={sure ? 'Confirm delete' : 'Delete chat'}
        onClick={() => {
          if (!sure) return setSure(true)
          release(thread.id)
          dropThread(thread.id)
        }}
      >
        {sure ? 'Delete?' : <Icon name="close" size={12} />}
      </button>
    </div>
  )
}

function Chats() {
  const projects = useStore(s => s.projects)
  const threads = useStore(s => s.threads)
  const active = useStore(s => s.active)
  const target = useStore(s => s.draft.project)
  const groups = useMemo(() => {
    const all = Object.values(threads).sort((a, b) => b.updated - a.updated)
    return projects.map(p => ({ project: p, list: all.filter(t => t.project === p.path) }))
  }, [projects, threads])
  return (
    <>
      <button className="new" onClick={() => newThread()}>
        <Icon name="plus" />
        <span>New chat</span>
        <kbd>⌘N</kbd>
      </button>
      <nav className="projects">
        {groups.map(({ project, list }) => (
          <section key={project.path}>
            <button
              className={`project ${!active && target === project.path ? 'on' : ''}`}
              title={project.path}
              onClick={() => newThread(project.path)}
            >
              <span>{project.name}</span>
              <Icon name="plus" size={13} />
            </button>
            {list.map(t => (
              <Row key={t.id} thread={t} />
            ))}
          </section>
        ))}
      </nav>
    </>
  )
}

function TerminalRow({ terminal, active }: { terminal: TerminalTab; active: boolean }) {
  const [sure, setSure] = useState(false)
  return (
    <div className={`row ${active ? 'on' : ''} ${terminal.busy ? 'running' : ''}`} onPointerLeave={() => setSure(false)}>
      <button className="row-main" aria-current={active} title={terminal.cwd} onClick={() => showTerminal(terminal.id)}>
        <Icon name="terminal" size={14} />
        <span className="row-title">{terminal.name}</span>
      </button>
      <button
        className="row-drop"
        aria-label={sure ? 'Confirm close' : 'Close terminal'}
        onClick={() => (terminal.busy && !sure ? setSure(true) : closeTerminal(terminal.id))}
      >
        {sure ? 'Stop it?' : <Icon name="close" size={12} />}
      </button>
    </div>
  )
}

export function usePlaces(): { path: string; name: string }[] {
  const projects = useStore(s => s.projects)
  const terminals = useStore(s => s.terminals)
  const place = useStore(placeOf)
  return useMemo(() => {
    const extra = [...new Set([place, ...terminals.map(t => t.cwd)])].filter(p => p && !projects.some(x => x.path === p)) as string[]
    return [...projects.map(p => ({ path: p.path, name: p.name })), ...extra.map(path => ({ path, name: path.split('/').at(-1)! }))]
  }, [projects, terminals, place])
}

function Terminals() {
  const terminals = useStore(s => s.terminals)
  const active = useStore(s => s.terminal)
  const place = useStore(placeOf)
  const places = usePlaces()
  return (
    <>
      <button className="new" disabled={!place} onClick={() => newTerminal()}>
        <Icon name="plus" />
        <span>New terminal</span>
        <kbd>⌘N</kbd>
      </button>
      <nav className="projects">
        {places.map(p => (
          <section key={p.path}>
            <button className={`project ${place === p.path ? 'on' : ''}`} title={p.path} onClick={() => newTerminal(p.path)}>
              <span>{p.name}</span>
              <Icon name="plus" size={13} />
            </button>
            {terminals
              .filter(t => t.cwd === p.path)
              .map(t => (
                <TerminalRow key={t.id} terminal={t} active={t.id === active} />
              ))}
          </section>
        ))}
      </nav>
    </>
  )
}

export function Sidebar() {
  const view = useStore(s => s.view)
  return (
    <aside className="sidebar">
      <div className="titlebar" data-tauri-drag-region />
      {view === 'ai' ? <Chats /> : view === 'terminal' ? <Terminals /> : <Explorer />}
      <div className="foot">
        <button className="text-button" onClick={addProject}>
          Add project
        </button>
        <span className="gap" />
        <button
          className="icon-button"
          aria-label="Settings and usage (⌘,)"
          title="Settings and usage (⌘,)"
          onClick={() => set(s => ({ settings: !s.settings }))}
        >
          <Icon name="settings" />
        </button>
        <button className="icon-button" aria-label="Invert colors (⌘⇧L)" title="Invert colors (⌘⇧L)" onClick={invert}>
          <Icon name="invert" />
        </button>
      </div>
    </aside>
  )
}
