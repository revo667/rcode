import { api } from './bridge.ts'
import { MAX_FILES, MAX_PICTURE, MAX_SIDE, pictureType, type Attachment } from './files.ts'
import { uid } from './model.ts'
import { get, set, toast } from './store.ts'

const THUMB = 320
const PASTE_LIMIT = 25 * 1024 * 1024

const working = new Map<string, Set<Promise<unknown>>>()

export const keyNow = () => get().active ?? 'new'

export function setFiles(key: string, change: (files: Attachment[]) => Attachment[]) {
  set(s => ({ attachments: { ...s.attachments, [key]: change(s.attachments[key] ?? []) } }))
}

export function takeFiles(key: string): Attachment[] {
  const files = get().attachments[key] ?? []
  if (files.length) setFiles(key, () => [])
  return files
}

export async function filesReady(key: string) {
  while (working.get(key)?.size) await Promise.allSettled([...working.get(key)!])
}

function track(key: string, work: Promise<unknown>) {
  const list = working.get(key) ?? new Set()
  working.set(key, list)
  list.add(work)
  set(s => ({ attaching: { ...s.attaching, [key]: list.size } }))
  void work.finally(() => {
    list.delete(work)
    set(s => ({ attaching: { ...s.attaching, [key]: list.size } }))
  })
}

function decode(source: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const image = new Image()
    image.onload = () => ok(image)
    image.onerror = () => no(new Error("couldn't open the image"))
    image.src = source
  })
}

function draw(image: HTMLImageElement, side: number, mime: string, quality: number): string {
  const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d')!
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(mime, quality)
}

const body = (url: string) => url.slice(url.indexOf(',') + 1)
const weight = (url: string) => body(url).length * 0.75

async function prepare(path: string): Promise<Attachment> {
  const info = await api.fileInfo(path)
  const file: Attachment = { id: uid(), name: info.name, path, size: info.size, ...(info.folder ? { folder: true } : {}) }
  const type = info.folder ? null : pictureType(info.name)
  if (!type) return file
  try {
    const image = await decode(`data:${type.mime};base64,${await api.fileRead(path)}`)
    if (!image.naturalWidth) return file
    const thumb = draw(image, THUMB, 'image/jpeg', 0.8)
    const large = Math.max(image.naturalWidth, image.naturalHeight) > MAX_SIDE || info.size > MAX_PICTURE
    if (type.ready && !large) return { ...file, thumb, picture: { path, mime: type.mime } }
    let url = type.mime === 'image/jpeg' ? '' : draw(image, MAX_SIDE, 'image/png', 1)
    if (!url || weight(url) > MAX_PICTURE) url = draw(image, MAX_SIDE, 'image/jpeg', 0.88)
    const mime = url.slice(5, url.indexOf(';'))
    const name = `${info.name.replace(/\.[^.]+$/, '')}.${mime === 'image/png' ? 'png' : 'jpg'}`
    return { ...file, thumb, picture: { path: await api.saveAttachment(name, body(url)), mime } }
  } catch {
    return file
  }
}

export function attachPaths(paths: string[], key = keyNow()) {
  if (!paths.length) return
  const work = Promise.allSettled(paths.map(prepare)).then(results => {
    const added = results.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []))
    const failed = results.find(r => r.status === 'rejected')
    let full = false
    setFiles(key, old => {
      const fresh = added.filter((f, i) => !old.some(o => o.path === f.path) && added.findIndex(x => x.path === f.path) === i)
      full = old.length + fresh.length > MAX_FILES
      return [...old, ...fresh].slice(0, MAX_FILES)
    })
    if (failed?.status === 'rejected') toast(`Couldn't attach: ${failed.reason}`)
    else if (full) toast(`A message can hold up to ${MAX_FILES} files.`)
  })
  track(key, work)
}

const readBlob = (blob: Blob) =>
  new Promise<string>((ok, no) => {
    const reader = new FileReader()
    reader.onload = () => ok(body(String(reader.result)))
    reader.onerror = () => no(reader.error)
    reader.readAsDataURL(blob)
  })

export function attachBlobs(blobs: File[], key = keyNow()) {
  const small = blobs.filter(b => b.size <= PASTE_LIMIT)
  if (small.length < blobs.length) toast("The pasted file is over 25 MB. Drag it in instead.")
  if (!small.length) return
  const work = Promise.all(small.map(async b => api.saveAttachment(b.name || 'image.png', await readBlob(b))))
    .then(paths => attachPaths(paths, key))
    .catch(e => toast(`Couldn't attach: ${e}`))
  track(key, work)
}

export async function pickFiles() {
  const key = keyNow()
  attachPaths(await api.pickFiles(), key)
}

export function pasted(data: DataTransfer | null): File[] {
  if (!data?.files.length) return []
  return data.types.includes('text/html') && data.getData('text/plain').trim() ? [] : [...data.files]
}
