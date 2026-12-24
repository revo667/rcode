import { api, installExtension } from './bridge.ts'
import { DEFAULTS_ON, EXTENSIONS, extensionById, isBuiltIn, type Extension } from './catalog.ts'
import { get, persist, set, toast } from './store.ts'

const programs = () => Object.fromEntries(EXTENSIONS.flatMap(e => (e.program ? [[e.id, e.program]] : [])))

export async function findTools() {
  set({ tools: await api.tools(programs()) })
}

export const isOn = (id: string, on: Record<string, boolean>, tools: Record<string, unknown>) => {
  const e = extensionById(id)
  if (!e) return false
  return isBuiltIn(e) ? (on[id] ?? DEFAULTS_ON.includes(id)) : !!tools[id] && (on[id] ?? false)
}

export const extensionOn = (id: string) => isOn(id, get().extensions, get().tools)

export function setExtension(id: string, on: boolean) {
  const other: Record<string, boolean> = on && id === 'vim' ? { emacs: false } : on && id === 'emacs' ? { vim: false } : {}
  set(s => ({ extensions: { ...s.extensions, ...other, [id]: on } }))
  persist()
}

const progress = (id: string, text: string | null) =>
  set(s => {
    const { [id]: _, ...rest } = s.installing
    return { installing: text === null ? rest : { ...rest, [id]: text } }
  })

export async function addExtension(e: Extension) {
  if (get().installing[e.id] !== undefined) return
  if (isBuiltIn(e) || get().tools[e.id]) return setExtension(e.id, true)
  if (!e.install) return toast(`${e.name} needs ${e.needs}.`)
  progress(e.id, 'Starting')
  try {
    await installExtension(e.id, e.install, line => progress(e.id, line))
    await findTools()
    if (!get().tools[e.id]) throw new Error('the program is missing after the install')
    setExtension(e.id, true)
    toast(`${e.name} is ready.`)
  } catch (error) {
    toast(`Couldn't install ${e.name}: ${String((error as Error)?.message ?? error)}`)
  } finally {
    progress(e.id, null)
  }
}

export async function removeExtension(e: Extension) {
  setExtension(e.id, false)
  if (!get().tools[e.id]?.ours) return
  try {
    await api.removeExtension(e.id)
    await findTools()
  } catch (error) {
    toast(`Couldn't remove ${e.name}: ${error}`)
  }
}
