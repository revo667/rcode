import { useEffect, useState } from 'react'
import { EXTENSIONS, isBuiltIn, type Extension } from '../catalog.ts'
import { addExtension, findTools, isOn, removeExtension, setExtension } from '../extensions.ts'
import { colorsOf, PALETTES } from '../palettes.ts'
import { persist, set, setIde, useStore } from '../store.ts'
import { Icon } from './bits.tsx'

function Item({ e }: { e: Extension }) {
  const on = useStore(s => isOn(e.id, s.extensions, s.tools))
  const found = useStore(s => s.tools[e.id])
  const progress = useStore(s => s.installing[e.id])
  const server = useStore(s => s.ide.servers[e.id])
  const ready = isBuiltIn(e) || !!found
  const state = progress !== undefined ? progress : on && server === 'failed' ? 'Stopped working. Turn it off and on to try again.' : e.about
  return (
    <li className={`extension ${on ? 'on' : ''}`}>
      <span>
        <strong>{e.name}</strong>
        <span title={found?.path}>{state}</span>
      </span>
      {progress !== undefined ? (
        <i className="installing" role="status" aria-label={`Installing ${e.name}`} />
      ) : ready ? (
        <>
          {found?.ours && !on && (
            <button className="text-button" onClick={() => void removeExtension(e)}>
              Uninstall
            </button>
          )}
          <button role="switch" aria-checked={on} aria-label={e.name} className="flip" onClick={() => setExtension(e.id, !on)}>
            <i className="switch" />
          </button>
        </>
      ) : e.install ? (
        <button className="outline" title={`Uses ${e.needs}`} onClick={() => void addExtension(e)}>
          Install
        </button>
      ) : (
        <span className="mute">Needs {e.needs}</span>
      )}
    </li>
  )
}

const GROUPS = [
  { id: 'language', title: 'Languages', about: 'Completions, errors, go to definition and rename. Every language already has colors without these.' },
  { id: 'tool', title: 'Tools', about: '' },
  { id: 'editor', title: 'Editor', about: '' },
] as const

const SAMPLE = [
  ['magenta', 'const '],
  ['foreground', 'a = '],
  ['blue', 'f'],
  ['foreground', '('],
  ['yellow', '3'],
  ['foreground', ', '],
  ['green', "'x'"],
  ['foreground', ')'],
] as const

export function Extensions() {
  const [query, setQuery] = useState('')
  const paper = useStore(s => s.paper)
  const prefs = useStore(s => s.editorPrefs)
  useEffect(() => {
    void findTools()
    const keys = (e: KeyboardEvent) => e.key === 'Escape' && setIde({ page: 'files' })
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  }, [])
  const q = query.trim().toLowerCase()
  const fits = (e: { name: string; about?: string; id: string }) => !q || `${e.name} ${e.about ?? ''} ${e.id}`.toLowerCase().includes(q)
  const themes = PALETTES.filter(p => fits(p) || 'themes'.includes(q))
  const any = EXTENSIONS.some(fits) || themes.length > 0
  return (
    <div className="extensions">
      <div className="extensions-body">
        <label className="search-field">
          <Icon name="search" />
          <input autoFocus value={query} placeholder="Search extensions" spellCheck={false} onChange={e => setQuery(e.target.value)} />
        </label>
        {GROUPS.map(g => {
          const list = EXTENSIONS.filter(e => e.group === g.id && fits(e))
          if (!list.length) return null
          return (
            <section key={g.id}>
              <h2>{g.title}</h2>
              {g.about && <p className="mute">{g.about}</p>}
              <ul>
                {list.map(e => (
                  <Item key={e.id} e={e} />
                ))}
              </ul>
            </section>
          )
        })}
        {themes.length > 0 && (
          <section>
            <h2>Themes</h2>
            <div className="themes" role="radiogroup" aria-label="Editor theme">
              {themes.map(p => {
                const c = colorsOf(p.id, paper)
                return (
                  <button
                    key={p.id}
                    role="radio"
                    aria-checked={prefs.theme === p.id}
                    onClick={() => {
                      set({ editorPrefs: { ...prefs, theme: p.id } })
                      persist()
                    }}
                  >
                    <code style={{ background: c.background, color: c.foreground }}>
                      {SAMPLE.map(([k, text], i) => (
                        <span key={i} style={p.id === 'mono' ? (k === 'magenta' ? { fontWeight: 700 } : k === 'green' ? { color: c.mute } : {}) : { color: c[k] }}>
                          {text}
                        </span>
                      ))}
                    </code>
                    <strong>{p.name}</strong>
                  </button>
                )
              })}
            </div>
          </section>
        )}
        {!any && <p className="mute">No extension matches.</p>}
      </div>
    </div>
  )
}
