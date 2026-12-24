import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Transport } from '../src/agents/types.ts'

export function spawnTransport(command: string, args: string[], cwd: string, env = process.env): Transport {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('CLAUDE')))
  const child = spawn(command, args, { cwd, env: clean, stdio: ['pipe', 'pipe', 'pipe'] })
  child.stdin.on('error', () => {})
  const out = createInterface({ input: child.stdout })
  const err = createInterface({ input: child.stderr })
  return {
    send: line => void child.stdin.write(line + '\n'),
    close: () => void child.kill(),
    onLine: fn => void out.on('line', fn),
    onStderr: fn => void err.on('line', fn),
    onExit: fn => void child.on('exit', fn),
  }
}
