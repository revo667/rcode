import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { AGENTS } from './agents/types.ts'
import { pickFiles } from './attach.ts'
import { configure, probe, stop } from './engine.ts'
import { findTools } from './extensions.ts'
import { startPresence } from './presence.ts'
import { get, load, persist, placeOf, refreshGit, runtimeOf, set, setIde, toast, useStore } from './store.ts'
import { closeTerminal, newTerminal, showTerminal } from './terminals.ts'
import { Icon, Lines } from './ui/bits.tsx'
import { Composer, useSelection } from './ui/Composer.tsx'
import { listenForDrops } from './ui/Files.tsx'
import { Intro } from './ui/Intro.tsx'
import { Inspector, toggleInspector } from './ui/Inspector.tsx'
import { Settings, toggleSettings } from './ui/Settings.tsx'
import { addProject, invert, newThread, Sidebar } from './ui/Sidebar.tsx'
import { Transcript } from './ui/Transcript.tsx'
import { Palette } from './ui/Palette.tsx'
import { ViewSwitch } from './ui/ViewSwitch.tsx'
import { checkUpdate } from './updates.ts'
import { setView, VIEWS } from './views.ts'
import { toggleVoice } from './voice.ts'
import { closeTab, openFile, startNaming, stepTab } from './workbench.ts'

const TerminalMode = lazy(() => import('./ui/TerminalMode.tsx'))
const IdeMode = lazy(() => import('./ui/IdeMode.tsx'))

function toggleSidebar() {
  set({ sidebar: !get().sidebar })
  persist()
}

function aiKeys(e: KeyboardEvent, key: string): boolean {
  const { active } = get()
  if (e.shiftKey) return false
  const agent = AGENTS[Number(e.key) - 1]
  if (agent) configure({ agent: agent.id })
  else if (key === 'n') newThread()
  else if (key === 'u') void pickFiles()
  else if (key === '.' && active && runtimeOf(get(), active).running) stop(active)
  else return false
  return true
}

function terminalKeys(e: KeyboardEvent, key: string): boolean {
  const { terminals, terminal } = get()
  const at = terminals.findIndex(t => t.id === terminal)
  if (e.shiftKey) {
    if ((e.code !== 'BracketLeft' && e.code !== 'BracketRight') || terminals.length < 2) return false
    showTerminal(terminals[(at + (e.code === 'BracketLeft' ? -1 : 1) + terminals.length) % terminals.length].id)
  } else if (key === 'n' || key === 't') newTerminal()
  else if (key === 'w') {
    if (!terminal) return false
    if (terminals[at].busy) toast(`${terminals[at].name} is still running. Close it from the list to stop it.`)
    else closeTerminal(terminal)
  } else if (terminals[Number(e.key) - 1]) showTerminal(terminals[Number(e.key) - 1].id)
  else return false
  return true
}

function ideKeys(e: KeyboardEvent, key: string): boolean {
  const s = get()
  const root = placeOf(s)
  if (!root) return false
  const active = s.ide.active[root]
  const near = s.ide.tabs.filter(t => t.root === root)
  const palette = (kind: 'files' | 'text') => setIde(w => ({ palette: w.palette === kind ? null : kind }))
  if (e.shiftKey) {
    if (key === 'f') palette('text')
    else if (key === 'x') setIde(w => ({ page: w.page === 'extensions' ? 'files' : 'extensions' }))
    else if (e.code === 'BracketLeft' || e.code === 'BracketRight') stepTab(root, e.code === 'BracketLeft' ? -1 : 1)
    else return false
  } else if (key === 'p') palette('files')
  else if (key === 'n') startNaming(root, root, 'file')
  else if (key === 's' && active) void import('./editor/docs.ts').then(m => m.save(active))
  else if (key === 'w' && active) {
    if (near.find(t => t.path === active)?.dirty) toast('Save the file first, or discard it from its tab.')
    else closeTab(active)
  } else if (near[Number(e.key) - 1]) openFile(near[Number(e.key) - 1].path, root)
  else return false
  return true
}

function shortcuts(e: KeyboardEvent) {
  if (!e.metaKey || e.ctrlKey || e.defaultPrevented) return
  const key = e.key.toLowerCase()
  if (e.altKey) {
    const view = VIEWS[Number(/^Digit(\d)$/.exec(e.code)?.[1]) - 1]
    if (!view || e.shiftKey) return
    e.preventDefault()
    return setView(view.id)
  }
  const { view, settings } = get()
  if (e.shiftKey && key === 'l') invert()
  else if (e.shiftKey && key === 's' && view === 'ai') toggleVoice()
  else if (!e.shiftKey && e.key === ',') toggleSettings()
  else if (!e.shiftKey && key === 'b') toggleSidebar()
  else if (!e.shiftKey && key === 'j') toggleInspector()
  else if (settings || !{ ai: aiKeys, terminal: terminalKeys, ide: ideKeys }[view](e, key)) return
  e.preventDefault()
}

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 1000)
    return () => clearInterval(t)
  }, [])
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000))
  return <span className="elapsed">{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>
}

