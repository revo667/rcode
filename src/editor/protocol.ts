type Settings = Record<string, unknown> | undefined

export const uriOf = (path: string) => `file://${path.split('/').map(encodeURIComponent).join('/')}`

export const pathOf = (uri: string) => {
  const raw = uri.replace(/^file:\/\//, '')
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const folder = (root: string) => ({ uri: uriOf(root), name: root.split('/').at(-1)! })

const section = (settings: Settings, name?: string) =>
  name ? (name.split('.').reduce<any>((o, k) => o?.[k], settings) ?? null) : (settings ?? null)

export function replyTo(raw: string, root: string, settings: Settings): string | null {
  if (!raw.includes('"method"') || !raw.includes('"id"')) return null
  const m = JSON.parse(raw)
  if (!m.method || m.id === undefined) return null
  const answer = (result: unknown) => JSON.stringify({ jsonrpc: '2.0', id: m.id, result })
  if (m.method === 'workspace/configuration')
    return answer((m.params?.items ?? []).map((i: { section?: string }) => section(settings, i.section)))
  if (m.method === 'workspace/workspaceFolders') return answer([folder(root)])
  if (m.method === 'workspace/applyEdit') return answer({ applied: false })
  if (/registerCapability$|workDoneProgress\/create$|\/refresh$|showMessageRequest$/.test(m.method)) return answer(null)
  return null
}

export function outgoing(message: string, root: string, settings: Settings): string[] {
  if (message.includes('"method":"initialized"') && settings)
    return [message, JSON.stringify({ jsonrpc: '2.0', method: 'workspace/didChangeConfiguration', params: { settings } })]
  if (!message.includes('"method":"initialize"')) return [message]
  const m = JSON.parse(message)
  m.params.workspaceFolders = [folder(root)]
  m.params.capabilities.workspace = { ...m.params.capabilities.workspace, configuration: true, workspaceFolders: true }
  return [JSON.stringify(m)]
}
