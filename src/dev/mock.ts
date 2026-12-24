import type { Backend } from '../bridge.ts'
import type { Thread } from '../model.ts'

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const HOME = '/Users/demo/Documents/Projects'

const notes = `# rise · revo667
## Son durum
### revo/fail-puani-048459 · 2026-12-23 13:40 · claude
@5c6c305b0 · 6 dosya commit edilmemiş
Hedef: Mixed modunda puan yalnız 3 fail olunca düşsün.
Yapıldı: Kurallar sunucudan geliyor, 379 test geçti.
Sıradaki: Windows paketi, sonra commit.

### main · 2026-12-22 22:42 · copilot
@6c85d8849 · 27 dosya commit edilmemiş
Hedef: Spec'e girip çıkınca freeze sayacı artmasın.
Sıradaki: HUD taşıması onay bekliyor.
`

const diff = `diff --git a/src/score.ts b/src/score.ts
--- a/src/score.ts
+++ b/src/score.ts
@@ -12,7 +12,9 @@ export function penalty
 export function penalty(fails: number, base: number) {
-  return fails > 0 ? base : 0
+  const steps = Math.floor(fails / FAILS_PER_PENALTY)
+  return steps * base
 }
`

const reply = `Ceza hesabı her fail'de çalışıyordu. Artık yalnızca **her üç fail'de bir** puan düşüyor.

- \`penalty\` eşiği \`FAILS_PER_PENALTY\` sabitinden okuyor
- Sunucu değeri gelmezse yedek olarak 3 kullanılıyor

\`\`\`ts
const steps = Math.floor(fails / FAILS_PER_PENALTY)
return steps * base
\`\`\`

Testlerin hepsi geçti. Commit atmadım.`

const files = [
  { path: 'src/score.ts', status: 'M', added: 2, removed: 1 },
  { path: 'src/rules/practice.ts', status: 'M', added: 14, removed: 6 },
  { path: 'test/score.test.ts', status: '??', added: 31, removed: 0 },
]

const channels = new Map<string, (e: any) => void>()
const answers = new Map<string, () => void>()

async function claudeTurn(id: string, prompt: string) {
  const out = (o: unknown) => channels.get(id)?.({ type: 'line', line: JSON.stringify(o) })
  const say = async (message: string, text: string) => {
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: message } } })
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } })
    for (const part of text.match(/[\s\S]{1,7}/g) ?? []) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } } })
      await wait(16)
    }
  }
  const think = async (message: string, text: string) => {
    out({ type: 'stream_event', event: { type: 'message_start', message: { id: message } } })
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking' } } })
    for (const part of text.match(/[\s\S]{1,9}/g) ?? []) {
      out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: part } } })
      await wait(30)
    }
  }
  const tool = async (tid: string, name: string, input: object, output: string, ms: number, error = false) => {
    out({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name } } })
    await wait(600)
    out({ type: 'assistant', message: { id: tid, content: [{ type: 'tool_use', id: tid, name, input }] } })
    await wait(ms)
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid, content: output, is_error: error }] } })
  }
  const n = Date.now()
  out({ type: 'system', subtype: 'init', session_id: 'demo' })
  await wait(500)
  if (/limit/.test(prompt)) return out({ type: 'result', subtype: 'success', is_error: true, result: 'Kullanım sınırına ulaştın. Sınır 18:00’de sıfırlanır.' })
  await think(`d${n}`, 'Ceza her fail için ayrı hesaplanıyor olabilir. Önce puan fonksiyonuna, sonra testlere bakmalıyım.')
  await say(`a${n}`, 'Önce puan hesabına ve testlere bakıyorum.')
  await tool(`t1${n}`, 'Read', { file_path: `${HOME}/rise/src/score.ts` }, 'export function penalty…', 500)
  await tool(`t2${n}`, 'Grep', { pattern: 'penalty\\(' }, 'src/score.ts:12\nsrc/rules/practice.ts:40', 500)
  await tool(`t5${n}`, 'Bash', { command: `cd ${HOME}/rise; git diff --stat; git log -3` }, 'src/score.ts | 3', 500)
  await tool(`t6${n}`, 'Write', { file_path: `${HOME}/rise/test/score.test.ts`, content: 'test(...)' }, 'ok', 700)
  await tool(`t3${n}`, 'Edit', { file_path: `${HOME}/rise/src/score.ts`, old_string: '  return fails > 0 ? base : 0', new_string: '  const steps = Math.floor(fails / FAILS_PER_PENALTY)\n  return steps * base' }, 'ok', 700)
  if (/izin/.test(prompt)) {
    out({ type: 'control_request', request_id: `ask${n}`, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'cmake --build build --target run_tests', description: 'Testleri çalıştır' }, permission_suggestions: [{}] } })
    await new Promise<void>(r => answers.set(id, r))
  }
  await tool(`t4${n}`, 'Bash', { command: 'cmake --build build --target run_tests', description: 'Testleri çalıştır' }, '379 test geçti', /uzun/.test(prompt) ? 60000 : 1600)
  await say(`b${n}`, reply)
  out({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.04, modelUsage: { x: { contextWindow: 200000 } } })
  out({ type: 'assistant', message: { id: `u${n}`, content: [], usage: { input_tokens: 62000 } } })
}

