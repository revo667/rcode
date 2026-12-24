import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDriver } from '../src/agents/index.ts'
import type { AgentId, Mode } from '../src/agents/types.ts'
import { spawnTransport } from '../test/spawn.ts'

const [agent, command, args, mode, model, text] = process.argv.slice(2)
const cwd = mkdtempSync(join(process.env.RCODE_TMP ?? tmpdir(), 'live-'))
const started = Date.now()
const log = (...a: unknown[]) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s`, ...a)
const transport = spawnTransport(command, JSON.parse(args), cwd)
let reply = ''
const done = (code: number) => {
  log('YANIT', JSON.stringify(reply))
  log('DOSYALAR', readdirSync(cwd).map(f => `${f}=${JSON.stringify(readFileSync(join(cwd, f), 'utf8'))}`))
  driver.close()
  setTimeout(() => process.exit(code), 200)
}
const driver = createDriver(
  agent as AgentId,
  transport,
  { cwd, mode: mode as Mode, model: model || undefined },
  e => {
    if (e.type === 'text') reply += e.delta
    else if (e.type === 'thought') return
    else if (e.type === 'models') log('models', e.current, e.effort, e.models.map(m => m.name).join(' | '))
    else if (e.type === 'commands') log('commands', e.commands.length)
    else if (e.type === 'session') log('session ok')
    else log(JSON.stringify(e).slice(0, 700))
    if (e.type === 'ask') driver.answer(e.ask.id, { choice: e.ask.choices.find(c => c.kind === 'allow')!.id })
    if (e.type === 'end') done(e.ok ? 0 : 1)
  },
)
setTimeout(() => (log('ZAMAN AŞIMI'), done(2)), 55000)
await driver.start()
if (text) await driver.prompt(text)
else done(0)
