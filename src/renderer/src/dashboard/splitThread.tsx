// "Show as its own ticket" (real-data design, section 4a): the way back for a thread that is attached to a ticket, or stands in a
// direct message. It asks nothing, since nothing is lost by it, and says what happened where the thread was.
import { useLayoutEffect, useRef, useState } from 'react'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { isOwnWindow } from '../popout/ownWindow'
import { useUi } from '../store'

export interface Split {
  /** `refused`: main will not do it, however often it is asked. `failed`: it may work the next time. */
  state: 'busy' | 'failed' | 'refused' | 'done'
  reason?: string
  /** The ticket that the thread has now. */
  own?: Ticket
}

/**
 * What became of the threads of a ticket that were split off while it is open, by their key. Main tells the window of both tickets
 * before it answers, so by then the thread is gone from this one, and what was said of it has to be kept apart from it.
 * `of`: the ticket that has the thread, when that is joined to this one.
 */
export function useSplits(ticketId: string): { splits: Readonly<Record<string, Split>>; split(key: string, thread: { channelId: string; threadTs: string }, of?: string): void } {
  const [splits, setSplits] = useState<Readonly<Record<string, Split>>>({})
  const set = (key: string, next: Split): void => setSplits((all) => ({ ...all, [key]: next }))
  return {
    splits,
    split(key, { channelId, threadTs }, of = ticketId) {
      set(key, { state: 'busy' })
      getApi()
        .tickets.splitThread(of, channelId, threadTs)
        .then(
          (answer) => set(key, 'refused' in answer ? { state: 'refused', reason: answer.refused } : { state: 'done', own: answer }),
          (err: unknown) => set(key, { state: 'failed', reason: errorMessage(err) })
        )
    }
  }
}

/** The action, once at a time. It is not `disabled` meanwhile, which would take the keyboard away from it. `about`: the id of what says which thread it is. */
export function SplitButton({ split, about, onSplit }: { split?: Split; about?: string; onSplit(): void }) {
  const isBusy = split?.state === 'busy'
  return (
    <button
      type="button"
      className="slack-action"
      aria-describedby={about}
      aria-disabled={isBusy || undefined}
      onClick={() => {
        // That makes another ticket, which is for the app to show.
        if (isOwnWindow()) getApi().popouts.openPage('thread')
        else if (!isBusy) onSplit()
      }}
    >
      Show as its own ticket
    </button>
  )
}

/**
 * Why it did not work, under the actions. After a failure the thread may have its ticket by now, and be here too: trying again
 * finishes that. A refusal says all there is to say.
 */
export function SplitFailure({ split }: { split?: Split }) {
  if (split?.state !== 'failed' && split?.state !== 'refused') return null
  return (
    <p className="inline-error small" role="alert">
      {split.state === 'failed' && 'This did not finish. Try again. '}
      {split.reason}
    </p>
  )
}

/** What stands in the place of a thread that has left the ticket after its button was pressed. It says nothing until main has answered. */
export function SplitNote({ split: { state, reason, own } }: { split: Split }) {
  const note = useRef<HTMLParagraphElement>(null)
  // The button that was pressed went with the thread: the keyboard goes on from here, unless it is somewhere else by now. In one step
  // with the words: on a busy Mac a key pressed in between would go nowhere.
  useLayoutEffect(() => {
    if (state === 'busy' || document.activeElement !== document.body) return
    const next = note.current?.querySelector('button') ?? note.current?.closest<HTMLElement>('.slack-area')
    next?.focus({ preventScroll: true })
  }, [state])
  // It went while main was at it: there is nothing left to try again.
  if (state === 'failed' || state === 'refused') {
    return (
      <p ref={note} className="slack-note inline-error small" role="alert">
        {state === 'failed' && 'This did not finish. '}
        {reason}
      </p>
    )
  }
  // There before its words are, so that they are announced.
  return (
    <p ref={note} className="slack-note small" role="status">
      {own && (
        <>
          <span>This thread is {own.key} now.</span>{' '}
          <button type="button" className="slack-action" onClick={() => useUi.getState().select(own.id)}>
            Open {own.key}
          </button>
        </>
      )}
    </p>
  )
}
