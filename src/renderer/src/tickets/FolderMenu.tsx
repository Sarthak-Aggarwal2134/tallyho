// What the heading of a folder offers with a right click, or the key for the menu, and the dialog that gives a folder of the user's own
// another name. An epic is Jira's: here nobody renames or deletes it.
import { useId, useState, type FormEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cleanFolderName, folderNameProblem, MAX_FOLDER_NAME } from '@shared/folders'
import { ChipMenu } from '../shell/ChipMenu'
import { PAGE_SHORTCUT } from '../shell/shortcuts'
import { useUi } from '../store'
import { Dialog } from './Dialog'
import { openFolderPage } from './folderPlace'
import { folderId, type Folder } from './folders'
import { renameFolder } from './moveTicket'
import { useMenuPlace } from './RowMenu'

interface Item {
  label: string
  note?: string
  run(): void
}

/** `onClose`: with true the heading is gone, and the keyboard has to go somewhere. */
export function FolderMenu({ listRef, folder, onNew, onRename, onDelete, onClose }: { listRef: RefObject<HTMLElement | null>; folder: Folder; onNew(): void; onRename(): void; onDelete(): void; onClose(isGone: boolean): void }) {
  const heading = useMenuPlace(listRef, `[data-group-id="${folderId(folder.key)}"] .group-toggle`, () => onClose(true))
  if (!heading) return null
  const items: Item[] = [
    { label: 'Open its page', note: PAGE_SHORTCUT, run: () => openFolderPage(folder.key) },
    { label: 'New ticket', note: 'It begins in this folder', run: onNew },
    ...(folder.isOwn
      ? [
          { label: 'Rename', run: onRename },
          { label: 'Delete folder', note: 'No ticket is deleted with it', run: onDelete }
        ]
      : [])
  ]
  return (
    <ChipMenu
      chip={heading}
      label={folder.title}
      onClose={(toHeading) => {
        onClose(false)
        if (toHeading) heading.focus()
      }}
    >
      {() =>
        items.map(({ label, note, run }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            // What comes of it gives the keyboard back to the heading, or finds it another place when that goes.
            onClick={() => {
              onClose(false)
              heading.focus()
              run()
            }}
          >
            <span className="jira-text">
              {label}
              {note && <span className="jira-needs">{note}</span>}
            </span>
          </button>
        ))
      }
    </ChipMenu>
  )
}

export function RenameFolder({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const own = useUi((s) => s.ownFolders)
  const [typed, setTyped] = useState(name)
  const [isGoing, setGoing] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const errorId = useId()
  const next = cleanFolderName(typed)
  const problem = folderNameProblem(next, own, id)
  // An empty field says by itself what is missing.
  const error = refusal ?? (next === '' ? undefined : problem)

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (isGoing || problem !== undefined) return
    if (next === name) return onClose()
    setGoing(true)
    const reason = await renameFolder(id, next)
    setGoing(false)
    if (reason === undefined) onClose()
    else setRefusal(reason)
  }

  return createPortal(
    <Dialog title="Rename folder" onClose={onClose}>
      <form className="form" onSubmit={(e) => void save(e)}>
        <label className="field">
          <span>
            Name <span className="muted">(at most {MAX_FOLDER_NAME} characters)</span>
          </span>
          <input
            data-first
            type="text"
            dir="auto"
            autoComplete="off"
            value={typed}
            aria-invalid={error !== undefined || undefined}
            aria-describedby={error === undefined ? undefined : errorId}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setTyped(e.target.value)
              setRefusal(null)
            }}
          />
        </label>
        {error !== undefined && (
          <p id={errorId} className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={problem !== undefined || isGoing}>
            Rename
          </button>
        </div>
      </form>
    </Dialog>,
    document.body
  )
}
