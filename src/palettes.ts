export interface Colors {
  background: string
  foreground: string
  mute: string
  raise: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
}

export interface Palette {
  id: string
  name: string
  dark: Colors
  light: Colors
}

const BLACK: Colors = {
  background: '#000000',
  foreground: '#ffffff',
  mute: '#8c8c8c',
  raise: '#3a3a3a',
  red: '#ff6b61',
  green: '#7ee29a',
  yellow: '#f2d472',
  blue: '#7aa8ff',
  magenta: '#d79bff',
  cyan: '#79dbe8',
}

const WHITE: Colors = {
  background: '#ffffff',
  foreground: '#000000',
  mute: '#5e5e5e',
  raise: '#c4c4c4',
  red: '#b3261e',
  green: '#1d6b35',
  yellow: '#775800',
  blue: '#1f4fb8',
  magenta: '#7a2ea8',
  cyan: '#0f6674',
}

const both = (id: string, name: string, colors: Colors): Palette => ({ id, name, dark: colors, light: colors })

export const PALETTES: Palette[] = [
  { id: 'mono', name: 'Black and white', dark: BLACK, light: WHITE },
  { id: 'color', name: 'Color on black', dark: BLACK, light: WHITE },
  both('dracula', 'Dracula', {
    background: '#282a36',
    foreground: '#f8f8f2',
    mute: '#7f8bb5',
    raise: '#44475a',
    red: '#ff5555',
    green: '#50fa7b',
    yellow: '#f1fa8c',
    blue: '#bd93f9',
    magenta: '#ff79c6',
    cyan: '#8be9fd',
  }),
  both('one-dark', 'One Dark', {
    background: '#282c34',
    foreground: '#d0d5df',
    mute: '#7f8899',
    raise: '#3e4451',
    red: '#e06c75',
    green: '#98c379',
    yellow: '#e5c07b',
    blue: '#61afef',
    magenta: '#c678dd',
    cyan: '#56b6c2',
  }),
  both('nord', 'Nord', {
    background: '#2e3440',
    foreground: '#e5e9f0',
    mute: '#8390a8',
    raise: '#434c5e',
    red: '#d57780',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#c19bba',
    cyan: '#88c0d0',
  }),
  both('tokyo-night', 'Tokyo Night', {
    background: '#1a1b26',
    foreground: '#c0caf5',
    mute: '#737aa2',
    raise: '#33467c',
    red: '#f7768e',
    green: '#9ece6a',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
  }),
  both('gruvbox', 'Gruvbox', {
    background: '#282828',
    foreground: '#ebdbb2',
    mute: '#a89984',
    raise: '#504945',
    red: '#fb4934',
    green: '#b8bb26',
    yellow: '#fabd2f',
    blue: '#83a598',
    magenta: '#d3869b',
    cyan: '#8ec07c',
  }),
  {
    id: 'solarized',
    name: 'Solarized',
    dark: {
      background: '#002b36',
      foreground: '#b3c0c0',
      mute: '#7b9097',
      raise: '#0f4b59',
      red: '#e8605d',
      green: '#9aad16',
      yellow: '#c99a1b',
      blue: '#4aa3e0',
      magenta: '#de6aa2',
      cyan: '#3fb5ab',
    },
    light: {
      background: '#fdf6e3',
      foreground: '#3f535a',
      mute: '#6c7c80',
      raise: '#dcd5bf',
      red: '#c22a27',
      green: '#5f6f00',
      yellow: '#8a6700',
      blue: '#1b6fae',
      magenta: '#b52a72',
      cyan: '#1b7a73',
    },
  },
]

export const paletteOf = (id: string) => PALETTES.find(p => p.id === id) ?? PALETTES[0]
export const colorsOf = (id: string, paper: boolean): Colors => paletteOf(id)[paper ? 'light' : 'dark']
