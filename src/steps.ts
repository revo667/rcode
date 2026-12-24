import type { ToolKind, ToolStatus } from './agents/types.ts'

export type Phase = 'think' | 'write' | 'code' | 'command'

export const PHASES: Record<Phase, string> = {
  think: 'Thinking',
  write: 'Writing',
  code: 'Writing code',
  command: 'Preparing command',
}

const LABELS = {
  read: ['Reading', 'Read', 'Read'],
  analyze: ['Analyzing', 'Analyzed', 'Analyze'],
  search: ['Searching', 'Searched', 'Search'],
  write: ['Writing', 'Wrote', 'Write'],
  edit: ['Editing', 'Edited', 'Edit'],
  remove: ['Deleting', 'Deleted', 'Delete'],
  move: ['Moving', 'Moved', 'Move'],
  pack: ['Packaging', 'Packaged', 'Package'],
  copy: ['Copying', 'Copied', 'Copy'],
  build: ['Building', 'Built', 'Build'],
  test: ['Testing', 'Tested', 'Test'],
  install: ['Installing', 'Installed', 'Install'],
  commit: ['Committing', 'Committed', 'Commit'],
  push: ['Pushing', 'Pushed', 'Push'],
  git: ['Git', 'Git', 'Git'],
  download: ['Downloading', 'Downloaded', 'Download'],
  web: ['Browsing', 'Browsed', 'Browse'],
  wait: ['Waiting', 'Waited', 'Wait'],
  plan: ['Planning', 'Planned', 'Plan'],
  agent: ['Subagent', 'Subagent', 'Subagent'],
  tool: ['Tool', 'Tool', 'Tool'],
  run: ['Running', 'Ran', 'Run'],
} as const

export type Step = keyof typeof LABELS

const EFFECTS: Step[] = ['push', 'commit', 'test', 'build', 'install', 'edit', 'write', 'pack', 'git', 'download', 'copy', 'move']

const KIND_STEPS: Record<ToolKind, Step> = {
  read: 'read',
  edit: 'edit',
  run: 'run',
  search: 'search',
  web: 'web',
  plan: 'plan',
  think: 'agent',
  other: 'tool',
}

const names = (text: string) => new Set(text.split(' '))

const SILENT = names('cd echo printf export set source . true false exit return test [ [[ : local read unset pwd shift trap declare typeset setopt mkdir chmod touch pushd popd break continue fi done esac ) } { kill pkill')
const PREFIX = names('if then else elif do while until ! time sudo env nohup command exec xcrun npx bunx caffeinate { (')
const SHELLS = names('sh bash zsh')
const READERS = names('cat head tail less more bat nl sed awk strings plutil xxd hexdump')
const SEARCHERS = names('grep egrep fgrep rg ag ack fd find mdfind locate')
const ANALYZERS = names('ls tree stat file wc du df ps pgrep lsof which whereis type diff cmp comm otool nm jq uniq sort cut tr sips mdls shasum md5 sw_vers uname date basename dirname realpath readlink id whoami column')
const BUILDERS = names('ninja tsc vite webpack rollup esbuild swiftc clang clang++ gcc g++ cc rustc javac gradle gradlew mvn eslint clippy')
const TESTERS = names('pytest jest vitest ctest mocha playwright')
const PACKAGERS = names('npm pnpm yarn bun')
const MANAGERS = names('pip pip3 brew apt apt-get gem uv')
const LOOKING = names('diff log show status blame branch rev-parse rev-list worktree remote ls-files describe reflog shortlog tag merge-base cat-file')

