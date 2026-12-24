import { api } from './bridge.ts'
import type { FileTab } from './model.ts'
import { get, persist, refreshGit, set, setIde, toast } from './store.ts'

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'))
export const inside = (root: string, path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path)

type Moved = (from: string, to: string) => void
const movers = new Set<Moved>()
export const onMove = (f: Moved) => void movers.add(f)

export function patchTab(path: string, patch: Partial<FileTab>) {
  setIde(w => ({ tabs: w.tabs.map(t => (t.path === path ? { ...t, ...patch } : t)) }))
}

export function openFile(path: string, root: string, line?: number) {
  const known = get().ide.tabs.find(t => t.path === path)
  setIde(w => ({
    tabs: known ? w.tabs : [...w.tabs, { path, root, dirty: false }],
    active: { ...w.active, [root]: path },
    page: 'files',
    ...(line ? { jump: { path, line } } : {}),
  }))
  set({ place: root, settings: false })
  persist()
}

export function closeTab(path: string) {
  setIde(w => {
    const tab = w.tabs.find(t => t.path === path)
    if (!tab) return {}
    const near = w.tabs.filter(t => t.root === tab.root)
    const at = near.indexOf(tab)
    const next = near[at + 1] ?? near[at - 1]
    const { [path]: _, ...problems } = w.problems
    return {
      problems,
      tabs: w.tabs.filter(t => t !== tab),
      active: w.active[tab.root] === path ? { ...w.active, [tab.root]: next?.path ?? null } : w.active,
    }
  })
  persist()
}

export async function loadDir(path: string) {
  try {
    const entries = await api.list(path)
    setIde(w => ({ dirs: { ...w.dirs, [path]: entries } }))
  } catch {
    setIde(w => {
      const { [path]: _, ...dirs } = w.dirs
      return { dirs }
    })
  }
}

export function toggleDir(root: string, path: string, open?: boolean) {
  const list = get().ide.expanded[root] ?? []
  const want = open ?? !list.includes(path)
  if (want === list.includes(path)) return
  setIde(w => ({ expanded: { ...w.expanded, [root]: want ? [...list, path] : list.filter(p => p !== path) } }))
  if (want) void loadDir(path)
  persist()
}

export function refreshTree(root: string) {
  const { expanded } = get().ide
  void loadDir(root)
  for (const path of expanded[root] ?? []) void loadDir(path)
}

export function startNaming(root: string, at: string, kind: 'file' | 'folder' | 'rename') {
  if (kind !== 'rename' && at !== root) toggleDir(root, at, true)
  setIde({ naming: { at, kind }, page: 'files' })
}

function follow(from: string, to: string) {
  const move = (p: string) => (p === from ? to : p.startsWith(`${from}/`) ? to + p.slice(from.length) : p)
  const { tabs } = get().ide
  for (const t of tabs) if (move(t.path) !== t.path) movers.forEach(f => f(t.path, move(t.path)))
  setIde(w => ({
    tabs: w.tabs.map(t => ({ ...t, path: move(t.path) })),
    active: Object.fromEntries(Object.entries(w.active).map(([r, p]) => [r, p && move(p)])),
    expanded: Object.fromEntries(Object.entries(w.expanded).map(([r, l]) => [r, l.map(move)])),
  }))
  persist()
}

export async function finishNaming(root: string, name: string) {
  const { naming } = get().ide
  setIde({ naming: null })
  const clean = name.trim().replace(/\/+$/, '')
  if (!naming || !clean) return
  const base = naming.kind === 'rename' ? parentOf(naming.at) : naming.at
  const path = `${base}/${clean}`
  if (path === naming.at) return
  try {
    if (naming.kind === 'rename') {
      await api.rename(naming.at, path)
      follow(naming.at, path)
    } else {
      await api.create(path, naming.kind === 'folder')
      if (naming.kind === 'file') openFile(path, root)
    }
  } catch (e) {
    toast(String(e))
  }
  refreshTree(root)
  void refreshGit(root)
}

export async function trash(root: string, path: string) {
  try {
    await api.trash(path)
    for (const t of get().ide.tabs) if (t.path === path || t.path.startsWith(`${path}/`)) closeTab(t.path)
    toast(`${nameOf(path)} moved to the Trash.`)
  } catch (e) {
    toast(`Couldn't move it to the Trash: ${e}`)
  }
  refreshTree(root)
  void refreshGit(root)
}

export function stepTab(root: string, by: number) {
  const { tabs, active } = get().ide
  const near = tabs.filter(t => t.root === root)
  if (near.length < 2) return
  const at = near.findIndex(t => t.path === active[root])
  openFile(near[(at + by + near.length) % near.length].path, root)
}
