// Over the list of worktrees: one button for the folders of all done tickets, with the room that they take. Main looks at each before it goes
// (docs/architecture/done-folder.md), and what stays says why in its row.
import { Fragment, useEffect, useId, useState, type JSX } from 'react'
import { getApi } from '../api'
import { plural } from '../dashboard/change/parts'
import { cameByItself } from '../popout/front'
import { noRepeat } from '../terminal/presses'
import { removeAllDone, useRemovals } from './removals'

export interface DoneRow {
  path: string
  ticketId: string
  /** The clean-up command of its repo, which runs there first. */
  cleanup?: string
}

/** As the Finder counts: 1 GB is a thousand million bytes. */
const roomText = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`)

/** How much they take together, once each was measured: one after the other, and only while this is on screen. */
function useRoom(rows: readonly DoneRow[]): string | undefined {
  const ids = rows.map((r) => r.ticketId).join(' ')
  const [room, setRoom] = useState<{ ids: string; text: string }>()
  useEffect(() => {
    let isLive = true
    void (async () => {
      let sum = 0
      let isWhole = true
      for (const id of ids.split(' ').filter(Boolean)) {
        const bytes = await getApi()
          .worktrees.roomOf(id)
          .catch(() => null)
        if (!isLive) return
        if (bytes === null) isWhole = false
        else sum += bytes
      }
      if (sum > 0) setRoom({ ids, text: `${isWhole ? '' : 'at least '}${roomText(sum)}` })
    })()
    return () => void (isLive = false)
  }, [ids])
  return room?.ids === ids ? room.text : undefined
}

export function RemoveAll({ rows, onOver }: { rows: readonly DoneRow[]; onOver(): void }): JSX.Element | null {
  const all = useRemovals((s) => s.all)
  const isAtIt = all !== null && !all.isOver
  // While they go the list is not read again, and nothing is to be measured in a folder that goes.
  const room = useRoom(isAtIt ? [] : rows)
  const noteId = useId()
  if (rows.length === 0 && all === null) return null
  const commands = [...new Set(rows.flatMap((r) => r.cleanup ?? []))]
  const press = (): void => {
    if (!cameByItself()) void removeAllDone(rows).then(onOver)
  }
  return (
    <div className="wt-done" data-tour="done-folders">
      {(rows.length > 0 || isAtIt) && (
        <button type="button" className="btn" disabled={isAtIt} aria-describedby={commands.length > 0 ? noteId : undefined} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && press()}>
          {isAtIt ? `Removing ${Math.min(all.gone + all.stay + 1, all.of)} of ${all.of}…` : `Remove ${plural(rows.length, 'folder')} of done tickets${room === undefined ? '' : ` (${room})`}`}
        </button>
      )}
      {/* It can delete what is not in the folder, such as a database. */}
      {commands.length > 0 && (
        <p id={noteId} className="small">
          Your clean-up {commands.length === 1 ? 'command runs' : 'commands run'} there first:{' '}
          {commands.map((c, i) => (
            <Fragment key={c}>
              {i > 0 && ', '}
              <code>{c}</code>
            </Fragment>
          ))}
        </p>
      )}
      {all?.isOver ? (
        <p role="status" className="small">
          {plural(all.gone, 'folder')} {all.gone === 1 ? 'is' : 'are'} removed{all.stay === 0 ? '.' : `, ${plural(all.stay, 'folder')} ${all.stay === 1 ? 'stays. Its row says' : 'stay. Their rows say'} why.`}
        </p>
      ) : (
        <p className="muted small">Each goes only when nothing is lost by it. The branches and conversations stay, and Resume makes a folder again.</p>
      )}
    </div>
  )
}
