// The files of a change on the left, the lines of the open one on the right, and the way of the comments into the terminal.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { byFolder, fileNameOf, folderOf } from '@shared/changePicture'
import { ON_TICKET, type DiffFile, type ReadBody } from '@shared/diff'
import { isOpen, nameNow, type ReviewComment } from '@shared/review'
import { plainText, showUnseenName } from '@shared/sanitize'
import { errorMessage, getApi } from '../../api'
import { Icon } from '../../shell/Icon'
import { selectResumable, selectRunning, useUi } from '../../store'
import { openTerminalOf } from '../../terminal/openTerminal'
import { noRepeat } from '../../terminal/presses'
import { resumeTicket } from '../../tickets/startTicket'
import { plural } from '../change/parts'
import { useSameWords } from '../../same/sameStore'
import { usePresetSetting } from '../PresetSwitch'
import { openLinkedFile } from '../why/FileChip'
import { openPaths, useOpenPath } from './changesStore'
import { CommentAt } from './Comments'
import { Counts, FileList, stateWord } from './FileList'
import { FileLines, NoLines, type LinesHandle } from './FileLines'
import type { Review } from './reviewStore'
import { useFile } from './useFile'


/** Two columns of lines need so much room, and the files beside the lines so much. */
const MIN_TWO = 720
const MIN_BESIDE = 700

function useWidth(): [ref: (el: HTMLElement | null) => void, width: number] {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!el) return
    const measure = (): void => setWidth(el.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  return [setEl, width]
}

/** Someone writes there, so a letter is a letter. */
const isTyping = (target: EventTarget): boolean => target instanceof HTMLElement && target.closest('input, textarea, select') !== null && !(target instanceof HTMLInputElement && target.type === 'checkbox')

/**
 * The comments on these lines, those that are only being written among them, by whether their file is in the list: under the name that it
 * has now, or `lost`. None may be left out, or nobody could read or remove it.
 */
export function sorted({ comments, drafts }: Pick<Review, 'comments' | 'drafts'>, on: string, files: readonly DiffFile[]): { here: ReviewComment[]; lost: ReviewComment[] } {
  const written = Object.values(drafts).filter((d) => !comments.some((c) => c.id === d.input.id))
  const all = [...comments, ...written.map((d): ReviewComment => ({ ...d.input, at: 0 }))].filter((c) => c.on === on).map((c) => ({ ...c, path: nameNow(c.path, files) }))
  const paths = new Set(files.map((f) => f.path))
  return { here: all.filter((c) => paths.has(c.path)), lost: all.filter((c) => !paths.has(c.path)) }
}

