import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AGENTS, agentMeta, type AgentId, type Question } from '../agents/types.ts'
import { answer, continueWith, retry } from '../engine.ts'
import { isAuthError, isLimitError } from '../handoff.ts'
import type { Item, Thread } from '../model.ts'
import { PHASES, stepLabel, stepOf, stepTitle } from '../steps.ts'
import { runtimeOf, useStore } from '../store.ts'
import { readAloud } from '../voice.ts'
import { Copy, Diff, Glyph } from './bits.tsx'
import { FileList } from './Files.tsx'
import { Markdown } from './Markdown.tsx'
import { canAssemble, Nano } from './nano.ts'
import { Rain, type Weather } from './rain.ts'

const Tool = memo(({ item }: { item: Extract<Item, { kind: 'tool' }> }) => {
  const [open, setOpen] = useState(false)
  const step = useMemo(() => stepOf(item.tool, item.title, item.input), [item.tool, item.title, item.input])
  const more = !!(item.input || item.output)
  const isDiff = item.tool === 'edit' && /^[+-]/m.test(item.input ?? '')
  return (
    <div className={`tool ${item.status}`}>
      <button className="tool-head" aria-expanded={open} disabled={!more} onClick={() => setOpen(!open)}>
        <i className="state" role="img" aria-label={{ running: 'running', done: 'done', failed: 'failed' }[item.status]} />
        <span className="verb">{stepLabel(step, item.status)}</span>
        <span className="tool-title">{stepTitle(item.tool, item.title)}</span>
      </button>
      {open && (
        <div className="tool-body">
          {item.input && (isDiff ? <Diff text={item.input} /> : <pre>{item.input}</pre>)}
          {item.output && <pre className="output">{item.output}</pre>}
        </div>
      )}
    </div>
  )
})

function Questions({ questions, onDone, onSkip }: { questions: Question[]; onDone: (a: Record<string, string>) => void; onSkip: () => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})
  const value = (q: Question) => [...(picked[q.question] ?? []), typed[q.question]?.trim()].filter(Boolean).join(', ')
  const toggle = (q: Question, label: string) =>
    setPicked(p => {
      const old = p[q.question] ?? []
      const next = old.includes(label) ? old.filter(x => x !== label) : q.multi ? [...old, label] : [label]
      return { ...p, [q.question]: next }
    })
  return (
    <>
      {questions.map(q => (
        <fieldset key={q.question}>
          <legend>{q.question}</legend>
          {q.options.map(o => (
            <button
              key={o.label}
              className="option"
              aria-pressed={!!picked[q.question]?.includes(o.label)}
              onClick={() => toggle(q, o.label)}
            >
              <strong>{o.label}</strong>
              {o.description && <span>{o.description}</span>}
            </button>
          ))}
          <input
            aria-label="Another answer"
            placeholder="Type another answer"
            value={typed[q.question] ?? ''}
            onChange={e => setTyped({ ...typed, [q.question]: e.target.value })}
          />
        </fieldset>
      ))}
      <div className="buttons">
        <button
          className="solid"
          disabled={questions.some(q => !value(q))}
          onClick={() => onDone(Object.fromEntries(questions.map(q => [q.question, value(q)])))}
        >
          Answer
        </button>
        <button className="outline" onClick={onSkip}>
          Skip
        </button>
      </div>
    </>
  )
}