const model = (value: string, displayName: string, description: string) => ({
  value,
  displayName,
  description,
  resolvedModel: value,
  supportsEffort: true,
  supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
})

function line(id: string, agent: string, raw: string) {
  const m = JSON.parse(raw)
  const out = (o: unknown) => setTimeout(() => channels.get(id)?.({ type: 'line', line: JSON.stringify(o) }), 60)
  if (agent === 'claude') {
    if (m.request?.subtype === 'initialize')
      out({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: m.request_id,
          response: {
            models: [
              { ...model('default', 'Default', ''), resolvedModel: 'opus' },
              model('fable', 'Fable 5.2', 'En zor işler için'),
              model('opus', 'Opus 5.5', 'Karmaşık ve günlük işler'),
              model('sonnet', 'Sonnet 5.5', 'Basit işlerde en verimli'),
              model('haiku', 'Haiku 5.5', 'Hızlı yanıtlar'),
              model('claude-opus-5', 'Opus 5', 'Karmaşık ve günlük işler'),
            ],
            commands: [
              { name: '667devam', description: 'Başka bir yapay zekânın bıraktığı işi devam ettirir' },
              { name: '667devret', description: 'Şu anki işin durumunu revo667.md dosyasına yazar' },
              { name: 'code-review', description: 'Değişiklikleri inceler' },
            ],
          },
        },
      })
    else if (m.type === 'control_request') {
      out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } })
      if (m.request.subtype === 'interrupt') out({ type: 'result', subtype: 'error_during_execution', is_error: true })
    } else if (m.type === 'control_response') answers.get(id)?.()
    else if (m.type === 'user') {
      Object.assign(window, { sonMesaj: m.message.content })
      void claudeTurn(id, m.message.content.at(-1).text)
    }
    return
  }
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { agentCapabilities: {} } })
  else if (m.method === 'session/new')
    out({
      jsonrpc: '2.0',
      id: m.id,
      result: {
        sessionId: 's1',
        configOptions: [
          { id: 'model', category: 'model', currentValue: 'neon', options: [{ value: 'neon', name: 'Gemini Neon' }, { value: 'carbon', name: 'Gemini Carbon' }] },
          { id: 'thought_level', category: 'thought_level', currentValue: 'high', options: ['low', 'medium', 'high', 'xhigh'].map(value => ({ value, name: value })) },
        ],
      },
    })
  else if (m.method === 'session/prompt') {
    const update = (u: object) => out({ jsonrpc: '2.0', method: 'session/update', params: { update: u } })
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Devir notunu okudum, testlerden devam ediyorum.' } })
    setTimeout(() => out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } }), 2500)
  } else if (m.id) out({ jsonrpc: '2.0', id: m.id, result: {} })
}

const voices = new Map<string, { said: number; queue: { id: string; text: string }[]; busy: boolean }>()