/** The way of the comments into the terminal. The user sends them there with Enter. */
export function ToClaude({ ticketId, on, comments, children }: { ticketId: string; on: string; comments: readonly ReviewComment[]; children?: ReactNode }): JSX.Element {
  const open = comments.filter(isOpen).length
  const isRunning = useUi((s) => selectRunning(s, ticketId)) === true
  const isResumable = useUi((s) => selectResumable(s, ticketId))
  const isStarting = useUi((s) => ticketId in s.startingSince)
  const foot = useRef<HTMLElement>(null)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ ok: boolean; words: string } | null>(null)
  const press = async (): Promise<void> => {
    if (isBusy) return
    setBusy(true)
    setSaid(null)
    try {
      // Why a Resume failed stands in the terminal's place, and nothing is typed later.
      if (!isRunning && !(await resumeTicket(ticketId, { keepsPage: true }))) return
      const r = await getApi().diff.toClaude(ticketId, on)
      // After a Resume that took a while: who writes a comment by now must not send the draft with the next Enter.
      const at = document.activeElement
      const isHere = at === null || at === document.body || foot.current?.contains(at) === true
      if (!r.ok) return setSaid({ ok: false, words: r.reason })
      setSaid({ ok: true, words: 'Your comments are in the terminal. Press Enter there to send them.' })
      if (isHere) openTerminalOf(ticketId)
    } catch (err) {
      setSaid({ ok: false, words: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }
  const canAsk = isRunning || isResumable
  return (
    <footer ref={foot} className="changes-foot">
      <p className={said?.ok === false ? 'inline-error small' : undefined} role={said?.ok === false ? 'alert' : 'status'}>
        {said && (said.ok ? open === 0 : true) ? said.words : comments.length === 0 ? 'Press the number of a line to write a comment there.' : open === 0 ? `${plural(comments.length, 'comment')}, none of them new.` : `${plural(open, 'comment')} not given to anybody yet.${canAsk ? '' : ' Start the ticket to ask Claude.'}`}
      </p>
      {children}
      {open > 0 && canAsk && (
        <button type="button" className="btn btn-small" disabled={isBusy || isStarting} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && void press()}>
          {isBusy ? 'One moment…' : isRunning ? `Put ${open === 1 ? 'it' : 'them'} into Claude’s terminal` : 'Resume and ask Claude'}
        </button>
      )}
    </footer>
  )
}

export interface FilesProps {
  ticketId: string
  on: string
  files: readonly DiffFile[]
  /** Another one with each reading. */
  version: unknown
  /** On the lines of these files, with those that are being written. */
  comments: readonly ReviewComment[]
}

/** The files and the lines of the open one. */
export function Files({ ticketId, on, files: found, version, comments }: FilesProps): JSX.Element {
  const files = useMemo(() => inOrder(found), [found])
  const [root, width] = useWidth()
  const [setting] = usePresetSetting('diffView')
  const wanted = useOpenPath(ticketId, on)
  const file = files.find((f) => f.path === wanted) ?? files.find((f) => f.viewed !== 'yes') ?? files[0]!
  // It stays open when it is ticked, though another one is the first by then.
  useEffect(() => {
    if (wanted !== file.path) openPaths.getState().open(ticketId, on, file.path)
  }, [ticketId, on, wanted, file.path])
  // Where the lines of a file with another name are.
  const shown = file.isNow === undefined ? file : (files.find((f) => f.path === file.isNow) ?? file)
  const { body: read, error, showWhole } = useFile(ticketId, on, shown.path, version)
  /** Of a pull request the whole file is asked for only when something is unfolded, and belongs to the lines that it was asked for. */
  const [whole, setWhole] = useState<{ of: ReadBody; after: string[] } | null>(null)
  const body = useMemo(() => (read?.is === 'lines' && whole?.of === read ? { ...read, after: whole.after } : read), [read, whole])
  const needAfter = async (): Promise<boolean> => {
    const after = await getApi()
      .diff.after(ticketId, on, shown.path)
      .catch(() => null)
    if (!after || !read) setProblem('GitHub does not give the rest of this file.')
    else setWhole({ of: read, after })
    return after !== null
  }
  const [problem, setProblem] = useState<string | null>(null)
  // Shown at once; what main says comes with the next list.
  const [ticked, setTicked] = useState<{ version: unknown; paths: Record<string, boolean> }>({ version, paths: {} })
  const ticks = ticked.version === version ? ticked.paths : {}
  const all = useMemo(() => files.map((f): DiffFile => (ticks[f.path] === undefined ? f : ticks[f.path] ? { ...f, viewed: 'yes' } : { ...f, viewed: undefined } as DiffFile)), [files, ticked, version])
  const counts = useMemo(() => {
    const by = new Map<string, number>()
    for (const c of comments) if (c.at > 0) by.set(c.path, (by.get(c.path) ?? 0) + 1)
    return by
  }, [comments])
  const itsOwn = useMemo(() => comments.filter((c) => c.path === shown.path), [comments, shown.path])
  const same = useSameWords(on === ON_TICKET ? ticketId : '')
  const isViewed = all.find((f) => f.path === shown.path)?.viewed === 'yes'
  const [isListOpen, setListOpen] = useState(false)
  const lines = useRef<LinesHandle>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const isBeside = width === 0 || width >= MIN_BESIDE
  const columns = width !== 0 && width - (isBeside ? 260 : 0) < MIN_TWO ? 'one' : setting
  const base = useUi((s) => s.tickets[ticketId]?.worktreePath)

  const open = (path: string): void => {
    setProblem(null)
    setListOpen(false)
    openPaths.getState().open(ticketId, on, path)
  }
  useEffect(() => void scroller.current?.scrollTo?.({ top: 0 }), [shown.path])
  const view = (next: boolean): void => {
    setTicked({ version, paths: { ...ticks, [shown.path]: next } })
    setProblem(null)
    const seal = body && 'seal' in body ? body.seal : undefined
    getApi()
      .diff.view(ticketId, on, shown.path, next, seal)
      .catch((err: unknown) => ({ ok: false as const, reason: errorMessage(err) }))
      .then((r) => {
        if (r.ok) return
        setProblem(r.reason)
        setTicked((was) => ({ ...was, paths: { ...was.paths, [shown.path]: !next } }))
      })
  }
  const at = files.indexOf(file)
  const step = (by: 1 | -1): void => {
    const next = files[at + by]
    if (next) open(next.path)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
    const does: Record<string, () => void> = { ']': () => step(1), '[': () => step(-1), n: () => void lines.current?.toChange(1), p: () => void lines.current?.toChange(-1), v: () => view(!isViewed), c: () => lines.current?.comment() }
    const act = does[e.key]
    if (!act) return
    e.preventDefault()
    act()
  }
  const viewed = all.filter((f) => f.viewed === 'yes').length
  const name = showUnseenName(fileNameOf(shown.path))
  const folder = showUnseenName(folderOf(shown.path))

  return (
    <div ref={root} className={`changes-body${isBeside ? '' : ' is-narrow'}`} onKeyDown={onKey}>
      <div className="changes-side">
        <div className="changes-sum">
          {isBeside ? (
            <p>
              <strong>{plural(files.length, 'file')}</strong> <Counts added={sum(files, 'added')} removed={sum(files, 'removed')} />
            </p>
          ) : (
            <button type="button" className="btn btn-small btn-ghost" aria-expanded={isListOpen} onClick={() => setListOpen(!isListOpen)}>
              File {at + 1} of {files.length} <Icon name="chevron-down" />
            </button>
          )}
          <p className="changes-viewed">
            {viewed} of {files.length} viewed
          </p>
        </div>
        {(isBeside || isListOpen) && <FileList files={all} open={file.path} comments={counts} same={same} onOpen={open} />}
      </div>
      <section className="changes-open" aria-label={showUnseenName(shown.path)}>
        <header className="changes-head">
          <div className="changes-title">
            <h2 title={showUnseenName(shown.path)}>
              {folder !== '' && <span className="changes-path">{folder}/</span>}
              {name}
            </h2>
            <p>
              <span className={`changes-word is-${shown.state}`}>{stateWord(shown)}</span>
              <Counts added={shown.added} removed={shown.removed} />
              {shown.was !== undefined && <span>was {showUnseenName(shown.was)}</span>}
              {shown.uncommitted && <span>not committed yet</span>}
              {same.has(shown.path) && <span>{same.get(shown.path)}</span>}
            </p>
          </div>
          <div className="changes-tools">
            <span className="changes-steps" role="group" aria-label="Go to">
              <button type="button" className="btn btn-small btn-ghost" title="The change before (P)" aria-label="The change before" aria-keyshortcuts="p" disabled={body?.is !== 'lines'} onClick={() => void lines.current?.toChange(-1)}>
                <Icon name="chevron-down" className="is-up" />
              </button>
              <button type="button" className="btn btn-small btn-ghost" title="The next change (N)" aria-label="The next change" aria-keyshortcuts="n" disabled={body?.is !== 'lines'} onClick={() => void lines.current?.toChange(1)}>
                <Icon name="chevron-down" />
              </button>
            </span>
            {on === ON_TICKET && shown.state !== 'deleted' && (
              <button type="button" className="btn btn-small btn-ghost" title="Open it in your editor" onClick={() => openLinkedFile({ path: shown.path }, base, setProblem)}>
                Open
              </button>
            )}
            <label className="changes-check" title="Viewed (V)">
              <input type="checkbox" checked={isViewed} aria-keyshortcuts="v" onChange={(e) => view(e.target.checked)} />
              Viewed
            </label>
            <button type="button" className="btn btn-small" title="The next file (])" aria-keyshortcuts="]" disabled={at === files.length - 1} onClick={() => step(1)}>
              Next file
            </button>
          </div>
          {(problem ?? error) !== null && (
            <p className="inline-error small" role="alert">
              {plainText(problem ?? error ?? '')}
            </p>
          )}
        </header>
        <div ref={scroller} className="changes-scroll">
          {body === null ? (
            error === null && <p className="diff-none is-waiting">Reading the lines…</p>
          ) : body.is === 'lines' ? (
            <FileLines key={`${on}\n${shown.path}`} ticketId={ticketId} on={on} file={shown} body={body} columns={columns} comments={itsOwn} handle={lines} {...(on !== ON_TICKET && { needAfter })} />
          ) : (
            <>
              <NoLines body={body} onWhole={showWhole} />
              {/* What was written stays in reach, whatever became of the lines. */}
              {itsOwn.length > 0 && (
                <div className="line-comments is-lost">
                  {itsOwn.map((comment) => (
                    <CommentAt key={comment.id} ticketId={ticketId} placed={{ comment, place: null }} lost={body.is === 'nothing' ? 'changed' : 'unseen'} />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

/** Those of a folder together. */
const inOrder = (files: readonly DiffFile[]): DiffFile[] => byFolder(files).sort((a, b) => (a.folder < b.folder ? -1 : 1)).flatMap((f) => f.files)

const sum = (files: readonly DiffFile[], what: 'added' | 'removed'): number => files.reduce((n, f) => n + (f[what] ?? 0), 0)
