import { AcpDriver } from './acp.ts'
import { ClaudeDriver } from './claude.ts'
import { CodexDriver } from './codex.ts'
import type { AgentId, Driver, Emit, Options, Transport } from './types.ts'

export function createDriver(agent: AgentId, transport: Transport, options: Options, emit: Emit): Driver {
  switch (agent) {
    case 'claude':
      return new ClaudeDriver(transport, options, emit)
    case 'codex':
      return new CodexDriver(transport, options, emit)
    case 'antigravity':
      return new AcpDriver('Antigravity', transport, options, emit)
    case 'copilot':
      return new AcpDriver('Copilot', transport, options, emit)
  }
}
