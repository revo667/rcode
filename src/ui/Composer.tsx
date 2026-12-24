import { OWN_COMMANDS } from '../commands.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AGENTS, agentMeta, type AgentId } from '../agents/types.ts'
import { attachBlobs, pasted, pickFiles } from '../attach.ts'
import { api } from '../bridge.ts'
import { configure, probe, send, stop } from '../engine.ts'
import { drafts } from '../drafts.ts'
import { namesOf } from '../files.ts'
import { findModel, MODES, type Catalog } from '../model.ts'
import { runtimeOf, set, setDraft, setRuntime, useStore } from '../store.ts'
import { Copy, Glyph, Icon, Popover } from './bits.tsx'
import { startVoice } from '../voice.ts'
import { Tray, useFiles } from './Files.tsx'
import { addProject } from './Sidebar.tsx'
import { VoiceBar } from './VoiceBar.tsx'

const EFFORTS: Record<string, string> = {
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Very high',
  max: 'Max',
}

const EMPTY: Catalog = { models: [], commands: [], at: 0 }

export function useSelection() {
  const thread = useStore(s => (s.active ? s.threads[s.active] : null))
  const draft = useStore(s => s.draft)
  const base = thread ?? draft
  const agent = base.agent
  const catalog = useStore(s => s.catalog[agent]) ?? EMPTY
  const modelId = base.models[agent] ?? catalog.current
  const model = findModel(catalog.models, modelId) ?? catalog.models[0]
  const efforts = model?.efforts ?? []
  const effort = [base.efforts[agent], catalog.effort, 'high'].find(e => e && efforts.includes(e))
  return { thread, agent, mode: base.mode, catalog, model, efforts, effort }
}