const AskCard = memo(({ item, thread }: { item: Extract<Item, { kind: 'ask' }>; thread: string }) => {
  const { ask } = item
  if (item.resolved)
    return (
      <p className="settled">
        <span>{ask.title}</span>
        <strong>{item.resolved}</strong>
      </p>
    )
  const reply = (choice: string, label: string) => answer(thread, item.id, ask.id, { choice }, label)
  return (
    <div className="ask" role="group" aria-label="Permission request">
      <h3>{ask.title}</h3>
      {ask.questions ? (
        <Questions
          questions={ask.questions}
          onDone={answers => answer(thread, item.id, ask.id, { answers }, Object.values(answers).join(', '))}
          onSkip={() => reply('deny', 'Skipped')}
        />
      ) : (
        <>
          {ask.detail &&
            (ask.title === 'Plan ready' ? (
              <Markdown text={ask.detail} />
            ) : /^[+-]/m.test(ask.detail) ? (
              <Diff text={ask.detail} />
            ) : (
              <pre>{ask.detail}</pre>
            ))}
          <div className="buttons">
            {ask.choices.map(c => (
              <button key={c.id} className={c.kind === 'allow' ? 'solid' : 'outline'} onClick={() => reply(c.id, c.label)}>
                {c.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
})

function Failure({ item, thread, last }: { item: Extract<Item, { kind: 'error' }>; thread: string; last: boolean }) {
  const agents = useStore(s => s.agents)
  const running = useStore(s => runtimeOf(s, thread).running)
  const meta = agentMeta(item.agent)
  const auth = isAuthError(item.text)
  const title = auth ? `${meta.name} needs you to sign in` : isLimitError(item.text) ? `${meta.name} reached its limit` : `${meta.name} stopped`
  const others = AGENTS.filter(a => a.id !== item.agent && agents.find(x => x.id === a.id)?.path)
  return (
    <div className="failure">
      <h3>{title}</h3>
      <p>{item.text}</p>
      {auth && <Copy text={meta.login} />}
      {last && !running && (
        <div className="buttons">
          <button className="outline" onClick={() => retry(thread)}>
            Try again
          </button>
          {others.map(a => (
            <button key={a.id} className="solid" onClick={() => continueWith(thread, a.id)}>
              <Glyph agent={a.id} size={14} />
              Continue with {a.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const firstLine = (text: string) => (text.split('\n').find(l => l.trim()) ?? '').replace(/[*#`]/g, '').trim()

function Activity({ thread, items }: { thread: string; items: Item[] }) {
  const phase = useStore(s => runtimeOf(s, thread).phase)
  const last = items.at(-1)
  if (items.some(i => i.kind === 'tool' && i.status === 'running')) return null
  if (phase === 'think' && last?.kind === 'thought') return null
  return (
    <div className="tool running" role="status">
      <div className="tool-head">
        <i className="state" aria-hidden="true" />
        <span className="verb">{PHASES[phase]}</span>
      </div>
    </div>
  )
}

const Entry = memo(({ item, thread, last, live = false }: { item: Item; thread: string; last: boolean; live?: boolean }) => {
  switch (item.kind) {
    case 'user':
      return (
        <>
          {item.files && <FileList files={item.files} />}
          {item.text && <div className="user">{item.text}</div>}
        </>
      )
    case 'text':
      return <Markdown text={item.text} />
    case 'thought':
      return (
        <details className={`thought ${live ? 'running' : 'done'}`}>
          <summary className="tool-head">
            <i className="state" aria-hidden="true" />
            <span className="verb">{live ? PHASES.think : 'Thought'}</span>
            <span className="tool-title">{firstLine(item.text)}</span>
          </summary>
          <Markdown text={item.text} />
        </details>
      )
    case 'tool':
      return <Tool item={item} />
    case 'ask':
      return <AskCard item={item} thread={thread} />
    case 'notice':
      return <p className="notice">{item.text}</p>
    case 'switch':
      return (
        <div className="switch-over">
          <Glyph agent={item.from} />
          <i />
          <Glyph agent={item.to} />
          <span>{agentMeta(item.to).name} took over</span>
        </div>
      )
    case 'error':
      return <Failure item={item} thread={thread} last={last} />
  }
})

type Turn =
  | { kind: 'single'; item: Item }
  | { kind: 'reply'; key: string; agent: AgentId; items: Item[] }

function turnsOf(items: Item[], fallback: AgentId, running: boolean) {
  const turns: Turn[] = []
  for (const item of items) {
    if (item.kind === 'user' || item.kind === 'switch') {
      turns.push({ kind: 'single', item })
      continue
    }
    const open = turns.at(-1)
    const agent = 'agent' in item ? item.agent : open?.kind === 'reply' ? open.agent : fallback
    if (open?.kind === 'reply' && open.agent === agent) open.items.push(item)
    else {
      const before = open?.kind === 'single' ? open.item.id : item.id
      turns.push({ kind: 'reply', key: `${before}-reply`, agent, items: [item] })
    }
  }
  const end = turns.at(-1)
  if (running && end?.kind === 'single') turns.push({ kind: 'reply', key: `${end.item.id}-reply`, agent: fallback, items: [] })
  return turns
}

function ReplyTools({ items }: { items: Item[] }) {
  const [done, setDone] = useState(false)
  const text = items.flatMap(i => (i.kind === 'text' ? [i.text] : [])).join('\n\n')
  const reading = useStore(s => s.voice.reading === items[0]?.id)
  if (!text) return null
  return (
    <div className={`reply-tools ${reading ? 'on' : ''}`}>
      <button
        className="text-button"
        onClick={() =>
          navigator.clipboard.writeText(text).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }
      >
        {done ? 'Copied' : 'Copy reply'}
      </button>
      <button className="text-button" onClick={() => readAloud(items[0].id, text)}>
        {reading ? 'Stop' : 'Read aloud'}
      </button>
    </div>
  )
}

function Reply({ turn, thread, live, waiting, lastId }: { turn: Extract<Turn, { kind: 'reply' }>; thread: string; live: boolean; waiting: boolean; lastId?: string }) {
  return (
    <article className={`reply ${live ? 'live' : ''} ${waiting ? 'waiting' : ''}`} aria-label={agentMeta(turn.agent).name}>
      <div className="rail" aria-hidden="true">
        <Glyph agent={turn.agent} size={18} />
        <i />
      </div>
      <div className="said">
        {turn.items.map(item => (
          <Entry key={item.id} item={item} thread={thread} last={item.id === lastId} live={live && !waiting && item.kind === 'thought' && item.id === lastId} />
        ))}
        {live && !waiting && <Activity thread={thread} items={turn.items} />}
        {!live && <ReplyTools items={turn.items} />}
      </div>
    </article>
  )
}

function Sky({ scene, weather }: { scene: React.RefObject<HTMLDivElement | null>; weather: Weather }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const rain = useRef<Rain | null>(null)
  const paper = useStore(s => s.paper)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const r = new Rain(canvas.current!, scene.current!)
    rain.current = r
    return () => r.destroy()
  }, [])
  useEffect(() => rain.current?.setWeather(weather), [weather])
  useEffect(() => rain.current?.refresh(), [paper])
  return <canvas ref={canvas} className="sky" aria-hidden="true" />
}

export function Transcript({ thread }: { thread: Thread }) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const dust = useRef<HTMLCanvasElement>(null)
  const nano = useRef<Nano | null>(null)
  const { rain, dust: dusty } = useStore(s => s.effects)
  useEffect(() => {
    stick.current = true
  }, [thread.id])
  useEffect(() => {
    const el = box.current!
    let height = el.clientHeight
    const observer = new ResizeObserver(() => {
      if (stick.current && el.clientHeight !== height) el.scrollTop = el.scrollHeight
      height = el.clientHeight
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!dusty || !canAssemble()) return
    const n = new Nano(dust.current!, box.current!.firstElementChild as HTMLElement)
    nano.current = n
    return () => {
      n.destroy()
      nano.current = null
    }
  }, [thread.id, dusty])
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight
    nano.current?.feed()
  }, [thread.items, thread.id])
  const running = useStore(s => runtimeOf(s, thread.id).running)
  const waiting = thread.items.some(i => i.kind === 'ask' && !i.resolved)
  const turns = turnsOf(thread.items, thread.agent, running)
  const lastId = thread.items.at(-1)?.id
  return (
    <div className="chat">
      {rain && <Sky scene={box} weather={waiting ? 'frozen' : running ? 'heavy' : 'light'} />}
      <div
        className="transcript"
        ref={box}
        onScroll={e => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        <div className="column">
          {turns.map((turn, i) =>
            turn.kind === 'single' ? (
              <Entry key={turn.item.id} item={turn.item} thread={thread.id} last={turn.item.id === lastId} />
            ) : (
              <Reply key={turn.key} turn={turn} thread={thread.id} live={running && i === turns.length - 1} waiting={waiting} lastId={lastId} />
            ),
          )}
        </div>
      </div>
      <canvas ref={dust} className="dust" aria-hidden="true" />
    </div>
  )
}
