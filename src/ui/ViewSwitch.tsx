import { useStore } from '../store.ts'
import { setView, VIEWS } from '../views.ts'

export function ViewSwitch() {
  const view = useStore(s => s.view)
  const settings = useStore(s => s.settings)
  const agents = useStore(s => s.voice.on || Object.values(s.runtime).some(r => r.running))
  const shells = useStore(s => s.terminals.some(t => t.busy))
  const unsaved = useStore(s => s.ide.tabs.some(t => t.dirty))
  const busy = { ai: agents, terminal: shells, ide: false }
  const note = { ai: 'working in the background', terminal: 'running in the background', ide: 'unsaved files' }
  return (
    <div className="views" role="tablist" aria-label="Mode" style={{ '--at': VIEWS.findIndex(v => v.id === view) } as React.CSSProperties}>
      <i className={settings ? 'plate off' : 'plate'} />
      {VIEWS.map((v, i) => {
        const marked = v.id !== view && (busy[v.id] || (v.id === 'ide' && unsaved))
        return (
          <button
            key={v.id}
            role="tab"
            aria-selected={v.id === view}
            className={v.id === view || !busy[v.id] ? (marked ? 'marked' : '') : 'busy'}
            title={`${v.name} (⌥⌘${i + 1})${marked ? `, ${note[v.id]}` : ''}`}
            onClick={() => setView(v.id)}
          >
            {v.name}
          </button>
        )
      })}
    </div>
  )
}