function withoutHeredocs(command: string): { shell: string; body: string } {
  const shell: string[] = []
  const body: string[] = []
  let end = ''
  for (const line of command.split('\n')) {
    if (end) {
      if (line.trim() === end) end = ''
      else body.push(line)
      continue
    }
    shell.push(line)
    end = line.match(/(?<!<)<<-?\s*\\?(['"]?)([A-Za-z_]\w*)\1/)?.[2] ?? ''
  }
  return { shell: shell.join('\n'), body: body.join('\n') }
}

interface Part {
  words: string[]
  piped: boolean
}

function partsOf(shell: string): Part[] {
  const parts: Part[] = []
  let words: string[] = []
  let word = ''
  let begun = false
  let quote = ''
  let piped = false
  const cut = () => {
    if (begun) words.push(word)
    word = ''
    begun = false
  }
  const close = (next: boolean) => {
    cut()
    if (words.length) parts.push({ words, piped })
    words = []
    piped = next
  }
  for (let i = 0; i < shell.length; i++) {
    const c = shell[i]
    if (quote) {
      if (c === quote) quote = ''
      else if (c === '\\' && quote === '"') word += shell[++i] ?? ''
      else word += c
    } else if (c === '"' || c === "'") {
      quote = c
      begun = true
    } else if (c === '\\') {
      if (shell[++i] !== '\n') word += shell[i] ?? ''
      begun = true
    } else if (c === '#' && !begun) {
      while (i + 1 < shell.length && shell[i + 1] !== '\n') i++
    } else if (c === '|' && shell[i + 1] !== '|') close(true)
    else if (c === '&' && (shell[i - 1] === '>' || shell[i + 1] === '>')) word += c
    else if (c === ';' || c === '\n' || c === '&' || c === '|') {
      close(false)
      if (shell[i + 1] === c) i++
    } else if (c === '(' || c === ')') {
      if (!begun) close(false)
      else word += c
    } else if (/\s/.test(c)) cut()
    else {
      word += c
      begun = true
    }
  }
  close(false)
  return parts
}

function scripted(verb: string | undefined): Step {
  if (!verb) return 'run'
  if (/test|spec|e2e/.test(verb)) return 'test'
  if (/build|lint|type|check|compile|bundle|format/.test(verb)) return 'build'
  return 'run'
}

function stepOfPart({ words, piped }: Part, body: string): Step | null {
  let at = 0
  while (at < words.length && (PREFIX.has(words[at]) || /^[A-Za-z_]\w*\+?=/.test(words[at]))) at++
  if (words[at] === 'timeout') at += 2
  if (words[at] === 'for' || words[at] === 'case' || at >= words.length) return null
  if (words[at] === 'xargs') {
    at++
    while (words[at]?.startsWith('-')) at++
    if (at >= words.length) return null
  }
  const name = words[at].split('/').pop()!
  const args = words.slice(at + 1)
  const verb = args.find(a => !a.startsWith('-') && !a.startsWith('+'))
  const has = (test: RegExp) => args.some(a => test.test(a))

  if (SHELLS.has(name)) {
    const script = args.findIndex(a => /^-\w*c$/.test(a))
    if (script >= 0) return commandStep(args[script + 1] ?? '')
    return scripted(verb)
  }
  if (/^(echo|printf|cat|tee)$/.test(name)) {
    const target = words.join(' ').match(/(?:^|[^0-9&])>>?\s*([^\s&]+)/)?.[1]
    if (name === 'tee' ? verb && !verb.startsWith('/dev/') : target && !target.startsWith('/dev/')) return 'write'
  }
  if (name === 'git') {
    const inner = args[0] === '-C' ? args.slice(2) : args
    const action = inner.find(a => !a.startsWith('-'))
    if (action === 'commit' || action === 'push') return action
    if (action === 'grep') return 'search'
    if (action === 'clone') return 'download'
    return !action || LOOKING.has(action) ? 'analyze' : 'git'
  }
  if ((name === 'sed' && has(/^(-[a-zA-Z]*i|--in-place)/)) || (name === 'perl' && has(/^-\w*i/))) return 'edit'
  if (name === 'find' && has(/^-delete$/)) return 'remove'
  if (name === 'curl' || name === 'wget') return name === 'wget' || has(/^(-[a-zA-Z]*[oO]|--output|--remote-name)$/) ? 'download' : piped ? null : 'web'
  if (/^python[\d.]*$/.test(name)) {
    if (args.includes('pytest') || args.includes('unittest')) return 'test'
    if (args.includes('pip')) return 'install'
    const code = body + words.join(' ')
    return /open\([^)]*,\s*['"][wa]|\.write_text\(|\.write\(/.test(code) ? 'edit' : 'run'
  }
  if (name === 'revo') return verb === 'devret' ? 'write' : 'run'
  if (name === 'unzip' || name === 'zipinfo') return 'analyze'
  if (name === 'tar') return has(/^-?\w*c/) ? 'pack' : 'analyze'
  if (name === 'zip' || name === 'hdiutil' || name === 'codesign') return 'pack'
  if (name === 'node') return args.includes('--test') ? 'test' : 'run'
  if (name === 'sleep') return Number.parseFloat(verb ?? '0') >= 10 ? 'wait' : null
  if (name === 'rm' || name === 'rmdir' || name === 'trash') return 'remove'
  if (name === 'mv') return 'move'
  if (name === 'cp' || name === 'ditto' || name === 'rsync') return 'copy'
  if (name === 'cmake') return has(/^--build$/) && has(/test/) ? 'test' : 'build'
  if (name === 'make' || name === 'just') return has(/test/) ? 'test' : 'build'
  if (name === 'xcodebuild') return args.includes('test') ? 'test' : 'build'
  if (name === 'cargo' || name === 'go' || name === 'swift' || name === 'dotnet') {
    if (verb === 'test' || verb === 'nextest') return 'test'
    if (verb === 'install' || verb === 'add' || verb === 'get') return 'install'
    return verb === 'run' ? 'run' : 'build'
  }
  if (PACKAGERS.has(name)) {
    if (!verb) return name === 'yarn' ? 'install' : 'run'
    if (/^(i|ci|install|add)$/.test(verb)) return 'install'
    if (/^(ls|list|view|outdated|why)$/.test(verb)) return 'analyze'
    return scripted(verb === 'run' ? args[args.indexOf('run') + 1] : verb)
  }
  if (MANAGERS.has(name)) return verb && /^(install|add|upgrade|sync)$/.test(verb) ? 'install' : 'analyze'
  if (name === 'tauri' || name === 'next' || name === 'docker') return verb === 'build' ? 'build' : 'run'
  if (TESTERS.has(name)) return 'test'
  if (BUILDERS.has(name)) return has(/^test$/) ? 'test' : 'build'
  if (piped || SILENT.has(name)) return null
  if (READERS.has(name)) return 'read'
  if (SEARCHERS.has(name)) return 'search'
  if (ANALYZERS.has(name)) return 'analyze'
  return /(^|[_-])tests?([_-]|$)/.test(name) ? 'test' : 'run'
}

export function commandStep(command: string): Step {
  const { shell, body } = withoutHeredocs(command)
  const steps = partsOf(shell).flatMap(p => stepOfPart(p, body) ?? [])
  const effect = EFFECTS.find(e => steps.includes(e))
  if (effect) return effect
  if (steps.includes('run')) return 'run'
  return steps.find(s => s !== 'remove') ?? steps[0] ?? 'run'
}

export function stepOf(tool: ToolKind, title: string, input = ''): Step {
  if (tool === 'run') return commandStep(input || title)
  if (tool === 'edit' && /^\+/m.test(input) && !/^(-|@@)/m.test(input)) return 'write'
  return KIND_STEPS[tool]
}

export const stepLabel = (step: Step, status: ToolStatus) => LABELS[step][{ running: 0, done: 1, failed: 2 }[status]]

export const stepTitle = (tool: ToolKind, title: string) =>
  tool === 'run' ? title.replace(/^cd\s+("[^"]*"|'[^']*'|(?:\\.|[^\s;&\\])+)\s*(;|&&)\s*(?=\S)/, '') : title
