// The lines of one file: as they were beside as they are, or all in one column. What stands between two parts can be unfolded.
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Decoration, Diff, getChangeKey, Hunk, type ChangeData, type RenderGutter, type RenderToken, type TokenNode } from 'react-diff-view'
import 'react-diff-view/style/index.css'
import { changedIn, type DiffBody, type DiffFile } from '@shared/diff'
import { pushTo } from '@shared/maps'
import { cutLine, MAX_COMMENT_LINES, placed, sideLines, type CommentInput, type PlacedComment, type ReviewComment } from '@shared/review'
import { showUnseen, showUnseenName } from '@shared/sanitize'
import { Icon } from '../../shell/Icon'
import { useTokens } from './highlight'
import { CommentAt } from './Comments'
import { endsWithReturn, gapsOf, languageOf, linesBefore, numberOn, paired, piecesOf, plainOf, plainTokens, shownLine, spotOf, toHunkData, unfolded, type Gap, type Range, type Spot } from './lines'
import { openPaths, useGoal } from './changesStore'
import { beginDraft } from './reviewStore'

export type LinesBody = Extract<DiffBody, { is: 'lines' }>

/** For the buttons and keys around the lines. */
export interface LinesHandle {
  /** To the next (1) or the one before (-1). False when there is none that way. */
  toChange(by: 1 | -1): boolean
  /** Writes a comment on the lines that the keyboard is at. */
  comment(): void
}

/** From the line where a press or Shift began to the one where it is now, on one side. */
interface Marked extends Spot {
  to: number
}

/** So many lines at a time, where more than two times as many are hidden. */
const STEP = 20
const numberOf = (n: number): string => n.toLocaleString('en-US')

/** A piece of a line in its colour. A sign that the app put into the line stands out from what was written there. */
const renderToken: RenderToken = (token, _default, i) => drawn(token, i)
function drawn(token: TokenNode, i: number): ReactNode {
  const { type, value, className, properties, children } = token as TokenNode & { value?: string; className?: string; properties?: { className?: string | string[] }; children?: TokenNode[] }
  const inside =
    value !== undefined && value !== ''
      ? piecesOf(value).map((p, k) =>
          p.isSign ? (
            <span key={k} className="unseen-char" title="A character that is not visible">
              {p.text}
            </span>
          ) : (
            p.text
          )
        )
      : children?.map(drawn)
  if (type === 'text') return inside
  const name = type === 'edit' ? 'diff-code-edit' : [className ?? properties?.className ?? []].flat().join(' ')
  return (
    <span key={i} className={name}>
      {inside}
    </span>
  )
}
const renderGutter: RenderGutter = ({ change, side, renderDefault }) => (
  <>
    {renderDefault()}
    <span className="sr-only">{change.type === 'insert' ? 'added' : change.type === 'delete' ? 'removed' : side === 'old' ? '' : 'same'}</span>
  </>
)

/** The first line of each run of changed lines. */
function runsOf(changes: readonly ChangeData[]): string[] {
  return changes.flatMap((c, i) => (c.type !== 'normal' && (i === 0 || changes[i - 1]!.type === 'normal') ? [getChangeKey(c)] : []))
}

function GapRow({ gap, isFirst, isLast, head, canUnfold, onShow }: { gap: Gap; isFirst: boolean; isLast: boolean; head: string; canUnfold: boolean; onShow(range: Range): void }): JSX.Element {
  const count = gap.to - gap.from + 1
  const isKnown = Number.isFinite(count)
  const isLong = count > STEP * 2
  const unchanged = isKnown ? `${numberOf(count)} ${count === 1 ? 'line' : 'lines'}` : 'what follows'
  return (
    <div className="diff-gap">
      {canUnfold ? (
        <>
          {isLong && isKnown && !isFirst && (
            <button type="button" onClick={() => onShow([gap.from, gap.from + STEP - 1])} title={`${STEP} more lines below the part above`}>
              <Icon name="chevron-down" /> {STEP} more
            </button>
          )}
          <button type="button" onClick={() => onShow([gap.from, gap.to])}>
            Show {unchanged}
          </button>
          {isLong && isKnown && !isLast && (
            <button type="button" className="is-up" onClick={() => onShow([gap.to - STEP + 1, gap.to])} title={`${STEP} more lines above the part below`}>
              <Icon name="chevron-down" /> {STEP} more
            </button>
          )}
        </>
      ) : (
        <span>{isKnown ? `${unchanged} not shown` : 'More may follow'}</span>
      )}
      {head !== '' && <code>{showUnseen(head)}</code>}
    </div>
  )
}

