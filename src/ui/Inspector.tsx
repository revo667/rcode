import { useCallback, useEffect, useState } from 'react'
import { api } from '../bridge.ts'
import { send, writeHandoff } from '../engine.ts'
import { HANDOFF_PROMPT, parseHandoffs } from '../handoff.ts'
import type { GitFile, Notes } from '../model.ts'
import { get, persist, refreshGit, runtimeOf, set, toast, useStore } from '../store.ts'
import { setView } from '../views.ts'
import { openFile } from '../workbench.ts'
import { Diff, Icon } from './bits.tsx'

function File({ file, cwd }: { file: GitFile; cwd: string }) {
  const [open, setOpen] = useState(false)
  const [diff, setDiff] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    api
      .diff(cwd, file.path)
      .then(d => alive && setDiff(d))
      .catch(e => alive && setDiff(String(e)))
    return () => void (alive = false)
  }, [open, cwd, file])
  const cut = file.path.lastIndexOf('/') + 1
  return (
    <div className="file">
      <button aria-expanded={open} onClick={() => setOpen(!open)} title={file.path}>
        <span className="file-name">
          <strong>{file.path.slice(cut)}</strong>
          <span>{file.path.slice(0, cut)}</span>
        </span>
        <span className="counts">
          {file.added > 0 && <b>+{file.added}</b>}
          {file.removed > 0 && <span>−{file.removed}</span>}
        </span>
      </button>
      {open && (
        <button
          className="text-button open-file"
          onClick={() => {
            openFile(`${cwd}/${file.path}`, cwd)
            setView('ide')
          }}
        >
          Open in IDE
        </button>
      )}
      {open && diff !== null && (diff ? <Diff text={diff} /> : <p className="mute pad">No text changes to show.</p>)}
    </div>
  )
}

function Changes({ cwd }: { cwd: string }) {
  const status = useStore(s => s.git[cwd])
  useEffect(() => void refreshGit(cwd), [cwd])
  if (!status) return null
  if (!status.repo) return <p className="mute pad">This folder isn't a git repository.</p>
  return (
    <>
      <div className="branch">
        <code>{status.branch || 'no branch'}</code>
        <button className="icon-button" aria-label="Refresh" title="Refresh" onClick={() => refreshGit(cwd)}>
          <Icon name="refresh" size={14} />
        </button>
      </div>
      {status.files.length === 0 && <p className="mute pad">No uncommitted changes.</p>}
      {status.files.map(f => (
        <File key={f.path} file={f} cwd={cwd} />
      ))}
    </>
  )
}

function Handoff({ cwd }: { cwd: string }) {
  const [notes, setNotes] = useState<Notes | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const thread = useStore(s => (s.active && s.threads[s.active]?.cwd === cwd ? s.threads[s.active] : null))
  const running = useStore(s => runtimeOf(s, s.active).running)
  const reload = useCallback(
    () => api.notes(cwd).then(setNotes).catch(e => toast(String(e))),
    [cwd],
  )
  useEffect(() => {
    setEditing(null)
    void reload()
  }, [reload, running])
  if (!notes) return null
  if (!notes.path)
    return (
      <div className="pad stack">
        <p>This project has no revo667.md. Create one and agents share their notes and progress in the same file.</p>
        <button
          className="solid"
          onClick={() =>
            api
              .mark(cwd)
              .then(reload)
              .catch(e => toast(String(e)))
          }
        >
          Create revo667.md
        </button>
      </div>
    )
  if (editing !== null)
    return (
      <div className="editor">
        <textarea aria-label="revo667.md" spellCheck={false} value={editing} onChange={e => setEditing(e.target.value)} />
        <div className="buttons">
          <button
            className="solid"
            onClick={() =>
              api
                .saveNotes(cwd, editing, notes.text)
                .then(() => (toast('revo667.md saved.'), setEditing(null), reload()))
                .catch(e => toast(String(e)))
            }
          >
            Save
          </button>
          <button className="outline" onClick={() => setEditing(null)}>
            Cancel
          </button>
        </div>
      </div>
    )
  const entries = parseHandoffs(notes.text)
  return (
    <>
      <div className="buttons pad">
        {thread && (
          <>
            <button
              className="solid"
              disabled={running}
              title="The agent sums up the work and writes it to the file"
              onClick={() => send(HANDOFF_PROMPT.replace('{agent}', thread.agent))}
            >
              Ask the agent
            </button>
            <button
              className="outline"
              title="Makes a short note from this chat without using an agent. Handy when a quota runs out."
              onClick={() =>
                writeHandoff(thread.id)
                  .then(reload)
                  .catch(e => toast(String(e)))
              }
            >
              Use this chat
            </button>
          </>
        )}
        <button className="outline" onClick={() => setEditing(notes.text)}>
          Edit file
        </button>
      </div>
      {entries.length === 0 && <p className="mute pad">No handoff notes yet.</p>}
      {entries.map(h => (
        <article key={h.branch} className="handoff">
          <h3>{h.branch}</h3>
          <p className="mute">
            {h.agent}, {h.when}
          </p>
          <dl>
            {h.fields.map((f, i) => (
              <div key={i}>
                {f.label && <dt>{f.label}</dt>}
                <dd>{f.text}</dd>
              </div>
            ))}
          </dl>
        </article>
      ))}
    </>
  )
}

export function Inspector({ cwd }: { cwd: string }) {
  const tab = useStore(s => s.inspector)
  const count = useStore(s => s.git[cwd]?.files.length ?? 0)
  const show = (inspector: 'changes' | 'handoff') => {
    set({ inspector })
    persist()
  }
  return (
    <aside className="inspector">
      <div className="titlebar" data-tauri-drag-region>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'changes'} onClick={() => show('changes')}>
            Changes{count > 0 && <span>{count}</span>}
          </button>
          <button role="tab" aria-selected={tab === 'handoff'} onClick={() => show('handoff')}>
            Handoff
          </button>
        </div>
        <button className="icon-button" aria-label="Close panel" onClick={toggleInspector}>
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="inspector-body">{tab === 'changes' ? <Changes cwd={cwd} /> : <Handoff cwd={cwd} />}</div>
    </aside>
  )
}

export function toggleInspector() {
  set({ inspector: get().inspector ? null : 'changes' })
  persist()
}