function voice(id: string, raw: string) {
  const m = JSON.parse(raw)
  const v = voices.get(id)!
  const out = (o: unknown) => channels.get(id)?.({ type: 'line', line: JSON.stringify(o) })
  const hum = async (side: string, ms: number, alive: () => boolean) => {
    for (let t = 0; t < ms && alive(); t += 50) {
      out({ type: 'level', side, value: Math.abs(Math.sin(t / 170) * Math.sin(t / 61)) * 0.9 })
      await wait(50)
    }
  }
  const next = async () => {
    if (v.busy || !v.queue.length) return
    v.busy = true
    const line = v.queue[0]
    await hum('out', line.text.length * 55, () => v.queue[0] === line)
    v.busy = false
    if (v.queue[0] === line) {
      v.queue.shift()
      out({ type: 'spoken', id: line.id })
    }
    void next()
  }
  if (m.cmd === 'microphones')
    out({ type: 'microphones', system: 'BlackHole 2ch', microphones: ['Fifine Microphone', 'HyperX Cloud III Wireless', 'MacBook Pro Mikrofonu', 'BlackHole 2ch'].map(name => ({ id: name, name })) })
  if (m.cmd === 'voices') out({ type: 'voices', voices: [{ id: 'cem', name: 'Cem (Enhanced)', quality: 2 }, { id: 'yelda', name: 'Yelda', quality: 1 }] })
  if (m.cmd === 'hush') v.queue = []
  if (m.cmd === 'say') {
    v.queue.push(m)
    void next()
  }
  if (m.cmd === 'listen')
    void (async () => {
      await wait(300)
      out({ type: 'listening', cancels: true })
      await wait(1500)
      const words = 'Mixed modunda puan yalnız üç fail olunca düşsün'.split(' ')
      void hum('in', words.length * 260, () => channels.has(id))
      for (let i = 1; i <= words.length; i++) {
        await wait(260)
        out({ type: 'partial', text: words.slice(0, i).join(' ') })
      }
      await wait(1100)
      out({ type: 'heard', text: words.join(' ') })
    })()
}

const running = new Map<string, string>()
const saved = new Map<string, Thread>()

function picture() {
  const canvas = document.createElement('canvas')
  canvas.width = 2600
  canvas.height = 1500
  const ctx = canvas.getContext('2d')!
  const fill = ctx.createLinearGradient(0, 0, 2600, 1500)
  fill.addColorStop(0, '#e33')
  fill.addColorStop(1, '#27f')
  ctx.fillStyle = fill
  ctx.fillRect(0, 0, 2600, 1500)
  ctx.fillStyle = '#fff'
  ctx.font = '700 420px sans-serif'
  ctx.fillText('RISE', 760, 900)
  return canvas.toDataURL('image/png').split(',')[1]
}

const stored = new Map<string, string>()

const disk = new Map<string, string>()
const seed = (path: string, text: string) => disk.set(`${HOME}/rise/${path}`, text)
seed('src/score.ts', `import { FAILS_PER_PENALTY } from './rules/practice.ts'

export interface Penalty {
  steps: number
  points: number
}

// TODO: read the threshold from the server
export function penalty(fails: number, base: number): Penalty {
  const steps = Math.floor(fails / FAILS_PER_PENALTY)
  return { steps, points: steps * base }
}

export const label = (p: Penalty) => (p.steps > 0 ? \`-\${p.points} points\` : 'No penalty')
`)
seed('src/rules/practice.ts', 'export const FAILS_PER_PENALTY = 3\n')
seed('src/theme.css', ':root {\n  --accent: #ff5533;\n  --quiet: rgb(120 120 130);\n}\n')
seed('test/score.test.ts', "import { penalty } from '../src/score.ts'\n\ntest('three fails', () => {\n  expect(penalty(3, 5).points).toBe(5)\n})\n")
seed('README.md', '# rise\n\nA **rhythm** client.\n\n- fast\n- small\n')
seed('package.json', '{\n  "name": "rise",\n  "type": "module"\n}\n')
Object.assign(window, { disk })

const stampOf = (text: string) => String([...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))
const shells = new Map<string, { line: string; send: (e: unknown) => void; timer?: number; cwd: string }>()
const bytes = (text: string) => new TextEncoder().encode(text).buffer
const prompt = (cwd: string) => `\x1b[1;36m${cwd.split('/').pop()}\x1b[0m \x1b[32mmain\x1b[0m % `

function type(id: string, data: string) {
  const shell = shells.get(id)!
  for (const c of data) {
    if (c === '\x03') {
      clearInterval(shell.timer)
      shell.timer = undefined
      shell.line = ''
      shell.send({ type: 'process', name: 'zsh', busy: false })
      shell.send(bytes(`^C\r\n${prompt(shell.cwd)}`))
    } else if (c === '\r') {
      const line = shell.line.trim()
      shell.line = ''
      shell.send(bytes('\r\n'))
      if (line === 'dev') {
        let n = 0
        shell.send({ type: 'process', name: 'node', busy: true })
        shell.timer = window.setInterval(() => shell.send(bytes(`\x1b[33m[${++n}]\x1b[0m ready in ${n * 7} ms\r\n`)), 700)
        continue
      }
      if (line === 'exit') return shell.send({ type: 'exit', code: 0 })
      if (line === 'colors') shell.send(bytes([31, 32, 33, 34, 35, 36, 90].map(x => `\x1b[${x}mcolor ${x}\x1b[0m `).join('') + '\r\n'))
      else if (line) shell.send(bytes(`zsh: command not found: ${line}\r\n`))
      shell.send(bytes(prompt(shell.cwd)))
    } else if (c === '\x7f') {
      if (shell.line) shell.send(bytes('\b \b'))
      shell.line = shell.line.slice(0, -1)
    } else {
      shell.line += c
      shell.send(bytes(c))
    }
  }
}

