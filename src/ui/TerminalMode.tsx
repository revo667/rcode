import { useEffect, useRef } from 'react'
import { askAbout } from '../ask.ts'
import { colorsOf } from '../palettes.ts'
import { fontStack } from '../prefs.ts'
import { useStore } from '../store.ts'
import { newTerminal } from '../terminals.ts'
import { Lines } from './bits.tsx'
import { activeScreen, screenOf } from './screen.ts'

export default function TerminalMode({ cwd }: { cwd: string | null }) {
  const box = useRef<HTMLDivElement>(null)
  const active = useStore(s => s.terminals.find(t => t.id === s.terminal))
  const { palette, pulse, font } = useStore(s => s.terminalPrefs)
  const paper = useStore(s => s.paper)
  const dropping = useStore(s => s.dropping)
  const id = active?.id
  const opened = useRef(false)

  useEffect(() => {
    if (opened.current) return
    opened.current = true
    if (!id && cwd) newTerminal(cwd)
  }, [])
  useEffect(() => {
    if (!active) return
    const screen = screenOf(active)
    let alive = true
    void document.fonts.load(`13px ${fontStack(font)}`).finally(() => alive && screen.show(box.current!, active.cwd))
    const observer = new ResizeObserver(() => screen.resize())
    observer.observe(box.current!)
    return () => {
      alive = false
      observer.disconnect()
    }
  }, [id])

  if (!active)
    return (
      <div className="stage">
        <Lines variant="stage" figure="terminal" running={false} />
        {cwd && (
          <button className="solid stage-action" onClick={() => newTerminal(cwd)}>
            New terminal
          </button>
        )}
      </div>
    )
  return (
    <div
      className={`terminal ${palette === 'mono' ? 'mono' : ''}`}
      style={{ '--paint': colorsOf(palette, paper).background } as React.CSSProperties}
    >
      {pulse && <i className={`pulse ${active.flowing ? 'live' : ''}`} />}
      <div className="terminal-box" ref={box} />
      {dropping && <p className="drop-here">Drop to insert the path</p>}
      <footer className="status">
        <strong>{active.name}</strong>
        <span className="status-path">{active.cwd.replace(/^\/Users\/[^/]+/, '~')}</span>
        <span className="gap" />
        <button className="text-button" title="Sends the selected text, or the last 80 lines, to a chat" onClick={() => askAbout(active.cwd, { output: activeScreen()?.excerpt() ?? '' })}>
          Ask AI
        </button>
      </footer>
    </div>
  )
}
