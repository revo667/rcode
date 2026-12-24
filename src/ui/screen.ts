import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal, type ITheme } from '@xterm/xterm'
import { api, openTerminal } from '../bridge.ts'
import type { TerminalTab } from '../model.ts'
import { colorsOf } from '../palettes.ts'
import { fontStack } from '../prefs.ts'
import { get, onChange, toast } from '../store.ts'
import { dropTerminal, patchTerminal } from '../terminals.ts'

const lighter = (hex: string, paper: boolean) =>
  `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.72 + (paper ? 0 : 255) * 0.28).toString(16).padStart(2, '0')).join('')}`

function themeNow(): ITheme {
  const { paper, terminalPrefs } = get()
  const c = colorsOf(terminalPrefs.palette, paper)
  const bright = (hex: string) => lighter(hex, paper)
  return {
    background: c.background,
    foreground: c.foreground,
    cursor: c.foreground,
    cursorAccent: c.background,
    selectionBackground: c.foreground,
    selectionForeground: c.background,
    selectionInactiveBackground: c.raise,
    black: c.raise,
    red: c.red,
    green: c.green,
    yellow: c.yellow,
    blue: c.blue,
    magenta: c.magenta,
    cyan: c.cyan,
    white: paper ? c.mute : c.foreground,
    brightBlack: c.mute,
    brightRed: bright(c.red),
    brightGreen: bright(c.green),
    brightYellow: bright(c.yellow),
    brightBlue: bright(c.blue),
    brightMagenta: bright(c.magenta),
    brightCyan: bright(c.cyan),
    brightWhite: c.foreground,
  }
}

function optionsNow() {
  const p = get().terminalPrefs
  return {
    theme: themeNow(),
    fontFamily: fontStack(p.font),
    fontSize: p.size,
    lineHeight: p.leading,
    cursorStyle: p.cursor,
    cursorBlink: p.blink,
    scrollback: p.history,
    macOptionIsMeta: p.optionMeta,
  }
}

const QUIET = 450
const ACK = 128 * 1024

const KEYS: Record<string, string> = {
  'meta+ArrowLeft': '\x01',
  'meta+ArrowRight': '\x05',
  'meta+Backspace': '\x15',
  'alt+ArrowLeft': '\x1bb',
  'alt+ArrowRight': '\x1bf',
}

export class Screen {
  readonly host = document.createElement('div')
  private id: string
  private term: Terminal
  private fit = new FitAddon()
  private seen = 0
  private quiet = 0
  private born = performance.now()
  private started = false
  private gone = false
  private typing: Promise<unknown> = Promise.resolve()

  constructor(tab: TerminalTab) {
    this.id = tab.id
    this.host.className = 'screen'
    this.term = new Terminal({
      ...optionsNow(),
      fontWeight: 400,
      fontWeightBold: 700,
      cursorInactiveStyle: 'outline',
      minimumContrastRatio: 3,
      macOptionClickForcesSelection: true,
    })
    this.term.loadAddon(this.fit)
    this.term.loadAddon(new WebLinksAddon((_, url) => void api.openUrl(url)))
    this.term.attachCustomKeyEventHandler(e => this.key(e))
    this.term.onData(data => this.type(data))
    this.term.onBinary(data => this.type(data))
    this.term.onSelectionChange(() => {
      const text = get().terminalPrefs.copyOnSelect && this.term.getSelection()
      if (text) void navigator.clipboard.writeText(text).catch(() => {})
    })
    this.term.onResize(({ cols, rows }) => {
      if (this.started) api.resizeTerminal(this.id, cols, rows).catch(() => {})
    })
  }

  type(data: string) {
    this.typing = this.typing.then(() => api.typeTerminal(this.id, data)).catch(() => {})
  }

