import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { AgentId } from '../agents/types.ts'
import { useStore } from '../store.ts'
import { Engraving, type Figure, type Variant } from './engraving.ts'

export function Lines({ figure, running, variant }: { figure: Figure; running: boolean; variant: Variant }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Engraving | null>(null)
  const paper = useStore(s => s.paper)
  useEffect(() => {
    const e = new Engraving(canvas.current!, variant, figure)
    engine.current = e
    return () => e.destroy()
  }, [variant])
  useEffect(() => engine.current?.setFigure(figure), [figure])
  useEffect(() => engine.current?.setRunning(running), [running])
  useEffect(() => engine.current?.refresh(), [paper])
  const move = (e: React.PointerEvent, on: boolean) => {
    const r = canvas.current!.getBoundingClientRect()
    engine.current?.point(e.clientX - r.left, e.clientY - r.top, on)
  }
  return (
    <canvas
      ref={canvas}
      className={`lines ${variant}`}
      aria-hidden="true"
      onPointerMove={variant === 'stage' ? e => move(e, true) : undefined}
      onPointerLeave={variant === 'stage' ? e => move(e, false) : undefined}
    />
  )
}

const PATHS: Record<AgentId, string[]> = {
  claude: ['M10 2.5v15', 'M2.5 10h15', 'M4.7 4.7l10.6 10.6', 'M15.3 4.7L4.7 15.3'],
  codex: ['M3 4.5L9 10l-6 5.5', 'M11 15.5h6.5'],
  antigravity: ['M2.5 17C6.5 15.5 7 3 10 3s3.5 12.5 7.5 14'],
  copilot: ['M3 9.5v3.5c0 2.5 3 4 7 4s7-1.5 7-4V9.5', 'M3.5 4.5h5.5v5H3.5z', 'M11 4.5h5.5v5H11z', 'M8 12.5v1.5', 'M12 12.5v1.5'],
}

export function Glyph({ agent, size = 16 }: { agent: AgentId; size?: number }) {
  return (
    <svg className="glyph" key={agent} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      {PATHS[agent].map(d => (
        <path key={d} d={d} pathLength={1} />
      ))}
    </svg>
  )
}

const ICONS = {
  plus: 'M10 3v14M3 10h14',
  up: 'M10 17V3.5M4 9.5l6-6 6 6',
  stop: 'M5 5h10v10H5z',
  close: 'M4.5 4.5l11 11M15.5 4.5l-11 11',
  sidebar: 'M2.5 4h15v12h-15zM7.5 4v12',
  inspector: 'M2.5 4h15v12h-15zM12.5 4v12',
  invert: 'M10 2.5a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15M10 2.5v15M12.4 3.5v13M14.8 4.8v10.4',
  down: 'M5 7.5l5 5 5-5',
  refresh: 'M16.5 10a6.5 6.5 0 1 1-2-4.7M16.5 2.5v4h-4',
  folder: 'M2.5 5h5l2 2.5h8V16h-15z',
  file: 'M4.5 2.5h7l4 4v11h-11zM11.5 2.5v4h4M7 10.5h6M7 13.5h6',
  clip: 'M14.5 6.5v7a4.5 4.5 0 0 1-9 0V5.8a3 3 0 0 1 6 0v7.4a1.5 1.5 0 0 1-3 0V7',
  mic: 'M7.5 3h5v8.5h-5zM4.5 9.5v1.5a5.5 4.5 0 0 0 11 0V9.5M10 15.5v3',
  micOff: 'M7.5 3h5v8.5h-5zM4.5 9.5v1.5a5.5 4.5 0 0 0 11 0V9.5M10 15.5v3M2.5 2.5l15 15',
  terminal: 'M2.5 4h15v12h-15zM5.5 7.5l3 2.5-3 2.5M10.5 12.5h4',
  code: 'M7 5.5L2.5 10 7 14.5M13 5.5l4.5 4.5-4.5 4.5',
  search: 'M8.5 3a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M12.6 12.6l4.4 4.4',
  filePlus: 'M12 2.5H4.5v15h11V10M7.5 10h5M10 7.5v5M15.5 2v5M13 4.5h5',
  folderPlus: 'M2.5 5h5l2 2.5h8V16h-15zM7.5 11.7h5M10 9.2v5',
  blocks: 'M3 3h6v6H3zM3 11h6v6H3zM11 11h6v6h-6zM14 2.5l3.8 3.8L14 10.1l-3.8-3.8z',
  right: 'M7.5 5l5 5-5 5',
  settings: 'M2.5 5.5h15M2.5 10h15M2.5 14.5h15M6 3.5v4M13.5 8v4M8.5 12.5v4',
}

export function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className={`icon icon-${name}`} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

export function Popover({
  button,
  children,
  label,
  align = 'start',
  onOpen,
}: {
  button: ReactNode
  children: (close: () => void) => ReactNode
  label: string
  align?: 'start' | 'end'
  onOpen?: () => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false)
    addEventListener('pointerdown', outside)
    const panel = root.current?.querySelector<HTMLElement>('.popover')
    ;(panel?.querySelector<HTMLElement>('[aria-selected=true]') ?? panel?.querySelector<HTMLElement>('button'))?.focus()
    return () => removeEventListener('pointerdown', outside)
  }, [open])
  const keys = (e: React.KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...root.current!.querySelectorAll<HTMLElement>('.popover button')]
    const i = all.indexOf(document.activeElement as HTMLElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }
  return (
    <div className="pop" ref={root} onKeyDown={keys}>
      <button
        ref={trigger}
        className="chip"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.()
          setOpen(!open)
        }}
      >
        {button}
      </button>
      {open && <div className={`popover ${align}`}>{children(close)}</div>}
    </div>
  )
}

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <span className="command">
      <code>{text}</code>
      <button
        className="text-button"
        onClick={() =>
          navigator.clipboard.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }
      >
        {done ? 'Copied' : 'Copy'}
      </button>
    </span>
  )
}

export function Diff({ text }: { text: string }) {
  return (
    <div className="diff">
      {text.split('\n').map((line, i) => {
        const kind = /^(\+\+\+|---|diff |index |new file|deleted file|similarity|rename )/.test(line)
          ? 'head'
          : line.startsWith('@@')
            ? 'hunk'
            : line[0] === '+'
              ? 'add'
              : line[0] === '-'
                ? 'del'
                : 'same'
        if (kind === 'head') return null
        return (
          <div key={i} className={kind}>
            {kind === 'hunk' ? line.replace(/^@@ (.*?) @@.*/, '$1') : line || ' '}
          </div>
        )
      })}
    </div>
  )
}
