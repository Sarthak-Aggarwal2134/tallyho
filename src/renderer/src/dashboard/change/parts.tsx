// What the cards of a change are made of: something that opens, and a file with its name first.
import { createContext, useContext, useId, useState, type JSX, type ReactNode } from 'react'
import { fileNameOf, folderOf } from '@shared/changePicture'
import type { ChangedFile, Dependant } from '@shared/changeImpact'
import type { Effect } from '@shared/summary'
import { plainText } from '@shared/sanitize'
import { Icon, type IconName } from '../../shell/Icon'
import { Some } from '../../shell/Some'
import { openLinkedFile } from '../why/FileChip'

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** The ticket's folder, and where a file that could not be opened is told of. */
export const Files = createContext<{ base: string | undefined; onError(message: string | null): void }>({ base: undefined, onError: () => undefined })

/** The words of each result, and a sign, as no state is told by colour alone. */
export const EFFECT: Record<Effect, { word: string; icon: IconName }> = {
  unclear: { word: 'Not clear yet', icon: 'circle-question-mark' },
  changes: { word: 'Changes', icon: 'pencil' },
  safe: { word: 'Safe', icon: 'check' }
}

/** A button with what it opens below it. */
export function Fold({ label, className, children }: { label: ReactNode; className?: string; children: ReactNode }): JSX.Element {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  return (
    <div className={`fold${className ? ` ${className}` : ''}${isOpen ? ' is-open' : ''}`}>
      <button type="button" className="fold-button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)}>
        <span className="fold-label">{label}</span>
        <Icon name="chevron-down" />
      </button>
      <div id={id} className="fold-body" hidden={!isOpen}>
        {isOpen && children}
      </div>
    </div>
  )
}

/** The file's name, which opens it, and its folder. One that is gone cannot be opened. */
export function FileName({ path, line, isGone = false, withFolder = true }: { path: string; line?: number | undefined; isGone?: boolean; withFolder?: boolean }): JSX.Element {
  const { base, onError } = useContext(Files)
  const whole = plainText(path)
  const [name, folder] = [plainText(fileNameOf(path)), plainText(folderOf(path))]
  return (
    <span className="file-name">
      {isGone ? (
        <span className="file-open is-gone">{name}</span>
      ) : (
        <button type="button" className="file-open" title={`Open ${whole}`} onClick={() => openLinkedFile({ path, ...(line !== undefined && { line }) }, base, onError)}>
          {name}
        </button>
      )}
      {withFolder && folder && <span className="file-folder">{folder}</span>}
    </span>
  )
}

const STATE: Record<ChangedFile['state'], string> = { new: 'New', changed: 'Changed', deleted: 'Deleted' }

/** New, changed or deleted, and how many lines. */
export const FileState = ({ file, isLive = false }: { file: ChangedFile; isLive?: boolean }): JSX.Element => (
  <span className="file-state">
    <span className={`file-word is-${file.state}`}>{STATE[file.state]}</span>
    {file.added !== undefined && file.removed !== undefined && (
      <span className="file-lines">
        <span aria-hidden="true">
          <span className="is-added">+{file.added}</span> <span className="is-removed">−{file.removed}</span>
        </span>
        <span className="sr-only">
          {plural(file.added, 'line')} added, {file.removed} removed
        </span>
      </span>
    )}
    {/* In one place, so that no row grows while Claude works. */}
    {isLive ? (
      <span className="file-open-work is-live">
        <span className="live-dot" aria-hidden="true" />
        Claude is at it now
      </span>
    ) : (
      file.uncommitted && <span className="file-open-work">Not committed yet</span>
    )}
  </span>
)

const FUNCTIONS = 6
/** "run(), again() and 4 more". */
export function functionsText(functions: Dependant['functions']): string {
  const names = functions.slice(0, FUNCTIONS).map((f) => plainText(f.name))
  return functions.length > FUNCTIONS ? `${names.join(', ')} and ${functions.length - FUNCTIONS} more` : names.join(', ')
}

const FIRST_FILES = 25
/** Files that rely on the change, with the functions that do. */
export const UsingFiles = ({ files, label, withFolder = false }: { files: readonly Dependant[]; label: string; withFolder?: boolean }): JSX.Element => (
  <Some list={files} first={FIRST_FILES} className="using-files" label={label}>
    {(f) => (
      <li key={f.path}>
        <FileName path={f.path} line={f.functions[0]?.line} withFolder={withFolder} />
        <span className="using-functions">{f.functions.length > 0 ? functionsText(f.functions) : 'imports it'}</span>
        {f.from.length > 0 && <From paths={f.from} />}
      </li>
    )}
  </Some>
)

const NAMES = 3
/** "a.ts, b.ts, c.ts and 4 more". */
export const listed = (names: readonly string[]): string => names.slice(0, NAMES).join(', ') + (names.length > NAMES ? ` and ${names.length - NAMES} more` : '')
/** "From retry.ts and export.ts": the relation in words, for a screen reader and wherever no line is drawn. */
export function From({ paths }: { paths: readonly string[] }): JSX.Element {
  return <span className="change-from">From {listed(paths.map((p) => plainText(fileNameOf(p))))}</span>
}

/** A name with how many files it stands for. */
export const Label = ({ name, count }: { name: string; count: number }): JSX.Element => (
  <>
    <span className="folder-name">{name}</span> <span className="change-count">{plural(count, 'file')}</span>
  </>
)
export const FolderLabel = ({ folder, count }: { folder: string; count: number }): JSX.Element => <Label name={folder ? plainText(folder) : 'Top folder'} count={count} />
