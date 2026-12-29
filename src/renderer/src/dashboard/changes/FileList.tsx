// The files of a change, by folder: what became of each, its lines, whether it was looked at, and how many comments it has.
import { useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import { fileNameOf, folderOf } from '@shared/changePicture'
import type { DiffFile } from '@shared/diff'
import { showUnseenName } from '@shared/sanitize'
import { Icon } from '../../shell/Icon'
import { plural } from '../change/parts'

const STATE = { new: ['A', 'New'], changed: ['M', 'Changed'], deleted: ['D', 'Deleted'] } as const

/** So many are drawn at first; and from so many on there is a field to look for one. */
const FIRST = 400
const SEARCHED = 12

export const stateWord = (f: DiffFile): string => (f.was !== undefined ? 'Renamed' : STATE[f.state][1])
const letterOf = (f: DiffFile): string => (f.was === undefined ? STATE[f.state][0] : 'R')

export const Counts = ({ added, removed }: { added?: number | undefined; removed?: number | undefined }): JSX.Element | null =>
  added === undefined || removed === undefined ? null : (
    <span className="file-counts">
      <span aria-hidden="true">
        {added > 0 && <span className="is-added">+{added}</span>} {removed > 0 && <span className="is-removed">−{removed}</span>}
      </span>
      <span className="sr-only">
        {plural(added, 'line')} added, {removed} removed
      </span>
    </span>
  )

/** `same`: what is to be said of a file that another ticket changes too. */
export function FileList({ files, open, comments, same, onOpen }: { files: readonly DiffFile[]; open: string | undefined; comments: ReadonlyMap<string, number>; same: ReadonlyMap<string, string>; onOpen(path: string): void }): JSX.Element {
  const [typed, setTyped] = useState('')
  const [isAll, setAll] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const words = typed.trim().toLowerCase()
  const found = useMemo(() => (words === '' ? files : files.filter((f) => f.path.toLowerCase().includes(words))), [files, words])
  const shown = isAll ? found : found.slice(0, FIRST)
  const folders = useMemo(() => {
    const by = new Map<string, DiffFile[]>()
    for (const f of shown) by.set(folderOf(f.path), [...(by.get(folderOf(f.path)) ?? []), f])
    return [...by]
  }, [shown])

  /** One stop for Tab: the arrows go from file to file. */
  const move = (e: KeyboardEvent): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const all = [...(list.current?.querySelectorAll<HTMLElement>('.changes-file') ?? [])]
    const i = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : i + (e.key === 'ArrowDown' ? 1 : -1)
    if (i === -1 || !all[to]) return
    e.preventDefault()
    all[to].focus()
  }
  const stop = shown.some((f) => f.path === open) ? open : shown[0]?.path

  return (
    <nav className="changes-files" aria-label="Changed files">
      {files.length > SEARCHED && <input type="search" className="changes-search" placeholder="Find a file" aria-label="Find a file" value={typed} onChange={(e) => setTyped(e.target.value)} />}
      <div ref={list} className="changes-list" onKeyDown={move}>
        {folders.map(([folder, some]) => (
          <div key={folder} role="group" aria-label={folder === '' ? 'Top folder' : showUnseenName(folder)}>
            {folder !== '' && (
              <p className="changes-folder" title={showUnseenName(folder)}>
                {/* From its end, as the last folder says most. */}
                <bdi>{showUnseenName(folder)}</bdi>
              </p>
            )}
            {some.map((f) => {
              const count = comments.get(f.path) ?? 0
              return (
                <button key={f.path} type="button" className={`changes-file${f.viewed === 'yes' ? ' is-viewed' : ''}`} aria-current={f.path === open} tabIndex={f.path === stop ? 0 : -1} title={showUnseenName(f.path)} onClick={() => onOpen(f.path)}>
                  <span className="changes-state" aria-hidden="true">
                    {letterOf(f)}
                  </span>
                  <span className="changes-name">{showUnseenName(fileNameOf(f.path))}</span>
                  <span className="sr-only">{stateWord(f)}</span>
                  {same.has(f.path) && (
                    <span className="changes-same" title={same.get(f.path)}>
                      <Icon name="files" />
                      <span className="sr-only">{same.get(f.path)}</span>
                    </span>
                  )}
                  {count > 0 && (
                    <span className="changes-comments">
                      <Icon name="message-square" />
                      {count}
                      <span className="sr-only">{count === 1 ? 'comment' : 'comments'}</span>
                    </span>
                  )}
                  <Counts added={f.added} removed={f.removed} />
                  <span className="changes-tick">
                    {f.viewed === 'yes' && <Icon name="check" />}
                    {f.viewed === 'older' && <span className="changes-older" title="It has changed since you ticked it" />}
                    {f.viewed && <span className="sr-only">{f.viewed === 'yes' ? 'viewed' : 'changed since you ticked it'}</span>}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
        {found.length === 0 && <p className="changes-hint">No file has that in its name.</p>}
        {found.length > shown.length && (
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setAll(true)}>
            Show all {found.length.toLocaleString('en-US')} files
          </button>
        )}
      </div>
    </nav>
  )
}
