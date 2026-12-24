import { memo, useMemo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api } from '../bridge.ts'

const components: Components = {
  a: ({ href, children }) =>
    href && /^https?:/.test(href) ? (
      <a
        href={href}
        title={href}
        onClick={e => {
          e.preventDefault()
          void api.openUrl(href)
        }}
      >
        {children}
      </a>
    ) : (
      <code>{children}</code>
    ),
  img: ({ alt }) => <span className="mute">[image: {alt}]</span>,
  table: ({ children }) => (
    <div className="table">
      <table>{children}</table>
    </div>
  ),
}

const plugins = [remarkGfm]

const Block = memo(({ text }: { text: string }) => (
  <ReactMarkdown remarkPlugins={plugins} components={components}>
    {text}
  </ReactMarkdown>
))

function blocks(text: string): string[] {
  const out: string[] = []
  let current: string[] = []
  let fence = ''
  for (const line of text.split('\n')) {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1]
    if (mark && !fence) fence = mark
    else if (mark && mark.startsWith(fence)) fence = ''
    const loose = /^(\s|[-*+] |\d+[.)] |\|)/
    if (!line.trim() && !fence && current.length && !loose.test(current[0])) {
      out.push(current.join('\n'))
      current = []
    } else current.push(line)
  }
  if (current.length) out.push(current.join('\n'))
  return out
}

export const Markdown = memo(({ text }: { text: string }) => {
  const parts = useMemo(() => blocks(text), [text])
  return (
    <div className="markdown">
      {parts.map((p, i) => (
        <Block key={i} text={p} />
      ))}
    </div>
  )
})
