export interface TerminalPrefs {
  font: string
  size: number
  leading: number
  palette: string
  cursor: 'block' | 'bar' | 'underline'
  blink: boolean
  shell: string
  history: number
  copyOnSelect: boolean
  optionMeta: boolean
  pulse: boolean
}

export const TERMINAL_PREFS: TerminalPrefs = {
  font: 'JetBrains Mono Variable',
  size: 13,
  leading: 1.25,
  palette: 'mono',
  cursor: 'block',
  blink: false,
  shell: '',
  history: 10_000,
  copyOnSelect: false,
  optionMeta: false,
  pulse: true,
}

export interface EditorPrefs {
  size: number
  theme: string
}

export const EDITOR_PREFS: EditorPrefs = { size: 13, theme: 'mono' }

export const FONTS = [
  { id: 'JetBrains Mono Variable', name: 'JetBrains Mono' },
  { id: 'SF Mono', name: 'SF Mono' },
  { id: 'Menlo', name: 'Menlo' },
  { id: 'Monaco', name: 'Monaco' },
  { id: 'Courier New', name: 'Courier New' },
  { id: 'Andale Mono', name: 'Andale Mono' },
  { id: 'Fira Code', name: 'Fira Code' },
  { id: 'Cascadia Code', name: 'Cascadia Code' },
  { id: 'Hack', name: 'Hack' },
  { id: 'Source Code Pro', name: 'Source Code Pro' },
  { id: 'IBM Plex Mono', name: 'IBM Plex Mono' },
  { id: 'MesloLGS NF', name: 'MesloLGS NF' },
  { id: 'JetBrainsMono Nerd Font', name: 'JetBrainsMono Nerd Font' },
  { id: 'Hack Nerd Font', name: 'Hack Nerd Font' },
]

export const SHELLS = ['', '/bin/zsh', '/bin/bash', '/opt/homebrew/bin/fish', '/opt/homebrew/bin/nu', '/bin/sh']

export const fontStack = (font: string) => `'${font}', 'JetBrains Mono Variable', ui-monospace, monospace`

let found: typeof FONTS | null = null

export function installedFonts() {
  if (found) return found
  const ctx = document.createElement('canvas').getContext('2d')!
  const width = (family: string) => {
    ctx.font = `40px ${family}`
    return ctx.measureText('mmmiiWW0@{}').width
  }
  const [serif, sans] = [width('serif'), width('sans-serif')]
  found = FONTS.filter(
    (f, i) => i === 0 || !(width(`'${f.id}', serif`) === serif && width(`'${f.id}', sans-serif`) === sans),
  )
  return found
}