const NO_RANGES: Range[] = []

/** The same comments on the same lines, whatever is written in them by now: only their words ever change. */
const isSame = (a: readonly ReviewComment[], b: readonly ReviewComment[]): boolean => a.length === b.length && a.every((c, i) => c.id === b[i]!.id && c.path === b[i]!.path)
function useSpots(comments: readonly ReviewComment[]): readonly ReviewComment[] {
  const [spots, setSpots] = useState(comments)
  if (spots === comments || isSame(spots, comments)) return spots
  setSpots(comments)
  return comments
}

type Gutter = Record<'onMouseDown' | 'onMouseEnter', (at: { change: ChangeData | null }, e: { button: number; preventDefault(): void }) => void>
const gutterEvents = (latest: { readonly current: { gutter: Gutter } }): Gutter => ({
  onMouseDown: (at, e) => latest.current.gutter.onMouseDown(at, e),
  onMouseEnter: (at, e) => latest.current.gutter.onMouseEnter(at, e)
})

export interface FileLinesProps {
  ticketId: string
  /** Whose lines they are. */
  on: string
  file: DiffFile
  body: LinesBody
  columns: 'two' | 'one'
  /** Of this file, with those that are being written. */
  comments: readonly ReviewComment[]
  handle: Ref<LinesHandle>
  /** Brings the whole file (`body.after`), once something is to be unfolded. False when nobody has it. */
  needAfter?(): Promise<boolean>
}

