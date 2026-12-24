import type { Sent } from './agents/types.ts'

export interface Attachment {
  id: string
  name: string
  path: string
  size: number
  folder?: boolean
  picture?: { path: string; mime: string }
  thumb?: string
}

export const MAX_FILES = 20
export const MAX_SIDE = 2000
export const MAX_PICTURE = 3.5 * 1024 * 1024

const READY: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}

const CONVERTED: Record<string, string> = {
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
}

const ending = (name: string) => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? ''

export const pictureType = (name: string): { mime: string; ready: boolean } | null => {
  const end = ending(name)
  if (READY[end]) return { mime: READY[end], ready: true }
  return CONVERTED[end] ? { mime: CONVERTED[end], ready: false } : null
}

export const kindOf = (a: Pick<Attachment, 'name' | 'folder'>) => (a.folder ? 'Folder' : ending(a.name).slice(0, 5).toUpperCase() || 'File')

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1000
  let i = 0
  while (value >= 999.5 && i < units.length - 1) {
    value /= 1000
    i++
  }
  return `${(value < 10 ? value.toFixed(1) : Math.round(value).toString())} ${units[i]}`
}

export const namesOf = (files: Pick<Attachment, 'name'>[]) => files.map(f => f.name).join(', ')

export function withFiles(text: string, files: Pick<Attachment, 'path' | 'folder' | 'picture'>[]): string {
  if (!files.length) return text
  const kind = (f: (typeof files)[number]) => (f.folder ? ' (folder)' : f.picture ? ' (image)' : '')
  return [
    text || 'Look at the files I attached.',
    ['Attached files:', ...files.map(f => `- ${f.path}${kind(f)}`)].join('\n'),
  ].join('\n\n')
}

export const pathsOf = (files: Attachment[]) => [...new Set(files.flatMap(f => [f.path, ...(f.picture ? [f.picture.path] : [])]))]

export async function sentFiles(files: Attachment[], read: (path: string) => Promise<string>): Promise<Sent> {
  const pictures = await Promise.all(
    files.flatMap(f => (f.picture ? [read(f.picture.path).then(data => ({ ...f.picture!, data }))] : [])),
  )
  return { paths: pathsOf(files), pictures }
}
