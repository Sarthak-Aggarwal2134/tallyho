// "Done. Its folder is removed, the branch stays. Undo": at the ticket, and as one note for those whose page is not on screen
// (docs/architecture/done-folder.md).
import { useEffect, useId, useState, type JSX, type ReactNode } from 'react'
import { create } from 'zustand'
import { doneFoldersWords, doneFolderWords, type DoneFolder } from '@shared/doneFolder'
import { partsOf } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import type { HeadLine } from '../dashboard/HeadLines'
import { isOwnWindow } from '../popout/ownWindow'
import { Icon } from '../shell/Icon'
import { Toast } from '../shell/Toast'
import { selectIsSplit, selectOpenTicket, shownFor, ticketWith, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { answerDone, putDoneAway, undoDone, useDoneFolders } from './doneFolders'

/** Undo can take it back, or bring it back. */
const canUndo = ({ is }: DoneFolder): boolean => is === 'waits' || is === 'going' || is === 'gone'
/** Until something else is to be said it is one thing: the button stays under the pointer. */
const topic = (state: DoneFolder): string => (canUndo(state) ? 'goes' : state.is)

const NOT_BACK = 'Makes the folder again on its branch, and opens the ticket. What git ignored in it, such as node_modules, does not come back. If the repo has a setup command, the next Resume runs it.'

function lookAtWorktrees(): void {
  // The page is in the app alone.
  if (isOwnWindow()) getApi().popouts.openPage('worktrees')
  else useUi.getState().setView('worktrees')
}

type Problem = { about: string; problem: string }

/** `of`: the ticket, when it is one that is joined to that of the page: its line says so, and stands beside that of the page's own. */
function doneLine(ticketId: string, state: DoneFolder, noteId: string, problem: string | null, setProblem: (problem: string | null) => void, of?: Ticket): HeadLine {
  const run = (work: Promise<string | undefined>): void => {
    setProblem(null)
    void work.then((why) => why !== undefined && setProblem(why))
  }
  const button = (label: string, press: () => void, isMain = false): JSX.Element => (
    <button type="button" className={`btn btn-small${isMain ? ' btn-primary' : ''}`} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && press()}>
      {label}
    </button>
  )
  return {
    id: of ? `done-folder-of-${of.id}` : 'done-folder',
    kind: 'done-folder',
    about: topic(state),
    icon: <Icon name="folder" />,
    words: doneFolderWords(state, of?.key),
    ways: (
      <>
        {canUndo(state) && (
          <button
            type="button"
            className="btn btn-small"
            title={state.is === 'gone' ? NOT_BACK : undefined}
            aria-describedby={state.is === 'gone' ? noteId : undefined}
            onKeyDown={noRepeat}
            onClick={(e) => {
              if (e.detail > 1) return
              // It goes with the press, and the keyboard would be nowhere.
              if (e.detail === 0) document.querySelector<HTMLElement>('.tab[aria-selected="true"]')?.focus()
              run(undoDone(ticketId))
            }}
          >
            Undo
          </button>
        )}
        {state.is === 'gone' && (
          <span id={noteId} hidden>
            {NOT_BACK}
          </span>
        )}
        {state.is === 'asks' && button('Remove', () => run(answerDone(ticketId, true)))}
        {state.is === 'asks' && button('Keep it', () => run(answerDone(ticketId, false)))}
        {state.is === 'stays' && button('Look', lookAtWorktrees)}
      </>
    ),
    problem,
    isUnsure: state.is === 'not-back',
    // What is still to come is taken back with Undo, and not with a cross.
    ...((state.is === 'gone' || state.is === 'stays' || state.is === 'asks' || state.is === 'not-back') && { onPutAway: () => run(putDoneAway(ticketId)) })
  }
}

/** What goes in seconds first, then what is asked, then what has only something to say. */
const rankOf = ({ is }: DoneFolder): number => (is === 'waits' || is === 'going' ? 0 : is === 'asks' ? 1 : 2)