function Head({ cwd }: { cwd: string | null }) {
  const ai = useStore(s => s.view === 'ai')
  const thread = useStore(s => (ai && s.active ? s.threads[s.active] : null))
  const running = useStore(s => ai && runtimeOf(s, s.active).running)
  const startedAt = useStore(s => runtimeOf(s, s.active).startedAt)
  const sidebar = useStore(s => s.sidebar)
  const inspector = useStore(s => s.inspector)
  const files = useStore(s => (cwd ? s.git[cwd]?.files.length : 0))
  const { used, size } = thread?.usage ?? {}
  const full = used && size ? Math.round((used / size) * 100) : 0
  return (
    <header className={`titlebar head ${sidebar ? '' : 'inset'}`} data-tauri-drag-region>
      <button className="icon-button" aria-label="Sidebar (⌘B)" title="Sidebar (⌘B)" onClick={toggleSidebar}>
        <Icon name="sidebar" />
      </button>
      <ViewSwitch />
      {thread && (
        <h1 title={thread.cwd} data-tauri-drag-region>
          {thread.title}
        </h1>
      )}
      <span className="gap" data-tauri-drag-region />
      {running && <Elapsed since={startedAt} />}
      {full > 0 && (
        <span className="meter" title={`Context ${full}% full`}>
          <i style={{ width: `${Math.max(4, full)}%` }} />
        </span>
      )}
      {!inspector && cwd && (
        <button className="chip" title="Changes and handoff (⌘J)" onClick={toggleInspector}>
          <span>{files ? `${files} ${files === 1 ? 'change' : 'changes'}` : 'Changes'}</span>
          <Icon name="inspector" />
        </button>
      )}
    </header>
  )
}

function Shell() {
  const thread = useStore(s => (s.active ? s.threads[s.active] : null))
  const running = useStore(s => runtimeOf(s, s.active).running)
  const draftProject = useStore(s => s.draft.project)
  const sidebar = useStore(s => s.sidebar)
  const inspector = useStore(s => s.inspector)
  const message = useStore(s => s.toast)
  const settings = useStore(s => s.settings)
  const detected = useStore(s => s.agents.some(a => a.path))
  const { agent } = useSelection()
  const waiting = !!thread?.items.some(i => i.kind === 'ask' && !i.resolved)
  const view = useStore(s => s.view)
  const cwd = useStore(placeOf)
  const palette = useStore(s => s.ide.palette)

  useEffect(() => {
    addEventListener('keydown', shortcuts)
    return () => removeEventListener('keydown', shortcuts)
  }, [])
  useEffect(() => {
    if (detected && draftProject) void probe(agent).then(() => checkUpdate(agent))
  }, [detected, agent, draftProject])
  useEffect(() => {
    if (!cwd) return
    void refreshGit(cwd)
    const again = () => void refreshGit(cwd)
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [cwd])

  return (
    <div className={`app ${sidebar ? 'with-sidebar' : ''} ${inspector && cwd && !settings ? 'with-inspector' : ''}`}>
      {sidebar && <Sidebar />}
      {settings && <Settings />}
      <main hidden={settings}>
        <Head cwd={cwd} />
        {view === 'terminal' ? (
          <Suspense>
            <TerminalMode cwd={cwd} />
          </Suspense>
        ) : view === 'ide' ? (
          <Suspense>
            <IdeMode root={cwd} />
          </Suspense>
        ) : thread ? (
          <>
            <Transcript thread={thread} />
            <div className={`wire ${running ? 'live' : ''}`}>
              <Lines variant="band" figure={agent} running={running && !waiting} />
            </div>
          </>
        ) : (
          <div className="stage">
            <Lines variant="stage" figure={agent} running={false} />
            {!draftProject && (
              <button className="solid stage-action" onClick={addProject}>
                Choose a project folder
              </button>
            )}
          </div>
        )}
        {view === 'ai' && <Composer />}
      </main>
      {inspector && cwd && !settings && <Inspector cwd={cwd} />}
      {view === 'ide' && palette && cwd && !settings && <Palette key={palette} root={cwd} kind={palette} />}
      <div className="toast" role="status">
        {message && <p>{message}</p>}
      </div>
    </div>
  )
}

type Opening = 'playing' | 'leaving' | 'done'

export function App() {
  const [opening, setOpening] = useState<Opening>(() =>
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 'done' : 'playing',
  )
  const ready = useStore(s => s.ready)
  const intended = useRef<boolean | null>(null)
  if (ready) intended.current ??= get().effects.intro

  useEffect(() => {
    load().catch(e => toast(`Error while opening: ${e}`))
    void listenForDrops()
    startPresence()
    void findTools().catch(() => {})
  }, [])

  if (!ready) return null
  const showing = intended.current ? opening : 'done'
  const intro = showing !== 'done' && (
    <Intro
      onLeave={() => setOpening(o => (o === 'playing' ? 'leaving' : o))}
      onDone={() => setOpening('done')}
    />
  )
  return (
    <>
      {showing !== 'playing' && <Shell />}
      {intro}
    </>
  )
}
