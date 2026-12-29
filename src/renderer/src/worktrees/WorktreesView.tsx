import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import type { WorktreeHealth, WorktreeInfo } from '@shared/ipc'
import type { RepoSettings } from '@shared/settings'
import { doneFolderWords } from '@shared/doneFolder'
import { ticketLabel } from '@shared/slackThread'
import { shorten } from '@shared/text'
import { isTakenOver, WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { selectDone, selectStatus, ticketWith, useUi } from '../store'
import { EmptyState } from '../onboarding/EmptyState'
import { useAddRepo } from '../onboarding/useAddRepo'
import { cameByItself } from '../popout/front'
import { Dialog } from '../tickets/Dialog'
import { StatusBadge } from '../tickets/StatusBadge'
import { sameRepo } from '../util/repoPath'
import { statusWords } from '../util/statusWords'
import { RemoveAll, type DoneRow } from './RemoveAll'
import { useDoneFolders } from './doneFolders'
import { forgetRefusals, keepFolder, removeFolder, useRemovals } from './removals'

/** A menu is as wide as its longest line, and a Slack message may be a long one. */
const MENU_CHARS = 100
const menuLabel = (t: Ticket): string => (t.source === 'slack' ? shorten(ticketLabel(t), MENU_CHARS) : t.title)

const NO_EVENTS: never[] = []

type Row = WorktreeInfo & { health: WorktreeHealth; ticketId?: string; ownFolder?: boolean; isUsers?: true; ofDone?: true }
type RepoState = { rows: Row[]; left: string[] } | { error: string }

const baseName = (p: string): string => p.split('/').filter(Boolean).pop() ?? p

function relativePath(repo: string, path: string): string {
  const prefix = repo.endsWith('/') ? repo : `${repo}/`
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

/** Health as short chips; "clean" only when nothing is pending and an upstream exists. A missing folder has no other health. */
export function healthChips(h: WorktreeHealth): Array<{ text: string; warn: boolean }> {
  if (h.missing) return [{ text: 'folder missing', warn: true }]
  const chips: Array<{ text: string; warn: boolean }> = []
  if (h.halfDone) chips.push({ text: `${h.halfDone.what} half done`, warn: true })
  if (h.dirty) {
    const n = h.changes
    chips.push({ text: n === undefined ? 'uncommitted changes' : `${n} uncommitted ${n === 1 ? 'change' : 'changes'}`, warn: true })
  }
  if (h.unpushed !== null && h.unpushed > 0) chips.push({ text: `${h.unpushed} unpushed`, warn: true })
  if (!h.hasUpstream) chips.push({ text: 'no upstream', warn: false })
  if (chips.length === 0) chips.push({ text: 'clean', warn: false })
  return chips
}

/**
 * Main is the authority: it resolves real paths and rejects a mismatch. This only trims the list. A ticket keeps the name of a folder
 * that was removed or deleted, so what counts is whether one of the repo's worktrees is its own and there.
 */
function adoptChoices(tickets: Record<string, Ticket>, repo: string, rows: Row[]): Ticket[] {
  const hasFolder = (t: Ticket): boolean => t.worktreePath !== undefined && (t.startMode === 'no-copy' || isTakenOver(t) || rows.some((r) => r.ticketId === t.id && !r.health.missing))
  return Object.values(tickets)
    .filter((t) => t.id !== WATCHER_TICKET_ID && !hasFolder(t) && !t.done && (t.repoPath === undefined || sameRepo(t.repoPath, repo)))
    .sort((a, b) => a.key.localeCompare(b.key))
}

function AdoptDialog({ repo, row, rows, onClose, onDone }: { repo: string; row: Row; rows: Row[]; onClose(): void; onDone(): void }) {
  const tickets = useUi((s) => s.tickets)
  const upsert = useUi((s) => s.upsertTicket)
  const choices = adoptChoices(tickets, repo, rows)
  const [ticketId, setTicketId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const chosen = choices.find((t) => t.id === ticketId)

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      upsert(await getApi().worktrees.adopt(ticketId, repo, row.path))
      onDone()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Dialog title="Adopt worktree" onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <p>
          Give <code>{relativePath(repo, row.path)}</code> to a ticket that has no worktree.
        </p>
        {choices.length === 0 ? (
          <p className="muted">No tickets without a worktree for this repo.</p>
        ) : (
          <label className="field">
            <span>Ticket</span>
            <select value={ticketId} onChange={(e) => setTicketId(e.target.value)}>
              <option value="">Choose a ticket…</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.key}: {menuLabel(t)}
                </option>
              ))}
            </select>
          </label>
        )}
        {chosen?.worktreePath !== undefined && (
          <p className="note" role="status">
            {chosen.key} had another folder. After this, Resume cannot bring that one back, and Start begins a new conversation here.
          </p>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !ticketId}>
            Adopt
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/** The clean-up command has failed: what it printed, and whether the folder is to go all the same. */
function CleanupFailed({ repo, row, output, isSetUpAgain, onKeep, onRemove }: { repo: string; row: Row; output: string; isSetUpAgain: boolean; onKeep(): void; onRemove(): void }) {
  return (
    <Dialog title="The clean-up command failed" onClose={onKeep}>
      <p>
        <code>{relativePath(repo, row.path)}</code> is still there. {output === '' ? 'It printed nothing.' : 'It printed:'}
      </p>
      {output !== '' && (
        <pre className="wt-output" tabIndex={0} role="region" aria-label="What it printed">
          {output}
        </pre>
      )}
      {isSetUpAgain && <p>If you keep it, the next Resume runs your setup command again.</p>}
      <p>If you remove the folder anyway, whatever the command should have deleted stays, such as a database or a container.</p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onKeep}>
          Keep the folder
        </button>
        <button type="button" className="btn btn-danger" onClick={onRemove}>
          Remove anyway
        </button>
      </div>
    </Dialog>
  )
}