function Agents({ selected }: { selected: AgentId }) {
  const infos = useStore(s => s.agents)
  return (
    <div className="agents" role="radiogroup" aria-label="Agent">
      {AGENTS.map((a, i) => {
        const missing = !infos.find(x => x.id === a.id)?.path
        return (
          <button
            key={a.id}
            role="radio"
            aria-checked={a.id === selected}
            aria-label={a.name}
            className={missing ? 'missing' : ''}
            title={`${a.name} (⌘${i + 1})${missing ? ', not installed' : ''}`}
            onClick={() => configure({ agent: a.id })}
          >
            <Glyph agent={a.id} />
            <span className="agent-name">
              <span>{a.name}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function ModelPicker() {
  const { agent, catalog, model } = useSelection()
  const probing = useStore(s => s.probing[agent])
  const updating = useStore(s => s.updates[agent]?.state === 'checking')
  const error = useStore(s => s.probeErrors[agent])
  const main = catalog.models.filter(m => !m.more)
  const more = catalog.models.filter(m => m.more)
  const [all, setAll] = useState(false)
  return (
    <Popover
      label="Model"
      onOpen={() => {
        setAll(!!model?.more)
        void probe(agent)
      }}
      button={
        <>
          <span>{model?.name ?? (probing ? 'Loading models' : 'Model')}</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {close => (
        <>
          <div className="menu" role="listbox" aria-label="Models">
            {[...main, ...(all ? more : [])].map(m => (
              <button
                key={m.id}
                role="option"
                aria-selected={m.id === model?.id}
                onClick={() => {
                  configure({ model: m.id })
                  close()
                }}
              >
                <strong>{m.name}</strong>
                {m.description && <span>{m.description}</span>}
              </button>
            ))}
            {!catalog.models.length && (
              <p className="mute">{probing ? 'Loading models from the agent.' : (error ?? "Couldn't load the model list.")}</p>
            )}
          </div>
          <div className="menu-foot">
            {more.length > 0 && !all && (
              <button className="text-button" onClick={() => setAll(true)}>
                {more.length} more {more.length === 1 ? 'model' : 'models'}
              </button>
            )}
            <button className="text-button" disabled={probing || updating} onClick={() => probe(agent, true)}>
              {updating ? 'Checking for an update' : probing ? 'Refreshing' : 'Refresh list'}
            </button>
          </div>
        </>
      )}
    </Popover>
  )
}

function Effort() {
  const { efforts, effort } = useSelection()
  if (efforts.length < 2) return null
  const at = efforts.indexOf(effort ?? '')
  return (
    <div className="effort" role="radiogroup" aria-label="Thinking level" title="Thinking level">
      {efforts.map((e, i) => (
        <button
          key={e}
          role="radio"
          aria-checked={i === at}
          aria-label={EFFORTS[e] ?? e}
          title={EFFORTS[e] ?? e}
          className={i <= at ? 'full' : ''}
          onClick={() => configure({ effort: e })}
        >
          <i style={{ height: 5 + (11 * (i + 1)) / efforts.length }} />
        </button>
      ))}
      <span>{EFFORTS[effort ?? ''] ?? effort}</span>
    </div>
  )
}

function ModePicker() {
  const { mode } = useSelection()
  const current = MODES.find(m => m.id === mode)!
  return (
    <Popover
      label="Permission level"
      button={
        <>
          <span>{current.name}</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {close => (
        <div className="menu" role="listbox" aria-label="Permission level">
          {MODES.map(m => (
            <button
              key={m.id}
              role="option"
              aria-selected={m.id === mode}
              onClick={() => {
                configure({ mode: m.id })
                close()
              }}
            >
              <strong>{m.name}</strong>
              <span>{m.hint}</span>
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}

function Where() {
  const draft = useStore(s => s.draft)
  const projects = useStore(s => s.projects)
  const project = projects.find(p => p.path === draft.project)
  return (
    <div className="where">
      <Popover
        label="Project"
        button={
          <>
            <Icon name="folder" size={14} />
            <span>{project?.name ?? 'Choose project'}</span>
            <Icon name="down" size={12} />
          </>
        }
      >
        {close => (
          <>
            <div className="menu" role="listbox" aria-label="Projects">
              {projects.map(p => (
                <button
                  key={p.path}
                  role="option"
                  aria-selected={p.path === draft.project}
                  onClick={() => {
                    setDraft({ project: p.path })
                    close()
                  }}
                >
                  <strong>{p.name}</strong>
                  <span>{p.path.replace(/^\/Users\/[^/]+/, '~')}</span>
                </button>
              ))}
            </div>
            <div className="menu-foot">
              <button className="text-button" onClick={() => (close(), void addProject())}>
                Add folder
              </button>
            </div>
          </>
        )}
      </Popover>
      {project?.git && (
        <button
          className="chip"
          role="switch"
          aria-checked={draft.worktree}
          title="Opens a separate copy for this task under .revo667/worktrees"
          onClick={() => setDraft({ worktree: !draft.worktree })}
        >
          <i className="switch" />
          <span>Separate worktree</span>
        </button>
      )}
    </div>
  )
}

export function Composer() {
  const { thread, agent, catalog } = useSelection()
  const key = thread?.id ?? 'new'
  const [text, setText] = useState(drafts.get(key) ?? '')
  const [pick, setPick] = useState(0)
  const [hidden, setHidden] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const running = useStore(s => runtimeOf(s, thread?.id ?? null).running)
  const queue = useStore(s => runtimeOf(s, thread?.id ?? null).queue)
  const info = useStore(s => s.agents.find(a => a.id === agent))
  const ready = useStore(s => s.ready)
  const project = useStore(s => s.draft.project)
  const missing = ready && info && !info.path
  const talking = useStore(s => s.voice.on)
  const waiting = !!thread?.items.some(i => i.kind === 'ask' && !i.resolved)
  const meta = agentMeta(agent)
  const { files, busy } = useFiles(key)
  const dropping = useStore(s => s.dropping)
  const full = !!text.trim() || files.length > 0
  const blocked = !full || busy || !!missing || (!thread && !project)

  useEffect(() => {
    setText(drafts.get(key) ?? '')
    box.current?.focus()
  }, [key, talking])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = '0'
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`
  }, [text])

  const change = (value: string) => {
    drafts.set(key, value)
    setText(value)
    setPick(0)
    setHidden(false)
  }

  const slash = /^\/(\S*)$/.exec(text)?.[1]
  const matches = useMemo(() => {
    if (slash === undefined) return []
    const q = slash.toLowerCase()
    const own = OWN_COMMANDS[agent] ?? []
    return [...own, ...catalog.commands.filter(c => !own.some(o => o.name === c.name))]
      .filter(c => c.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.name.startsWith(q || '667')) - Number(a.name.startsWith(q || '667')))
      .slice(0, 7)
  }, [slash, catalog.commands, agent])
  const menu = matches.length > 0 && !hidden

  const submit = () => {
    if (blocked) return
    const value = text
    change('')
    send(value).catch(() => change(value))
  }

  const keys = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (menu) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        return setPick((pick + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && slash !== matches[pick].name)) {
        e.preventDefault()
        return change(`/${matches[pick].name} `)
      }
      if (e.key === 'Escape') return setHidden(true)
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="composer">
      {queue.length > 0 && thread && (
        <ul className="queue" aria-label="Queued messages">
          {queue.map((q, i) => (
            <li key={i}>
              <span>{q.text || namesOf(q.files)}</span>
              {q.text && q.files.length > 0 && <strong>{q.files.length} {q.files.length === 1 ? 'file' : 'files'}</strong>}
              <button
                className="icon-button"
                aria-label="Remove from queue"
                onClick={() => setRuntime(thread.id, { queue: queue.filter((_, x) => x !== i) })}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!thread && <Where />}
      <div className={dropping ? 'field dropping' : 'field'}>
        {dropping && <p className="drop-here">Drop to attach</p>}
        {menu && (
          <div className="popover start slash">
            <div className="menu" role="listbox" aria-label="Commands">
              {matches.map((c, i) => (
                <button
                  key={c.name}
                  role="option"
                  aria-selected={i === pick}
                  onPointerEnter={() => setPick(i)}
                  onPointerDown={e => {
                    e.preventDefault()
                    change(`/${c.name} `)
                  }}
                >
                  <strong>/{c.name}</strong>
                  <span>{c.description}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!missing && <Tray slot={key} />}
        {missing ? (
          <div className="missing-agent">
            <p>{meta.name} isn't installed on this Mac. Install it with this command, then check again.</p>
            <Copy text={meta.install} />
            <Recheck />
          </div>
        ) : talking ? (
          <VoiceBar agent={agent} running={running} waiting={waiting} />
        ) : (
          <textarea
            ref={box}
            rows={1}
            value={text}
            aria-label="Message"
            placeholder={running ? 'Queue a message' : thread ? 'Reply' : `What should ${meta.name} do?`}
            onChange={e => change(e.target.value)}
            onKeyDown={keys}
            onPaste={e => {
              const blobs = pasted(e.clipboardData)
              if (!blobs.length) return
              e.preventDefault()
              attachBlobs(blobs)
            }}
          />
        )}
        <div className="controls">
          <Agents selected={agent} />
          {!missing && (
            <>
              <ModelPicker />
              <Effort />
              <ModePicker />
            </>
          )}
          <span className="gap" />
          {!missing && (
            <button className="icon-button tool-button" aria-label="Attach files (⌘U)" title="Attach files (⌘U)" onClick={() => void pickFiles()}>
              <Icon name="clip" size={18} />
            </button>
          )}
          {!missing && !talking && (
            <button
              className="icon-button tool-button"
              aria-label="Talk (⌘⇧S)"
              title="Talk (⌘⇧S)"
              disabled={!thread && !project}
              onClick={startVoice}
            >
              <Icon name="mic" size={18} />
            </button>
          )}
          {running && thread && !full ? (
            <button className="go" aria-label="Stop (⌘.)" title="Stop (⌘.)" onClick={() => stop(thread.id)}>
              <Icon name="stop" />
            </button>
          ) : (
            <button
              className="go"
              aria-label={running ? 'Add to queue' : 'Send'}
              disabled={blocked}
              onClick={submit}
            >
              <Icon name="up" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Recheck() {
  return (
    <button
      className="text-button"
      onClick={() => api.agents().then(agents => set({ agents }))}
    >
      Check again
    </button>
  )
}