  private key(e: KeyboardEvent) {
    const combo = `${e.metaKey ? 'meta' : e.altKey ? 'alt' : ''}+${e.key}`
    if (KEYS[combo] && !e.ctrlKey && !e.shiftKey) {
      if (e.type === 'keydown') this.type(KEYS[combo])
      e.preventDefault()
      return false
    }
    if (e.metaKey && e.key.toLowerCase() === 'k') {
      if (e.type === 'keydown') this.term.clear()
      return false
    }
    return !e.metaKey
  }

  show(parent: HTMLElement, cwd: string) {
    parent.replaceChildren(this.host)
    if (!this.term.element) {
      this.term.open(this.host)
      try {
        const gl = new WebglAddon()
        gl.onContextLoss(() => gl.dispose())
        this.term.loadAddon(gl)
      } catch {
        this.host.classList.add('plain')
      }
    }
    this.resize()
    this.term.focus()
    if (!this.started) void this.start(cwd)
  }

  resize() {
    if (this.host.isConnected && this.host.clientWidth > 40 && this.host.clientHeight > 40) this.fit.fit()
  }

  focus() {
    this.term.focus()
  }

  paste(text: string) {
    this.term.paste(text)
    this.term.focus()
  }

  restyle() {
    this.term.options = optionsNow()
    this.resize()
  }

  excerpt(limit = 80) {
    const chosen = this.term.getSelection().trim()
    if (chosen) return chosen
    const buffer = this.term.buffer.active
    const lines: string[] = []
    for (let i = 0; i <= buffer.baseY + buffer.cursorY; i++) {
      const line = buffer.getLine(i)
      const text = line?.translateToString(true) ?? ''
      if (line?.isWrapped && lines.length) lines[lines.length - 1] += text
      else lines.push(text)
    }
    return lines.slice(-limit).join('\n').trim()
  }

  dispose() {
    this.gone = true
    clearTimeout(this.quiet)
    this.term.dispose()
    this.host.remove()
  }

  private async start(cwd: string) {
    this.started = true
    const { cols, rows } = this.term
    try {
      await openTerminal({ id: this.id, cwd, cols, rows, program: get().terminalPrefs.shell || null }, bytes => this.receive(bytes), e => {
        if (this.gone) return
        if (e.type === 'process') return patchTerminal(this.id, { name: e.name, busy: e.busy })
        if (e.code && performance.now() - this.born < 2000) toast(`The shell closed right away (code ${e.code}).`)
        dropTerminal(this.id)
      })
      if (this.term.cols !== cols || this.term.rows !== rows) void api.resizeTerminal(this.id, this.term.cols, this.term.rows)
    } catch (e) {
      toast(`Couldn't open a terminal: ${e}`)
      dropTerminal(this.id)
    }
  }

  private receive(bytes: Uint8Array) {
    if (this.gone) return
    this.term.write(bytes, () => {
      this.seen += bytes.length
      if (this.seen < ACK) return
      api.ackTerminal(this.id, this.seen).catch(() => {})
      this.seen = 0
    })
    if (!this.quiet) patchTerminal(this.id, { flowing: true })
    clearTimeout(this.quiet)
    this.quiet = window.setTimeout(() => {
      this.quiet = 0
      patchTerminal(this.id, { flowing: false })
    }, QUIET)
  }
}

const screens = new Map<string, Screen>()

export function screenOf(tab: TerminalTab): Screen {
  const known = screens.get(tab.id)
  if (known) return known
  const screen = new Screen(tab)
  screens.set(tab.id, screen)
  return screen
}

let { paper, terminalPrefs } = get()

onChange(() => {
  const s = get()
  if (s.paper !== paper || s.terminalPrefs !== terminalPrefs) {
    ;({ paper, terminalPrefs } = s)
    void document.fonts.load(`13px ${fontStack(terminalPrefs.font)}`).finally(() => screens.forEach(x => x.restyle()))
  }
  if (screens.size > s.terminals.length || [...screens.keys()].some(id => !s.terminals.some(t => t.id === id)))
    for (const [id, screen] of screens)
      if (!s.terminals.some(t => t.id === id)) {
        screens.delete(id)
        screen.dispose()
      }
})

export const activeScreen = () => screens.get(get().terminal ?? '')
