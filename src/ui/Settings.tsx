import type { Presence } from '../activity.ts'
import { useEffect } from 'react'
import { AGENTS, type AgentId } from '../agents/types.ts'
import { colorsOf, PALETTES } from '../palettes.ts'
import { fontStack, installedFonts, SHELLS, TERMINAL_PREFS, type TerminalPrefs } from '../prefs.ts'
import { loadUsage, persist, set, setIde, useStore, type Effects } from '../store.ts'
import { checkUpdate } from '../updates.ts'
import { resetsIn, type Limit } from '../usage.ts'
import { setView } from '../views.ts'
import { loadVoices, tryVoice, tuneVoice } from '../voice.ts'
import { Glyph, Icon } from './bits.tsx'
import { invert } from './Sidebar.tsx'
import { ViewSwitch } from './ViewSwitch.tsx'

export const toggleSettings = () => set(s => ({ settings: !s.settings }))

function Gauge({ limit }: { limit: Limit }) {
  const percent = Math.round(limit.used * 100)
  return (
    <div className="gauge">
      <span>{limit.label}</span>
      <strong>{percent}%</strong>
      <div
        className="gauge-lines"
        role="meter"
        aria-label={`${limit.label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <i style={{ width: `${limit.used * 100}%` }} />
      </div>
      <p className="mute">
        {[limit.note, limit.resets ? resetsIn(limit.resets) : limit.used ? null : 'Not used yet'].filter(Boolean).join(', ')}
      </p>
    </div>
  )
}

function AgentUsageBlock({ agent }: { agent: AgentId }) {
  const meta = AGENTS.find(a => a.id === agent)!
  const installed = useStore(s => !!s.agents.find(a => a.id === agent)?.path)
  const entry = useStore(s => s.usage[agent])
  const sent = useStore(s =>
    Object.values(s.threads).reduce((n, t) => n + t.items.filter(i => i.kind === 'user' && i.agent === agent).length, 0),
  )
  useEffect(() => {
    if (installed) void loadUsage(agent)
  }, [installed, agent])
  const limits = entry?.data?.limits ?? []
  return (
    <section className={`usage ${entry?.loading ? 'loading' : ''}`} aria-busy={!!entry?.loading}>
      <header>
        <Glyph agent={agent} size={18} />
        <h3>{meta.name}</h3>
        {entry?.data?.plan && <span className="mute">{entry.data.plan[0].toUpperCase() + entry.data.plan.slice(1)} plan</span>}
        <span className="gap" />
        {sent > 0 && <span className="mute">{sent} {sent === 1 ? 'message' : 'messages'} from rcode</span>}
      </header>
      {!installed ? (
        <p className="mute">Not installed on this Mac.</p>
      ) : limits.length ? (
        <div className="gauges">
          {limits.map(l => (
            <Gauge key={l.label} limit={l} />
          ))}
        </div>
      ) : entry?.error ? null : entry?.data ? (
        <p className="mute">This account reports no limits.</p>
      ) : (
        <div className="gauge-lines empty" />
      )}
      {installed && entry?.error && <p>{entry.error}</p>}
    </section>
  )
}

const EFFECTS: [keyof Effects, string, string][] = [
  ['intro', 'Opening animation', 'The RISE video drawn in dots'],
  ['rain', 'Chat rain', 'Falls faster while an agent works'],
  ['dust', 'Text from dots', 'New words assemble as the agent writes'],
]

function Toggle({ on, label, hint, onChange }: { on: boolean; label: string; hint: string; onChange: () => void }) {
  return (
    <button className="toggle" role="switch" aria-checked={on} onClick={onChange}>
      <span>
        <strong>{label}</strong>
        <span className="mute">{hint}</span>
      </span>
      <i className="switch" />
    </button>
  )
}

function Slider(p: { label: string; value: number; min: number; max: number; step: number; text: string; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <strong>{p.label}</strong>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        style={{ '--at': `${((p.value - p.min) / (p.max - p.min)) * 100}%` } as React.CSSProperties}
        onChange={e => p.onChange(Number(e.target.value))}
      />
      <span className="mute">{p.text}</span>
    </label>
  )
}

function Pick<T extends string | number>(p: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="choice" role="radiogroup" aria-label={p.label}>
      <strong>{p.label}</strong>
      <div>
        {p.options.map(o => (
          <button key={o.id} role="radio" aria-checked={o.id === p.value} onClick={() => p.onChange(o.id)}>
            {o.name}
          </button>
        ))}
      </div>
    </div>
  )
}

function AgentVersion({ agent }: { agent: AgentId }) {
  const meta = AGENTS.find(a => a.id === agent)!
  const info = useStore(s => s.agents.find(a => a.id === agent))
  const update = useStore(s => s.updates[agent])
  const text = !info?.path
    ? 'Not installed'
    : update?.state === 'checking'
      ? 'Checking for an update'
      : update?.state === 'waiting'
        ? 'Updates when the agent is free'
        : update?.state === 'failed'
          ? `Couldn't update: ${update.error}`
          : update?.state === 'done'
            ? update.from !== update.to
              ? `Updated from ${update.from}`
              : 'Up to date'
            : ''
  return (
    <div className={`version ${update?.state === 'checking' ? 'loading' : ''}`}>
      <Glyph agent={agent} size={16} />
      <strong>{meta.name}</strong>
      <span>{info?.version}</span>
      <span className="mute">{text}</span>
      {info?.path && (
        <button className="text-button" disabled={update?.state === 'checking'} onClick={() => checkUpdate(agent, true)}>
          Check now
        </button>
      )}
    </div>
  )
}

const LINE = ['foreground', 'green', 'blue', 'yellow', 'mute'] as const

function TerminalSettings() {
  const prefs = useStore(s => s.terminalPrefs)
  const paper = useStore(s => s.paper)
  const change = (patch: Partial<TerminalPrefs>) => {
    set({ terminalPrefs: { ...prefs, ...patch } })
    persist()
  }
  const c = colorsOf(prefs.palette, paper)
  const known = SHELLS.includes(prefs.shell)
  const sample = [
    ['~/rise ', 'main ', '% ', 'git status --short', ''],
    [' M ', '', '', '', 'src/score.ts'],
    ['?? ', '', '', '', 'test/score.test.ts'],
    ['~/rise ', 'main ', '% ', '', ''],
  ]
  return (
    <>
      <div className="settings-title">
        <h2>Terminal</h2>
        <button
          className="text-button"
          onClick={() => {
            set({ terminalPrefs: TERMINAL_PREFS })
            persist()
          }}
        >
          Reset
        </button>
      </div>
      <pre
        className={`terminal-sample ${prefs.palette === 'mono' ? 'mono' : ''}`}
        style={{ background: c.background, color: c.foreground, fontFamily: fontStack(prefs.font), fontSize: prefs.size, lineHeight: prefs.leading * 1.2 }}
        aria-hidden="true"
      >
        {sample.map((line, i) => (
          <div key={i}>
            {line.map((text, k) => (
              <span key={k} style={{ color: c[LINE[k]] }}>
                {text}
              </span>
            ))}
            {i === sample.length - 1 && <i className={`caret ${prefs.cursor} ${prefs.blink ? 'blink' : ''}`} />}
          </div>
        ))}
      </pre>
      <Pick label="Colors" value={prefs.palette} options={PALETTES} onChange={palette => change({ palette })} />
      <Pick label="Font" value={prefs.font} options={installedFonts()} onChange={font => change({ font })} />
      <Slider label="Font size" value={prefs.size} min={10} max={22} step={1} text={`${prefs.size} px`} onChange={size => change({ size })} />
      <Slider label="Line height" value={prefs.leading} min={1} max={1.8} step={0.05} text={prefs.leading.toFixed(2)} onChange={leading => change({ leading })} />
      <Pick
        label="Cursor"
        value={prefs.cursor}
        options={[
          { id: 'block', name: 'Block' },
          { id: 'bar', name: 'Bar' },
          { id: 'underline', name: 'Underline' },
        ]}
        onChange={cursor => change({ cursor })}
      />
      <Pick
        label="History"
        value={prefs.history}
        options={[1000, 10_000, 50_000, 100_000].map(n => ({ id: n, name: `${n.toLocaleString('en-US')} lines` }))}
        onChange={history => change({ history })}
      />
      <div className="choice">
        <strong>Shell</strong>
        <div>
          <input
            aria-label="Shell"
            list="shells"
            spellCheck={false}
            placeholder="Login shell"
            defaultValue={prefs.shell}
            key={known ? prefs.shell : 'own'}
            onBlur={e => change({ shell: e.target.value.trim() })}
            onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <datalist id="shells">
            {SHELLS.filter(Boolean).map(s => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <span className="mute">Used by terminals you open from now on</span>
        </div>
      </div>
      <Toggle on={prefs.blink} label="Blinking cursor" hint="Off keeps the terminal still when idle" onChange={() => change({ blink: !prefs.blink })} />
      <Toggle on={prefs.copyOnSelect} label="Copy on select" hint="Selected text goes to the clipboard" onChange={() => change({ copyOnSelect: !prefs.copyOnSelect })} />
      <Toggle on={prefs.optionMeta} label="Option as Meta key" hint="For Emacs and shell shortcuts, turns off typing symbols with Option" onChange={() => change({ optionMeta: !prefs.optionMeta })} />
      <Toggle on={prefs.pulse} label="Output line" hint="A line on top moves while output arrives" onChange={() => change({ pulse: !prefs.pulse })} />
    </>
  )
}

const QUALITY = ['', 'basic', 'enhanced', 'premium']

export function Settings() {
  const voice = useStore(s => s.voice)
  const effects = useStore(s => s.effects)
  const paper = useStore(s => s.paper)
  const sidebar = useStore(s => s.sidebar)
  const autoUpdate = useStore(s => s.autoUpdate)
  const presence = useStore(s => s.presence)
  const share = (patch: Partial<Presence>) => {
    set({ presence: { ...presence, ...patch } })
    persist()
  }
  const editorPrefs = useStore(s => s.editorPrefs)
  const agents = useStore(s => s.agents)
  const busy = useStore(s => Object.values(s.usage).some(u => u?.loading))
  useEffect(() => {
    void loadVoices()
    const keys = (e: KeyboardEvent) => e.key === 'Escape' && set({ settings: false })
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  }, [])
  const tune = (p: Parameters<typeof tuneVoice>[0]) => {
    tuneVoice(p)
    persist()
  }
  const chosen = voice.id ?? voice.voices[0]?.id
  return (
    <div className="settings">
      <header className={`titlebar head ${sidebar ? '' : 'inset'}`} data-tauri-drag-region>
        <ViewSwitch />
        <h1>Settings</h1>
        <span className="gap" data-tauri-drag-region />
        <button className="icon-button" aria-label="Close settings" title="Close (Esc)" onClick={() => set({ settings: false })}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="settings-body">
        <div className="settings-title">
          <h2>Usage</h2>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => agents.forEach(a => a.path && void loadUsage(a.id, true))}
          >
            {busy ? 'Loading' : 'Refresh'}
          </button>
        </div>
        {AGENTS.map(a => (
          <AgentUsageBlock key={a.id} agent={a.id} />
        ))}

        <div className="settings-title">
          <h2>Agents</h2>
        </div>
        {AGENTS.map(a => (
          <AgentVersion key={a.id} agent={a.id} />
        ))}
        <Toggle
          on={autoUpdate}
          label="Update agents automatically"
          hint="Checks when you pick an agent, and waits while it works"
          onChange={() => {
            set({ autoUpdate: !autoUpdate })
            persist()
          }}
        />

        <div className="settings-title">
          <h2>Discord</h2>
        </div>
        <Toggle on={presence.on} label="Show rcode on your profile" hint="The mode you are in and the language you edit, nothing about agents" onChange={() => share({ on: !presence.on })} />
        {presence.on && <Toggle on={presence.project} label="Show project name" hint="Everyone who sees your profile can read it" onChange={() => share({ project: !presence.project })} />}

        <TerminalSettings />

        <div className="settings-title">
          <h2>Editor</h2>
          <button
            className="text-button"
            onClick={() => {
              setIde({ page: 'extensions' })
              setView('ide')
            }}
          >
            Themes and extensions
          </button>
        </div>
        <Slider
          label="Font size"
          value={editorPrefs.size}
          min={10}
          max={22}
          step={1}
          text={`${editorPrefs.size} px`}
          onChange={size => {
            set({ editorPrefs: { ...editorPrefs, size } })
            persist()
          }}
        />

        <div className="settings-title">
          <h2>Voice</h2>
          <button className="text-button" onClick={tryVoice}>
            {voice.reading === 'deneme' ? 'Stop' : 'Try voice'}
          </button>
        </div>
        <h3 className="settings-label">Microphone</h3>
        <div className="voices" role="radiogroup" aria-label="Microphone">
          {[{ id: null, name: 'System default', hint: voice.system }, ...voice.microphones.map(m => ({ ...m, hint: '' }))].map(m => (
            <button
              key={m.id ?? 'sistem'}
              role="radio"
              aria-checked={m.id === voice.microphone}
              className="option"
              onClick={() => tune({ microphone: m.id })}
            >
              <strong>{m.name}</strong>
              {m.hint && <span>{m.hint}</span>}
            </button>
          ))}
        </div>
        <h3 className="settings-label">Agent voice</h3>
        <div className="voices" role="radiogroup" aria-label="Agent voice">
          {voice.voices.map(v => (
            <button key={v.id} role="radio" aria-checked={v.id === chosen} className="option" onClick={() => tune({ id: v.id })}>
              <strong>{v.name.replace(/ \(.*\)$/, '')}</strong>
              <span>{QUALITY[v.quality] ?? ''}</span>
            </button>
          ))}
        </div>
        <Slider
          label="Speaking rate"
          value={voice.rate}
          min={0.7}
          max={1.5}
          step={0.1}
          text={`${voice.rate.toFixed(1)}×`}
          onChange={rate => tune({ rate })}
        />
        <Slider
          label="End of sentence"
          value={voice.pause}
          min={0.6}
          max={2.6}
          step={0.1}
          text={`${voice.pause.toFixed(1)}s of silence`}
          onChange={pause => tune({ pause })}
        />
        <p className="mute">
          Voice mode listens and speaks in Turkish. Speech is transcribed on this Mac and never recorded. For a more natural voice, download a Turkish voice in System Settings.
        </p>

        <div className="settings-title">
          <h2>Appearance</h2>
        </div>
        <Toggle on={paper} label="Light colors" hint="⌘⇧L" onChange={invert} />
        {EFFECTS.map(([key, label, hint]) => (
          <Toggle
            key={key}
            on={effects[key]}
            label={label}
            hint={hint}
            onChange={() => {
              set({ effects: { ...effects, [key]: !effects[key] } })
              persist()
            }}
          />
        ))}
      </div>
    </div>
  )
}