const commands: Record<string, (a: any) => unknown> = {
  attention: () => null,
  agents_detect: () => [
    { id: 'claude', path: '/opt/homebrew/bin/claude', version: '2.1.348' },
    { id: 'codex', path: null, version: null },
    { id: 'antigravity', path: '/Users/demo/.gemini/bin/agy', version: '1.6.2' },
    { id: 'copilot', path: '/opt/homebrew/bin/copilot', version: '1.0.129' },
  ],
  discord_show: () => true,
  agent_update: async ({ agent }) => {
    await wait(1500)
    if (agent === 'copilot') throw new Error('no write permission to /opt/homebrew/lib')
    return { before: agent === 'claude' ? '2.1.348' : '1.6.2', after: agent === 'claude' ? '2.1.357' : '1.6.2', path: '/opt/homebrew/bin/x' }
  },
  tools_find: () => ({ cpp: { path: '/usr/bin/clangd', ours: false }, ...(stored.has('prettier') ? { prettier: { path: '/x/prettier', ours: true } } : {}) }),
  extension_install: async ({ session, id, events }) => {
    channels.set(session, events)
    void (async () => {
      for (const line of ['resolving packages', 'added 4 packages in 2s']) {
        await wait(900)
        events({ type: 'line', line })
      }
      if (id !== 'python') stored.set(id, '')
      events({ type: 'exit', code: id === 'python' ? 1 : 0 })
    })()
  },
  extension_remove: ({ id }) => void stored.delete(id),
  tool_run: async ({ input, args }) => args[0] === 'plugin' ? (await wait(1500), args[2] === 'nope' ? { code: 1, stdout: '', stderr: 'Plugin "nope" not found' } : { code: 0, stdout: `✔ Successfully installed plugin: ${args[2]} (scope: user)`, stderr: '' }) : ({ code: 0, stdout: input.replace(/ +$/gm, ''), stderr: '' }),
  git_blame: () => ({ author: 'Ada', time: Date.now() / 1000 - 3 * 86400, summary: 'Count fails in threes' }),
  unsaved_load: () => JSON.parse(localStorage.getItem('mock-unsaved') ?? '{}'),
  unsaved_save: ({ data }) => localStorage.setItem('mock-unsaved', JSON.stringify(data)),
  dir_list: ({ path }) => {
    const names = new Map<string, boolean>()
    for (const p of disk.keys())
      if (p.startsWith(`${path}/`)) {
        const [name, ...more] = p.slice(path.length + 1).split('/')
        names.set(name, more.length > 0)
      }
    return [...names].map(([name, folder]) => ({ name, path: `${path}/${name}`, folder })).sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
  },
  text_read: ({ path }) => {
    const text = disk.get(path)
    if (text === undefined) throw new Error('This file no longer exists.')
    return { text, stamp: stampOf(text) }
  },
  text_write: ({ path, text, expected }) => {
    if (expected && stampOf(disk.get(path) ?? '') !== expected) throw 'changed'
    disk.set(path, text)
    return stampOf(text)
  },
  text_stamp: ({ path }) => (disk.has(path) ? stampOf(disk.get(path)!) : null),
  path_create: ({ path, folder }) => void disk.set(folder ? `${path}/.keep` : path, ''),
  path_rename: ({ from, to }) => {
    for (const [p, text] of [...disk]) if (p === from || p.startsWith(`${from}/`)) (disk.delete(p), disk.set(to + p.slice(from.length), text))
  },
  path_trash: ({ path }) => {
    for (const p of [...disk.keys()]) if (p === path || p.startsWith(`${path}/`)) disk.delete(p)
  },
  project_files: ({ cwd }) => [...disk.keys()].filter(p => p.startsWith(cwd)).map(p => p.slice(cwd.length + 1)),
  project_search: ({ cwd, query }) =>
    [...disk].flatMap(([p, text]) => text.split('\n').flatMap((t, i) => (t.toLowerCase().includes(query.toLowerCase()) ? [{ path: p.slice(cwd.length + 1), line: i + 1, text: t }] : []))),
  term_open: ({ id, cwd, events }) => {
    shells.set(id, { line: '', send: events, cwd })
    setTimeout(() => {
      events(bytes(prompt(cwd)))
      events({ type: 'process', name: 'zsh', busy: false })
    }, 200)
  },
  term_write: ({ id, data }) => type(id, data),
  term_resize: () => null,
  term_ack: () => null,
  term_close: ({ id }) => {
    clearInterval(shells.get(id)?.timer)
    shells.delete(id)
  },
  copilot_models: () => ['gpt-6-luna'],
  projects_list: () => ['rise', 'website', 'tools'].map(name => ({ name, path: `${HOME}/${name}`, marked: name === 'rise', git: true })),
  project_add: ({ path }) => ({ name: 'yeni', path, marked: false, git: false }),
  git_status: () => ({ repo: true, branch: 'revo/fail-puani-048459', files }),
  git_diff: () => diff,
  revo_worktree: ({ cwd, name }) => `${cwd}/.revo667/worktrees/${name}`,
  revo_handoff: () => 'ok',
  revo_mark: () => 'ok',
  notes_read: ({ cwd }) => (cwd.includes('rise') ? { path: `${cwd}/revo667.md`, text: notes } : { path: null, text: '' }),
  notes_write: () => null,
  file_info: async ({ path }) => {
    await wait(300)
    const name = path.split('/').pop()
    return { path, name, size: name.endsWith('pdf') ? 1_840_000 : 412_000, folder: !name.includes('.') }
  },
  file_read: ({ path }) => stored.get(path) ?? picture(),
  attachment_save: ({ name, data }) => {
    const path = `${HOME}/ekler/${stored.size}/${name}`
    stored.set(path, data)
    return path
  },
  attachments_sweep: () => null,
  threads_load: () => [...saved.values()],
  thread_save: ({ id, data }) => void saved.set(id, data),
  thread_delete: ({ id }) => void saved.delete(id),
  settings_load: () => JSON.parse(localStorage.getItem('mock') ?? '{}'),
  settings_save: ({ data }) => localStorage.setItem('mock', JSON.stringify(data)),
  voice_start: ({ id, events }) => {
    voices.set(id, { said: 0, queue: [], busy: false })
    channels.set(id, events)
  },
  agent_usage: async ({ agent }) => {
    await wait(700)
    if (agent === 'claude')
      return {
        subscription_type: 'pro',
        rate_limits: {
          five_hour: { utilization: 38, resets_at: new Date(Date.now() + 8.4e6).toISOString() },
          seven_day: { utilization: 71, resets_at: new Date(Date.now() + 3.1e8).toISOString() },
        },
      }
    if (agent === 'antigravity')
      return {
        command: {
          data: {
            groups: [
              { name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.71, reset_time: new Date(Date.now() + 1.2e8).toISOString() }, { window: '5h', remaining_fraction: 0.93, reset_time: new Date(Date.now() + 1.5e7).toISOString() }] },
              { name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 1 }, { window: '5h', remaining_fraction: 1 }] },
            ],
          },
        },
      }
    return { quotaSnapshots: { premium_interactions: { entitlementRequests: 200, usedRequests: 98, remainingPercentage: 51.1, resetDate: '2027-01-01T00:00:00.000Z' } } }
  },
  session_start: ({ id, agent, events }) => {
    running.set(id, agent)
    channels.set(id, events)
  },
  session_send: ({ id, line: raw }) => (voices.has(id) ? voice(id, raw) : line(id, running.get(id)!, raw)),
  session_stop: ({ id }) => {
    channels.get(id)?.({ type: 'exit', code: 0 })
    channels.delete(id)
  },
}

export const mock: Backend = {
  invoke: async (command, args) => {
    const fn = commands[command]
    if (!fn) throw new Error(`sahte arka uçta yok: ${command}`)
    return fn(args) as never
  },
  channel: fn => fn,
  pickFolder: async () => `${HOME}/yeni`,
  pickFiles: async () => [`${HOME}/rise/ekran.png`, `${HOME}/rise/Sözleşme taslağı son hali.pdf`, `${HOME}/rise/src`],
  onDrag: async fn => Object.assign(window, { sürükle: fn }),
  openUrl: async () => {},
}