export function FileLines({ ticketId, on, file, body, columns, comments: written, handle, needAfter }: FileLinesProps): JSX.Element {
  const region = useRef<HTMLDivElement>(null)
  const [opened, setRanges] = useState<Range[]>([])
  /** The line that the keyboard is at. */
  const [at, setAt] = useState<string | null>(null)
  const [marked, setMarked] = useState<Marked | null>(null)
  const isDragging = useRef(false)

  const comments = useSpots(written)
  const all = useMemo(() => placed(comments, body.hunks, body.after), [comments, body])
  const lost = all.filter((c) => !c.place)
  // Of a pull request it is not known whether they are gone, or only between the parts, until the whole file was read.
  const isUnsure = lost.some((c) => c.isUnsure) && needAfter !== undefined
  const askedFor = useRef<LinesBody | null>(null)
  useEffect(() => {
    if (!isUnsure || askedFor.current === body) return
    askedFor.current = body
    void needAfter?.()
  }, [isUnsure, body, needAfter])
  /** Lines of comments are never hidden. */
  const ranges = useMemo(() => {
    const own = all.flatMap(({ comment: { side }, place }): Range[] => (side === 'new' && place ? [[place.start - 1, place.end + 1]] : []))
    return own.length === 0 && opened.length === 0 ? NO_RANGES : [...opened, ...own]
  }, [all, opened])
  const allReturn = useMemo(() => endsWithReturn(body.hunks), [body])

  const parts = useMemo(() => unfolded(body.hunks, body.after, ranges), [body, ranges])
  // A new or deleted file has one side alone.
  const isSplit = columns === 'two' && (file.state === 'changed' || file.was !== undefined)
  const data = useMemo(() => parts.map((h) => toHunkData(h, allReturn)).map((h) => (isSplit ? paired(h) : h)), [parts, allReturn, isSplit])
  const gaps = useMemo(() => gapsOf(parts, body.after), [parts, body])
  const changes = useMemo(() => data.flatMap((h) => h.changes), [data])
  const request = useMemo(
    () => ({
      hunks: body.hunks.map((h) => toHunkData(h, allReturn)),
      language: languageOf(file.path),
      ...(body.after && { oldSource: linesBefore(body.hunks, body.after).map((l) => shownLine(l, allReturn)).join('\n') })
    }),
    [body, file.path, allReturn]
  )
  const plain = useMemo(() => plainTokens(data), [data])
  const tokens = useTokens(request)

  const goTo = (key: string, block: ScrollLogicalPosition): void => {
    setAt(key)
    setMarked(null)
    region.current?.querySelector(`[data-change-key="${key}"]`)?.scrollIntoView?.({ block })
  }
  const toChange = (by: 1 | -1): boolean => {
    const runs = runsOf(changes)
    const keys = changes.map(getChangeKey)
    const from = at === null ? -1 : keys.indexOf(at)
    const next = by === 1 ? runs.find((k) => keys.indexOf(k) > from) : runs.findLast((k) => keys.indexOf(k) < from)
    if (next === undefined) return false
    goTo(next, 'center')
    return true
  }

  /** On these lines: with their words, and those of the lines around them, by which they are found again. */
  const write = ({ side, line, to }: Marked): void => {
    const words = sideLines(parts, side, body.after)
    const [start, end] = [Math.min(line, to), Math.max(line, to)]
    const lines: string[] = []
    // As far as there are lines: they can have been read again since the press.
    for (let n = start; n <= end && words.has(n); n++) lines.push(words.get(n)!)
    if (lines.length === 0) return
    const [before, behind] = [words.get(start - 1), words.get(end + 1)]
    const input: CommentInput = { id: crypto.randomUUID(), on, path: file.path, side, start, end: start + lines.length - 1, lines: lines.map(cutLine), ...(before !== undefined && { before: cutLine(before) }), ...(behind !== undefined && { behind: cutLine(behind) }), text: '' }
    beginDraft(ticketId, input)
  }
  const comment = (): void => {
    const c = at === null ? undefined : changes.find((x) => getChangeKey(x) === at)
    if (marked) write(marked)
    else if (c) write({ ...spotOf(c), to: spotOf(c).line })
  }
  useImperativeHandle(handle, () => ({ toChange, comment }))
  // Somebody was led here to one line. One that is folded away leaves the lines where they are.
  const goal = useGoal(ticketId, on, file.path)
  useEffect(() => {
    if (goal === undefined) return
    const its = changes.find((c) => numberOn(c, 'new') === goal)
    if (its) goTo(getChangeKey(its), 'center')
    if (document.activeElement === document.body) region.current?.focus({ preventScroll: true })
    openPaths.getState().reached()
  }, [goal])
  const reach = (from: Spot, c: ChangeData): Marked | null => {
    const n = numberOn(c, from.side)
    const ends = parts.map((h) => (from.side === 'new' ? [h.newStart, h.newStart + h.newLines - 1] : [h.oldStart, h.oldStart + h.oldLines - 1]) as [number, number])
    const its = ends.find(([first, last]) => from.line >= first && from.line <= last)
    if (n === undefined || !its) return null
    // Not beyond its own part, as nobody saw the lines between two of them, and no more lines than one comment can have.
    return { ...from, to: Math.min(Math.max(n, its[0], from.line - MAX_COMMENT_LINES + 1), its[1], from.line + MAX_COMMENT_LINES - 1) }
  }
  const gutter = {
    onMouseDown: ({ change }: { change: ChangeData | null }, e: { button: number; preventDefault(): void }) => {
      if (!change || e.button !== 0) return
      // No text is marked by the drag, and the field gets the keyboard at its end.
      e.preventDefault()
      isDragging.current = true
      setAt(null)
      const spot = spotOf(change)
      setMarked({ ...spot, to: spot.line })
    },
    onMouseEnter: ({ change }: { change: ChangeData | null }) => {
      if (isDragging.current && change) setMarked((was) => (was && reach(was, change)) ?? was)
    }
  }
  // Before the lines are drawn, as is what follows them below: a press can come as soon as they are.
  useLayoutEffect(() => {
    // Anywhere: the drag can end beside the lines.
    const end = (): void => {
      if (!isDragging.current) return
      isDragging.current = false
      if (latest.current.marked) latest.current.write(latest.current.marked)
      setMarked(null)
    }
    window.addEventListener('mouseup', end)
    return () => window.removeEventListener('mouseup', end)
  }, [])

  const move = (e: KeyboardEvent): void => {
    if (e.target !== region.current || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) comment()
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const keys = changes.map(getChangeKey)
    const i = at === null ? -1 : keys.indexOf(at)
    const next = keys[Math.min(Math.max(i + (e.key === 'ArrowDown' ? 1 : -1), 0), keys.length - 1)]
    if (next === undefined) return
    e.preventDefault()
    const was = changes[Math.max(i, 0)]!
    goTo(next, 'nearest')
    // With Shift the lines between are marked, those of the side where that began.
    if (e.shiftKey) setMarked(reach(marked ?? { ...spotOf(was) }, changes[keys.indexOf(next)]!) ?? marked)
  }
  // Another version of the same file: these numbers may be those of other lines by now.
  useLayoutEffect(() => {
    isDragging.current = false
    setMarked(null)
  }, [body])
  useLayoutEffect(() => setAt((was) => (was !== null && changes.some((c) => getChangeKey(c) === was) ? was : null)), [changes])

  const current = at === null ? undefined : changes.find((c) => getChangeKey(c) === at)
  const spoken = (c: ChangeData): string => {
    const { side, line } = spotOf(c)
    return `${side === 'old' ? 'Old line' : 'Line'} ${line}, ${c.type === 'insert' ? 'added' : c.type === 'delete' ? 'removed' : 'same'}: ${plainOf(c.content)}`
  }
  const show = async (range: Range): Promise<void> => {
    if (body.after || (await needAfter?.())) setRanges((was) => [...was, range])
  }
  const isMarked = (c: ChangeData): boolean => {
    if (!marked) return false
    const n = numberOn(c, marked.side)
    return n !== undefined && n >= Math.min(marked.line, marked.to) && n <= Math.max(marked.line, marked.to)
  }
  const selected = useMemo(() => (marked ? changes.filter(isMarked).map(getChangeKey) : at === null ? [] : [at]), [marked, at, changes])
  const cardOf = (c: PlacedComment): JSX.Element => (
    <CommentAt key={c.comment.id} ticketId={ticketId} placed={c} onEnd={() => region.current?.focus({ preventScroll: true })} {...(!c.place && { lost: c.isUnsure ? ('unseen' as const) : ('changed' as const) })} />
  )
  /** Under the last line of each. */
  const widgets = useMemo(() => {
    const byEnd = new Map<string, PlacedComment[]>()
    for (const c of all) {
      const under = c.place && changes.find((x) => numberOn(x, c.comment.side) === c.place!.end)
      if (under) pushTo(byEnd, getChangeKey(under), c)
    }
    return Object.fromEntries([...byEnd].map(([key, some]) => [key, <div className="line-comments">{some.map(cardOf)}</div>]))
  }, [all, changes, ticketId])
  const digits = useMemo(() => String(changes.reduce((most, c) => Math.max(most, spotOf(c).line), 0)).length, [changes])
  /** What the lines call, as it is by now: they themselves are drawn again only when something in them is another. */
  const latest = useRef({ marked, write, show, gutter })
  latest.current = { marked, write, show, gutter }
  const canUnfold = body.after !== undefined || needAfter !== undefined
  // With what was unfolded meanwhile, the colours are there for it too only when the whole file was read.
  const colours = tokens && (body.after || parts.length === body.hunks.length) ? tokens : plain
  /** Thousands of rows. Nobody who writes a comment waits for them. */
  const table = useMemo(
    () => (
      <Diff viewType={isSplit ? 'split' : 'unified'} diffType="modify" hunks={data} tokens={colours} renderToken={renderToken} renderGutter={renderGutter} selectedChanges={selected} gutterEvents={gutterEvents(latest)} widgets={widgets}>
        {(hunks) => {
          const rows: ReactNode[] = []
          const gapAt = (i: number): void => {
            const gap = gaps[i]
            if (!gap) return
            rows.push(
              <Decoration key={`gap-${i === hunks.length ? 'end' : `${gap.from}-${gap.to}`}`} className="diff-gap-row">
                <GapRow gap={gap} isFirst={i === 0} isLast={i === hunks.length} head={parts[i]?.head ?? ''} canUnfold={canUnfold} onShow={(range) => void latest.current.show(range)} />
              </Decoration>
            )
          }
          hunks.forEach((hunk, i) => {
            gapAt(i)
            rows.push(<Hunk key={`part-${hunk.newStart}-${hunk.oldStart}`} hunk={hunk} />)
          })
          gapAt(hunks.length)
          return rows as JSX.Element[]
        }}
      </Diff>
    ),
    [isSplit, data, colours, selected, widgets, gaps, parts, canUnfold]
  )

  return (
    <div ref={region} className={`diff-lines is-${columns}${tokens ? ' has-tokens' : ''}`} role="region" aria-label={`Lines of ${showUnseenName(file.path)}`} tabIndex={0} onKeyDown={move} style={{ '--digits': digits } as React.CSSProperties}>
      <p className="sr-only" aria-live="polite">
        {current ? spoken(current) : ''}
        {marked && marked.line !== marked.to ? `. ${Math.abs(marked.to - marked.line) + 1} lines marked` : ''}
      </p>
      {lost.length > 0 && <div className="line-comments is-lost">{lost.map(cardOf)}</div>}
      {table}
      {body.noEnd && (
        <p className="diff-end">{endWords(body.noEnd, body.hunks)}</p>
      )}
    </div>
  )
}

