import { useEffect, useRef } from 'react'
import { agentMeta, type AgentId } from '../agents/types.ts'
import { get, set, useStore } from '../store.ts'
import { endVoice, hush, mute } from '../voice.ts'
import { Icon } from './bits.tsx'
import { Waves } from './waves.ts'

export function VoiceBar({ agent, running, waiting }: { agent: AgentId; running: boolean; waiting: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { listening, muted, partial, saying, silent } = useStore(s => s.voice)
  const name = agentMeta(agent).name
  useEffect(() => {
    const w = new Waves(canvas.current!)
    return () => w.destroy()
  }, [])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || get().settings) return
      e.preventDefault()
      if (saying) hush()
      else endVoice()
    }
    addEventListener('keydown', keys)
    return () => removeEventListener('keydown', keys)
  }, [saying])
  const state = !listening
    ? 'Opening the microphone'
    : saying
      ? `${name} is speaking`
      : partial
        ? 'Hearing you'
        : muted
          ? 'Microphone off'
          : silent
            ? `No sound from ${silent}`
          : waiting
            ? 'Say "izin ver" to allow or "hayır" to deny'
            : running
              ? `${name} is working`
              : 'Go ahead, listening'
  return (
    <div className="voice-bar">
      <canvas ref={canvas} className="waves" aria-hidden="true" />
      <p className={`voice-text ${saying && !partial ? 'theirs' : 'mine'}`} aria-live="polite">
        {partial || saying || ''}
      </p>
      <div className="voice-foot">
        <strong role="status">{state}</strong>
        {saying && (
          <button className="text-button" onClick={hush}>
            Skip
          </button>
        )}
        {silent && !muted && (
          <button className="text-button" onClick={() => set({ settings: true })}>
            Choose microphone
          </button>
        )}
        <span className="gap" />
        <button className="chip" aria-pressed={muted} onClick={() => mute(!muted)}>
          <Icon name={muted ? 'micOff' : 'mic'} />
          {muted ? 'Unmute' : 'Mute'}
        </button>
        <button className="chip" onClick={endVoice}>
          <Icon name="close" size={13} />
          Back to typing
        </button>
      </div>
    </div>
  )
}
