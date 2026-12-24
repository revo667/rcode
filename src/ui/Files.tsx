import { attachPaths, setFiles } from '../attach.ts'
import { api } from '../bridge.ts'
import { kindOf, sizeText, type Attachment } from '../files.ts'
import { get, placeOf, set, useStore } from '../store.ts'
import { shellQuote } from '../terminals.ts'
import { openFile } from '../workbench.ts'
import { Icon } from './bits.tsx'

export function listenForDrops() {
  return api.onDrag(e => {
    if (e.type === 'drop') {
      set({ dropping: false, settings: false })
      const { view } = get()
      if (view === 'ai') attachPaths(e.paths)
      else if (view === 'terminal') void import('./screen.ts').then(m => m.activeScreen()?.paste(`${e.paths.map(shellQuote).join(' ')} `))
      else {
        const root = placeOf(get())
        if (root) for (const path of e.paths) openFile(path, root)
      }
    } else if (get().dropping !== (e.type === 'over')) set({ dropping: e.type === 'over' })
  })
}

function FileCard({ file, onRemove }: { file: Attachment; onRemove?: () => void }) {
  const detail = file.folder ? 'Folder' : `${kindOf(file)}, ${sizeText(file.size)}`
  return (
    <li className={file.thumb ? 'attachment picture' : 'attachment'} title={`${file.path}\n${detail}`}>
      {file.thumb ? (
        <img src={file.thumb} alt={file.name} draggable={false} />
      ) : (
        <>
          <Icon name={file.folder ? 'folder' : 'file'} size={18} />
          <span>
            <strong>{file.name}</strong>
            <span>{detail}</span>
          </span>
        </>
      )}
      {onRemove && (
        <button className="detach" aria-label={`Remove ${file.name}`} title="Remove" onClick={onRemove}>
          <Icon name="close" size={11} />
        </button>
      )}
    </li>
  )
}

export function FileList({ files }: { files: Attachment[] }) {
  return (
    <ul className="attachments sent" aria-label="Attached files">
      {files.map(f => (
        <FileCard key={f.id} file={f} />
      ))}
    </ul>
  )
}

const NONE: Attachment[] = []

export function useFiles(key: string) {
  const files = useStore(s => s.attachments[key]) ?? NONE
  const busy = useStore(s => !!s.attaching[key])
  return { files, busy }
}

export function Tray({ slot }: { slot: string }) {
  const { files, busy } = useFiles(slot)
  if (!files.length && !busy) return null
  return (
    <ul className="attachments tray" aria-label="Files to attach" aria-busy={busy}>
      {files.map(f => (
        <FileCard key={f.id} file={f} onRemove={() => setFiles(slot, all => all.filter(x => x.id !== f.id))} />
      ))}
      {busy && <li className="attachment wait" role="status" aria-label="Preparing file" />}
    </ul>
  )
}