/** One for the ticket of the page, and one for each that is joined to it and has something to say: each folder is asked for by itself. */
export function useDoneLines(ticket: Ticket): HeadLine[] {
  const all = useDoneFolders()
  const [problems, setProblems] = useState<Record<string, Problem | undefined>>({})
  const noteId = useId()
  const its = partsOf(ticket).flatMap((t) => (all[t.id] ? [{ t, state: all[t.id]! }] : []))
  return its
    .toSorted((a, b) => rankOf(a.state) - rankOf(b.state))
    .map(({ t, state }) => {
      // What went wrong is never said of the next thing that stands in its place.
      const about = topic(state)
      const said = problems[t.id]
      const setProblem = (problem: string | null): void => setProblems((was) => ({ ...was, [t.id]: problem === null ? undefined : { about, problem } }))
      return doneLine(t.id, state, `${noteId} ${t.id}`, said?.about === about ? said.problem : null, setProblem, t.id === ticket.id ? undefined : t)
    })
}

/** What was dismissed, or stood on the page of its ticket, until there is nothing more to say of it. */
const useDismissed = create<Record<string, string>>(() => ({}))
useDoneFolders.subscribe((all) => useDismissed.setState((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id in all)), true))

/** Those of which nothing on screen speaks. `isCovered`: the terminal has the place of the page. */
function useDoneNotes(isCovered: boolean): Array<{ id: string; key: string; state: DoneFolder }> {
  const all = useDoneFolders()
  const dismissed = useDismissed()
  // A new object only when a ticket changes: the ids of those that have no row of their own lead to the one that has.
  const [tickets, merged] = [useUi((s) => s.tickets), useUi((s) => s.merged)]
  const whole = useUi((s) => s.whole)
  const inWorktrees = useUi((s) => s.view === 'worktrees')
  const onPage = useUi((s) => (selectIsSplit(s) ? null : selectOpenTicket(s)))
  // Who goes on to another ticket has read it there.
  const read = onPage !== null && !isCovered && all[onPage] ? topic(all[onPage]) : undefined
  useEffect(() => {
    if (onPage !== null && read !== undefined) useDismissed.setState({ [onPage]: read })
  }, [onPage, read])
  return Object.entries(all).flatMap(([id, state]) => {
    const key = ticketWith({ tickets, merged }, id)?.key
    const row = shownFor({ tickets, merged }, id) ?? id
    const isSaid = whole.includes(row) || (onPage === row && !isCovered) || dismissed[id] === topic(state) || (inWorktrees && state.is === 'stays')
    return key === undefined || isSaid ? [] : [{ id, key, state }]
  })
}

/** By itself, as it hears of every change of a ticket, and the whole window need not be drawn again for that. `children`: the other notes, which wait behind it. */
export function DoneNotes({ isCovered, children }: { isCovered: boolean; children: ReactNode }): ReactNode {
  const notes = useDoneNotes(isCovered)
  return notes.length > 0 ? <DoneNote notes={notes} /> : children
}

function DoneNote({ notes }: { notes: ReturnType<typeof useDoneNotes> }): JSX.Element {
  const [problem, setProblem] = useState<string | null>(null)
  const [first, ...more] = notes
  const isOne = more.length === 0
  const all = async (its: typeof notes, work: (id: string) => Promise<string | undefined>): Promise<void> => {
    setProblem(null)
    const whys = await Promise.all(its.map(async ({ id, key }) => [key, await work(id)] as const))
    const failed = whys.filter(([, why]) => why !== undefined)
    if (failed.length > 0) setProblem(failed.map(([key, why]) => `${key}: ${why}`).join(' '))
  }
  const [undoable, asking] = [notes.filter((n) => canUndo(n.state)), notes.filter((n) => n.state.is === 'asks')]
  const actions = [
    ...(undoable.length > 0 ? [{ label: isOne ? 'Undo' : 'Undo all', press: () => void all(undoable, undoDone) }] : []),
    ...(asking.length > 0
      ? [
          { label: isOne ? 'Remove' : 'Remove them', press: () => void all(asking, (id) => answerDone(id, true)) },
          { label: isOne ? 'Keep it' : 'Keep them', press: () => void all(asking, (id) => answerDone(id, false)) }
        ]
      : []),
    ...(notes.some((n) => n.state.is === 'stays') ? [{ label: 'Look', press: lookAtWorktrees }] : [])
  ]
  const words = isOne ? doneFolderWords(first!.state, first!.key) : doneFoldersWords(notes.map((n) => n.state))
  return (
    <Toast
      text={problem === null ? words : `${words} ${problem}`}
      urgent={false}
      onDismiss={() => useDismissed.setState(Object.fromEntries(notes.map((n) => [n.id, topic(n.state)])))}
      actions={actions}
    />
  )
}
