export interface Server {
  program: string
  args: string[]
  languages: Record<string, string>
  options?: unknown
  settings?: Record<string, unknown>
}

export interface Extension {
  id: string
  name: string
  about: string
  group: 'language' | 'tool' | 'editor'
  servers?: Server[]
  program?: string
  format?: string[]
  install?: { program: string; args: string[] }
  needs?: string
  tip?: string
}

const npm = (...packages: string[]) => ({
  install: { program: 'npm', args: ['install', '--prefix', '{dir}', '--no-audit', '--no-fund', ...packages] },
  needs: 'Node.js',
})

const brew = (formula: string) => ({ install: { program: 'brew', args: ['install', formula] }, needs: 'Homebrew' })

const server = (program: string, args: string[], languages: Record<string, string>, extra: Partial<Server> = {}) => ({
  program,
  servers: [{ program, args, languages, ...extra }],
})

const CHECKED = { validate: true, lint: {}, format: {} }

export const EXTENSIONS: Extension[] = [
  {
    id: 'typescript',
    name: 'JavaScript and TypeScript',
    about: 'Also React and Node.js',
    group: 'language',
    ...npm('typescript-language-server', 'typescript@5'),
    ...server('typescript-language-server', ['--stdio'], {
      js: 'javascript',
      mjs: 'javascript',
      cjs: 'javascript',
      jsx: 'javascriptreact',
      ts: 'typescript',
      mts: 'typescript',
      cts: 'typescript',
      tsx: 'typescriptreact',
    }),
  },
  {
    id: 'python',
    name: 'Python',
    about: 'Type checks and completions by Pyright',
    group: 'language',
    ...npm('pyright'),
    ...server('pyright-langserver', ['--stdio'], { py: 'python', pyi: 'python' }, {
      settings: { python: { analysis: { autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: 'openFilesOnly' } } },
    }),
  },
  {
    id: 'web',
    name: 'HTML, CSS and JSON',
    about: 'Also SCSS and Less',
    group: 'language',
    ...npm('vscode-langservers-extracted'),
    program: 'vscode-html-language-server',
    servers: [
      { program: 'vscode-html-language-server', args: ['--stdio'], languages: { html: 'html', htm: 'html' }, options: { provideFormatter: true }, settings: { html: CHECKED, css: CHECKED, javascript: CHECKED } },
      { program: 'vscode-css-language-server', args: ['--stdio'], languages: { css: 'css', scss: 'scss', less: 'less' }, options: { provideFormatter: true }, settings: { css: CHECKED, scss: CHECKED, less: CHECKED } },
      { program: 'vscode-json-language-server', args: ['--stdio'], languages: { json: 'json', jsonc: 'jsonc' }, options: { provideFormatter: true }, settings: { json: { validate: { enable: true }, format: { enable: true } } } },
    ],
  },
  {
    id: 'cpp',
    name: 'C and C++',
    about: 'clangd, comes with Xcode',
    group: 'language',
    needs: 'Xcode or its command line tools',
    ...server('clangd', ['--background-index', '--log=error'], {
      c: 'c',
      h: 'cpp',
      cc: 'cpp',
      cpp: 'cpp',
      cxx: 'cpp',
      hh: 'cpp',
      hpp: 'cpp',
      m: 'objective-c',
      mm: 'objective-cpp',
    }),
  },
  {
    id: 'rust',
    name: 'Rust',
    about: 'rust-analyzer',
    group: 'language',
    install: { program: 'rustup', args: ['component', 'add', 'rust-analyzer'] },
    needs: 'rustup',
    ...server('rust-analyzer', [], { rs: 'rust' }),
  },
  {
    id: 'go',
    name: 'Go',
    about: 'gopls',
    group: 'language',
    install: { program: 'go', args: ['install', 'golang.org/x/tools/gopls@latest'] },
    needs: 'Go',
    ...server('gopls', [], { go: 'go', mod: 'go.mod' }),
  },
  {
    id: 'swift',
    name: 'Swift',
    about: 'sourcekit-lsp, comes with Xcode',
    group: 'language',
    needs: 'Xcode',
    ...server('sourcekit-lsp', [], { swift: 'swift' }),
  },
  {
    id: 'java',
    name: 'Java',
    about: 'Eclipse JDT, needs Java 21 or later',
    group: 'language',
    ...brew('jdtls'),
    ...server('jdtls', [], { java: 'java' }),
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    about: 'kotlin-language-server',
    group: 'language',
    ...brew('kotlin-language-server'),
    ...server('kotlin-language-server', [], { kt: 'kotlin', kts: 'kotlin' }),
  },
  {
    id: 'csharp',
    name: 'C#',
    about: 'csharp-ls',
    group: 'language',
    install: { program: 'dotnet', args: ['tool', 'install', '--tool-path', '{dir}/bin', 'csharp-ls'] },
    needs: 'the .NET SDK',
    ...server('csharp-ls', [], { cs: 'csharp' }),
  },
  {
    id: 'php',
    name: 'PHP',
    about: 'Intelephense',
    group: 'language',
    ...npm('intelephense'),
    ...server('intelephense', ['--stdio'], { php: 'php' }),
  },
  {
    id: 'ruby',
    name: 'Ruby',
    about: 'ruby-lsp',
    group: 'language',
    needs: 'gem install ruby-lsp',
    ...server('ruby-lsp', [], { rb: 'ruby', rake: 'ruby' }),
  },
  {
    id: 'dart',
    name: 'Dart and Flutter',
    about: 'Comes with the Dart SDK',
    group: 'language',
    needs: 'the Dart or Flutter SDK',
    ...server('dart', ['language-server'], { dart: 'dart' }),
  },
  {
    id: 'lua',
    name: 'Lua',
    about: 'lua-language-server',
    group: 'language',
    ...brew('lua-language-server'),
    ...server('lua-language-server', [], { lua: 'lua' }),
  },
  {
    id: 'bash',
    name: 'Shell scripts',
    about: 'bash-language-server',
    group: 'language',
    ...npm('bash-language-server'),
    ...server('bash-language-server', ['start'], { sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript' }),
  },
  {
    id: 'yaml',
    name: 'YAML',
    about: 'yaml-language-server',
    group: 'language',
    ...npm('yaml-language-server'),
    ...server('yaml-language-server', ['--stdio'], { yaml: 'yaml', yml: 'yaml' }),
  },
  {
    id: 'docker',
    name: 'Dockerfile',
    about: 'docker-langserver',
    group: 'language',
    ...npm('dockerfile-language-server-nodejs'),
    ...server('docker-langserver', ['--stdio'], { dockerfile: 'dockerfile' }),
  },
  {
    id: 'svelte',
    name: 'Svelte',
    about: 'svelte-language-server',
    group: 'language',
    ...npm('svelte-language-server'),
    ...server('svelteserver', ['--stdio'], { svelte: 'svelte' }),
  },
  {
    id: 'prettier',
    name: 'Prettier',
    about: 'Formats web files, JSON, YAML and Markdown when you save',
    group: 'tool',
    ...npm('prettier'),
    program: 'prettier',
    format: 'js mjs cjs jsx ts mts cts tsx css scss less html htm vue json jsonc yaml yml md mdx graphql'.split(' '),
  },
  {
    id: 'eslint',
    name: 'ESLint',
    about: 'Shows problems using the ESLint in your project',
    group: 'tool',
  },
  {
    id: 'ruff',
    name: 'Ruff',
    about: 'Checks Python and formats it when you save',
    group: 'tool',
    ...brew('ruff'),
    program: 'ruff',
    format: ['py', 'pyi'],
  },
  {
    id: 'format',
    name: 'Format on save',
    about: 'Uses the language support for Rust, Go, C++, Swift and others',
    group: 'tool',
  },
  { id: 'emmet', name: 'Emmet', about: 'Expands HTML and CSS shorthand with Tab', group: 'tool' },
  { id: 'preview', name: 'Markdown preview', about: 'Shows the page next to .md files', group: 'tool' },
  { id: 'blame', name: 'Line history', about: 'Who last changed the current line, and when', group: 'tool' },
  { id: 'autosave', name: 'Auto save', about: 'Saves a second after you stop typing', group: 'editor' },
  { id: 'wrap', name: 'Word wrap', about: 'Folds long lines to fit the window', group: 'editor' },
  { id: 'lens', name: 'Inline problems', about: 'Writes the message at the end of the line', group: 'editor' },
  { id: 'minimap', name: 'Minimap', about: 'A small overview of the file on the right', group: 'editor' },
  { id: 'guides', name: 'Indent guides', about: 'Thin lines that mark each block', group: 'editor' },
  { id: 'brackets', name: 'Bracket pairs', about: 'Each nesting level gets its own shade', group: 'editor' },
  { id: 'colors', name: 'Color swatches', about: 'Shows CSS colors next to their code', group: 'editor' },
  { id: 'todo', name: 'Todo highlight', about: 'Marks TODO, FIXME, HACK and BUG', group: 'editor' },
  { id: 'spaces', name: 'Trailing spaces', about: 'Marks spaces left at the end of lines', group: 'editor' },
  { id: 'vim', name: 'Vim keys', about: ':w saves the file', group: 'editor' },
  { id: 'emacs', name: 'Emacs keys', about: 'Replaces Vim keys while it is on', group: 'editor' },
]

export const extensionById = (id: string) => EXTENSIONS.find(e => e.id === id)
export const isBuiltIn = (e: Extension) => !e.program

export const DEFAULTS_ON = ['guides', 'emmet', 'format']

export function endingOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (/^(dockerfile|containerfile)(\.|$)/.test(name)) return 'dockerfile'
  if (/^\.(zshrc|bashrc|zprofile|bash_profile|profile|zshenv)$/.test(name)) return 'sh'
  if (/^\.(prettierrc|eslintrc|babelrc)$/.test(name)) return 'json'
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
}

export function serverFor(path: string): { extension: Extension; server: Server; language: string } | null {
  const ending = endingOf(path)
  for (const extension of EXTENSIONS)
    for (const s of extension.servers ?? []) if (Object.hasOwn(s.languages, ending)) return { extension, server: s, language: s.languages[ending] }
  return null
}

export const formatterFor = (path: string, on: (id: string) => boolean) =>
  EXTENSIONS.find(e => e.format?.includes(endingOf(path)) && on(e.id))
