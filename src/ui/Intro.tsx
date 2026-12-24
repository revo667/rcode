import { useEffect, useRef } from 'react'
import { get } from '../store.ts'
import { playIntro } from './intro.ts'

export function Intro({ onLeave, onDone }: { onLeave: () => void; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const control = new AbortController()
    playIntro(canvas.current!, get().paper, onLeave, control.signal)
      .catch(() => {})
      .finally(() => {
        if (control.signal.aborted) return
        onLeave()
        onDone()
      })
    return () => control.abort()
  }, [])
  return <canvas ref={canvas} className="intro" aria-hidden="true" />
}