/** A new file never had a line break at its end, and a deleted one has none now. */
function endWords(noEnd: 'old' | 'new' | 'both', hunks: LinesBody['hunks']): string {
  if (noEnd === 'both' || (noEnd === 'new' && hunks.every((h) => h.oldLines === 0))) return 'No line break at the end of the file.'
  if (noEnd === 'new') return 'The line break at the end of the file is gone.'
  return hunks.every((h) => h.newLines === 0) ? 'There was no line break at the end of the file.' : 'The file ends with a line break now.'
}

/** For what is said where no lines are: a size as people say it. */
export const sizeText = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** What stands in the place of the lines when there are none to show. `onWhole`: "show it all the same". */
export function NoLines({ body, onWhole }: { body: Exclude<DiffBody, LinesBody>; onWhole(): void }): JSX.Element {
  if (body.is === 'held') {
    return (
      <div className="diff-none">
        <p>{body.why === 'lines' ? `${numberOf(body.count)} lines are different here. Drawing them takes a moment.` : `One line here has ${numberOf(body.count)} characters. Files that a tool has made look like that.`}</p>
        <button type="button" className="btn btn-small" onClick={onWhole}>
          Show {body.why === 'lines' ? 'them' : 'it'}
        </button>
      </div>
    )
  }
  if (body.is === 'too-large') return <p className="diff-none">This file is too large to show here. Open it in your editor.</p>
  if (body.is === 'binary') {
    const what = body.picture ? `A picture (${body.picture})` : 'No text: a file for a program'
    const [now, before] = [body.bytes, body.bytesBefore].map((n) => (n === undefined ? undefined : sizeText(n)))
    return (
      <p className="diff-none">
        {what}
        {now && before ? `, ${now} now and ${before} before.` : now ? `, ${now}.` : before ? `, ${before} before it was deleted.` : '.'}
      </p>
    )
  }
  const words = {
    empty: 'This file is empty.',
    renamed: 'Only its name is another one. Every line is the same.',
    rights: 'Only its rights are others, such as whether it can be run. Every line is the same.',
    gone: 'This file is no longer among the changes.'
  }
  return <p className="diff-none">{words[body.why]}</p>
}

export const hasMany = (body: DiffBody | null): boolean => body?.is === 'lines' && changedIn(body.hunks) > 1