function RemoveDialog({ repo, row, cleanup, onClose, onConfirm }: { repo: string; row: Row; cleanup: string | undefined; onClose(): void; onConfirm(): void }) {
  // Resume makes no folder outside the app's own place, and a ticket that was never started has none.
  const canComeBack = useUi((s) => ticketWith(s, row.ticketId)?.sessionId !== undefined) && (row.ownFolder === true || relativePath(repo, row.path).startsWith('.claude/worktrees/'))
  const { halfDone } = row.health
  return (
    <Dialog title="Remove worktree" onClose={onClose}>
      <p>
        Remove worktree <code>{relativePath(repo, row.path)}</code>? The branch <code>{row.branch ?? halfDone?.branch ?? '(detached)'}</code> is kept.
      </p>
      {cleanup && !row.health.missing && (
        <p>
          Your clean-up command runs there first: <code>{cleanup}</code>
        </p>
      )}
      {/* Always: the list may be old, and a folder on a drive may be back by now. */}
      <p>Files that git ignores in this folder, such as .env, are deleted too.</p>
      {halfDone && (
        <p>
          A {halfDone.what} is half done in it. That will not come back
          {halfDone.branch === undefined ? (
            '.'
          ) : (
            <>
              : its branch <code>{halfDone.branch}</code> stays as it was before.
            </>
          )}
        </p>
      )}
      {canComeBack && <p>You can bring the folder back later with Resume on its ticket.</p>}
      {row.health.missing && <p>This folder is not there now. If it is on a drive, connect it first: what is staged in it would be lost.</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" onClick={onConfirm}>
          Remove
        </button>
      </div>
    </Dialog>
  )
}

function WorktreeRow({
  repo,
  row,
  hasCleanup,
  onAdopt,
  onRemove
}: {
  repo: string
  row: Row
  hasCleanup: boolean
  onAdopt(): void
  onRemove(): void
}) {
  const ticket = useUi((s) => ticketWith(s, row.ticketId))
  const status = useUi((s) => (row.ticketId ? selectStatus(s, row.ticketId) : null))
  const isDone = useUi((s) => selectDone(s, row.ticketId ?? ''))
  const events = useUi((s) => s.events[row.ticketId ?? '']) ?? NO_EVENTS
  const words = useMemo(() => (status ? statusWords(status, events, isDone) : ''), [status, events, isDone])
  const select = useUi((s) => s.select)
  const setView = useUi((s) => s.setView)
  const label = ticket?.key ?? row.ticketId
  const refusal = useRemovals((s) => s.refusals[row.path])
  const isGoing = useRemovals((s) => row.path in s.going)
  const kept = useDoneFolders((s) => s[row.ticketId ?? ''])

  return (
    <tr className="wt-row">
      <td data-label="Path">
        {row.isMain ? <strong>main folder</strong> : <code>{relativePath(repo, row.path)}</code>}
        {refusal && (
          <p className="inline-error wt-refusal" role="alert">
            Not removed: {refusal}
          </p>
        )}
        {!refusal && !isGoing && kept?.is === 'stays' && <p className="muted small wt-refusal">{doneFolderWords(kept).replace('Done. ', '')}</p>}
        {isGoing && (
          <p className="muted small wt-refusal" role="status">
            {hasCleanup && !row.health.missing ? 'Cleaning up and removing…' : 'Removing…'}
          </p>
        )}
      </td>
      <td data-label="Branch">{row.branch ? <code>{row.branch}</code> : <span className="muted">detached</span>}</td>
      <td data-label="Ticket">
        {row.ticketId ? (
          <button
            type="button"
            className="btn btn-small"
            aria-label={`Open ticket ${label}`}
            onClick={() => {
              select(row.ticketId ?? null)
              setView('dashboard')
            }}
          >
            {label}
          </button>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td data-label="Status">{status ? <StatusBadge status={status} words={words} /> : <span className="muted">—</span>}</td>
      <td data-label="Health">
        <span className="wt-chips">
          {healthChips(row.health).map((c) => (
            <span key={c.text} className={`wt-chip${c.warn ? ' is-warn' : ''}`}>
              {c.text}
            </span>
          ))}
          {/* You began a session there yourself: the app never removes it. */}
          {row.isUsers && !row.isMain && (
            <span className="wt-chip" title="You began a session here yourself, so the app never removes it">
              your own folder
            </span>
          )}
        </span>
      </td>
      <td data-label="Actions" className="wt-actions">
        {!row.ticketId && !row.isMain && !row.isUsers && !row.health.missing && !isGoing && (
          <button type="button" className="btn btn-small" onClick={onAdopt}>
            Adopt…
          </button>
        )}
        {!row.isMain && !row.isUsers && !isGoing && (
          <button type="button" className="btn btn-small" onClick={onRemove}>
            Remove
          </button>
        )}
      </td>
    </tr>
  )
}

export function WorktreesView() {
  const [repos, setRepos] = useState<RepoSettings[] | null>(null)
  const [state, setState] = useState<Record<string, RepoState>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [adopting, setAdopting] = useState<{ repo: string; row: Row; rows: Row[] } | null>(null)
  const [removing, setRemoving] = useState<{ repo: string; row: Row } | null>(null)
  const [tick, setTick] = useState(0)
  const setView = useUi((s) => s.setView)
  const asks = useRemovals((s) => s.asks)
  /** The done tickets whose folder has gone by itself. */
  const gone = useDoneFolders((s) => Object.entries(s).flatMap(([id, { is }]) => (is === 'gone' ? [id] : [])).join(' '))

  useEffect(() => {
    let live = true
    const api = getApi()
    setLoadError(null)
    api.settings
      .read()
      .then(async (s) => {
        if (!live) return
        setRepos(s.repos)
        const entries = await Promise.all(
          s.repos.map(async (r): Promise<[string, RepoState]> => {
            try {
              const [rows, left] = await Promise.all([api.worktrees.list(r.path), api.worktrees.leftBehind(r.path).catch(() => [])])
              return [r.path, { rows, left }]
            } catch (err) {
              return [r.path, { error: errorMessage(err) }]
            }
          })
        )
        if (live) setState(Object.fromEntries(entries))
      })
      .catch((err: unknown) => live && setLoadError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [tick, gone])

  const refresh = useCallback(() => {
    forgetRefusals()
    setTick((n) => n + 1)
  }, [])
  const addRepo = useAddRepo(setLoadError)

  async function remove({ repo, row }: { repo: string; row: Row }, withoutCleanup?: true): Promise<void> {
    if (await removeFolder(repo, row.path, { said: row.health.halfDone?.what, ...(withoutCleanup && { withoutCleanup }) })) refresh()
  }
  function confirmRemove(): void {
    if (!removing || cameByItself()) return
    setRemoving(null)
    void remove(removing)
  }
  const ofDone = Object.entries(state).flatMap(([repo, st]) => {
    const cleanup = repos?.find((r) => r.path === repo)?.cleanupCommand?.trim()
    return ('rows' in st ? st.rows : []).flatMap((r): DoneRow[] => (r.ofDone && r.ticketId !== undefined ? [{ path: r.path, ticketId: r.ticketId, ...(cleanup && { cleanup }) }] : []))
  })
  /** One at a time, for a folder that is in the list. */
  const [asked] = Object.entries(state).flatMap(([repo, st]) => ('rows' in st ? st.rows : []).flatMap((row) => (asks[row.path] === undefined ? [] : [{ repo, row, output: asks[row.path]! }])))

  return (
    <div className="worktrees">
      <div className="dash-header">
        <h1 className="dash-title">Worktrees</h1>
        <button type="button" className="btn" onClick={refresh}>
          Refresh
        </button>
      </div>
      {loadError && (
        <p className="inline-error" role="alert">
          {loadError}
        </p>
      )}
      <RemoveAll rows={ofDone} onOver={() => setTick((n) => n + 1)} />
      {repos !== null && repos.length === 0 && (
        <EmptyState
          eyebrow="01 ——— WORKTREES"
          title="No repositories yet."
          body="Add a repository in Settings first."
          action={{
            label: 'Add a repo',
            onClick: () => {
              setLoadError(null)
              // Only for a repo that is there now: a refresh takes the reason of a failure away.
              void addRepo().then((added) => added && refresh())
            }
          }}
        />
      )}
      {repos?.map((r) => {
        const st = state[r.path]
        return (
          <section key={r.path} className="wt-repo" aria-label={baseName(r.path)}>
            <h2>
              {baseName(r.path)} <span className="muted wt-repo-path">{r.path}</span>
            </h2>
            {st === undefined ? (
              <p className="muted">Loading…</p>
            ) : 'error' in st ? (
              <p className="inline-error" role="alert">
                {st.error}
              </p>
            ) : (
              <>
                <table className="wt-table">
                  <thead>
                    <tr>
                      <th>Path</th>
                      <th>Branch</th>
                      <th>Ticket</th>
                      <th>Status</th>
                      <th>Health</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {st.rows.map((row) => (
                      <WorktreeRow
                        key={row.path}
                        repo={r.path}
                        row={row}
                        hasCleanup={(r.cleanupCommand ?? '').trim() !== ''}
                        onAdopt={() => setAdopting({ repo: r.path, row, rows: st.rows })}
                        onRemove={() => setRemoving({ repo: r.path, row })}
                      />
                    ))}
                  </tbody>
                </table>
                {st.left.map((path) => (
                  <p key={path} className="note">
                    The app was stopped while it made a ticket&apos;s folder again, and left <code>{path}</code> behind. In it are copies of files that git has. The app does not delete it: look inside, then delete it yourself.
                  </p>
                ))}
                {st.rows.every((w) => w.isMain) && (
                  <EmptyState compact title="No ticket worktrees yet." body="Starting a ticket in this repo makes its worktree." action={{ label: 'Go to tickets', onClick: () => setView('dashboard') }} />
                )}
              </>
            )}
          </section>
        )
      })}
      {adopting && (
        <AdoptDialog
          repo={adopting.repo}
          row={adopting.row}
          rows={adopting.rows}
          onClose={() => setAdopting(null)}
          onDone={() => {
            setAdopting(null)
            refresh()
          }}
        />
      )}
      {asked && (
        <CleanupFailed
          repo={asked.repo}
          row={asked.row}
          output={asked.output}
          isSetUpAgain={asked.row.ticketId !== undefined && (repos?.find((r) => r.path === asked.repo)?.setupCommand ?? '').trim() !== ''}
          onKeep={() => keepFolder(asked.row.path)}
          onRemove={() => {
            if (!cameByItself()) void remove(asked, true)
          }}
        />
      )}
      {removing && (
        <RemoveDialog repo={removing.repo} row={removing.row} cleanup={repos?.find((r) => r.path === removing.repo)?.cleanupCommand?.trim()} onClose={() => setRemoving(null)} onConfirm={confirmRemove} />
      )}
    </div>
  )
}
