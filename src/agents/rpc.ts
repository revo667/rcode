import type { Transport } from './types.ts'

export type Json = Record<string, any>

export class RpcError extends Error {
  code: number
  data: unknown
  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

export class Rpc {
  private next = 1
  private waiting = new Map<number | string, { ok: (v: any) => void; no: (e: Error) => void }>()
  private transport: Transport
  private versioned: boolean
  onNotify: (method: string, params: Json) => void = () => {}
  onRequest: (id: number | string, method: string, params: Json) => void = () => {}

  constructor(transport: Transport, versioned: boolean) {
    this.transport = transport
    this.versioned = versioned
    transport.onLine(line => this.receive(line))
  }

  private write(message: Json) {
    this.transport.send(JSON.stringify(this.versioned ? { jsonrpc: '2.0', ...message } : message))
  }

  private receive(line: string) {
    let m: Json
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if (typeof m !== 'object' || m === null) return
    if (m.method && m.id !== undefined) this.onRequest(m.id, m.method, m.params ?? {})
    else if (m.method) this.onNotify(m.method, m.params ?? {})
    else if (m.id !== undefined) {
      const w = this.waiting.get(m.id)
      this.waiting.delete(m.id)
      if (!w) return
      if (m.error) w.no(new RpcError(m.error.code ?? 0, errorText(m.error), m.error.data))
      else w.ok(m.result)
    }
  }

  request<T = any>(method: string, params: Json): Promise<T> {
    const id = this.next++
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params?: Json) {
    this.write(params ? { method, params } : { method })
  }

  reply(id: number | string, result: Json) {
    this.write({ id, result })
  }

  refuse(id: number | string, message: string) {
    this.write({ id, error: { code: -32601, message } })
  }

  fail(error: Error) {
    for (const w of this.waiting.values()) w.no(error)
    this.waiting.clear()
  }
}

function errorText(error: Json): string {
  const data = error.data
  const detail = typeof data === 'string' ? data : (data?.message ?? data?.details)
  const message = String(error.message ?? 'Unknown error')
  return detail && !message.includes(detail) ? `${message}: ${detail}` : message
}
