import type { MouseEvent } from 'react'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { isTagged, isTodo } from '@shared/todo'
import { getApi } from '../api'
import { say } from '../notices/noticeStore'
import { cameByItself } from '../popout/front'
import { Icon } from '../shell/Icon'
import { askedAs, useUi } from '../store'
import { whyFailed } from './goneTicket'

interface Props {
  ticket: Ticket
  className: string
  /** Why it could not be done, for the place around the button to show; null once it is tried again. */
  onError(message: string | null): void
  /** On a row of the list: many buttons have this name there, and Tab stops at those of one row (TicketRow.tsx). */
  tabIndex?: number
  describedBy?: string
}

/** Changes a ticket through main, and says what was done to those who cannot see it move. */
async function change({ ticket, onError }: Pick<Props, 'ticket' | 'onError'>, work: (tickets: TdApi['tickets']) => Promise<Ticket>, done: string): Promise<void> {
  onError(null)
  try {
    useUi.getState().upsertTicket(await work(getApi().tickets))
    say([done])
  } catch (err) {
    onError(whyFailed(err, ticket))
  }
}

/**
 * A press that ignores the second click of a double click. What was pressed is often gone by then, and the button of the next row
 * stands under the pointer: rather a click too few than one on something else. A key has no count and always works.
 */
export const onPress = (run: () => void) => (e: MouseEvent): void => {
  if (e.detail <= 1) run()
}

/**
 * Puts a ticket, or one of its Slack messages, in To do and takes it out again. The icon says which it is now by being filled, and
 * the button's name by what a press does. `word`: beside the icon.
 */
export function TodoButton({ ticket, messageTs, word = false, className, onError, tabIndex, describedBy }: Props & { messageTs?: string; word?: boolean }) {
  const isOn = messageTs === undefined ? isTodo(ticket) : isTagged(ticket, messageTs)
  const label = isOn ? 'Remove from To do' : 'Add to To do'
  const toggle = (): Promise<void> =>
    change({ ticket, onError }, (tickets) => tickets.setTodo(askedAs(ticket.id), !isOn, ...(messageTs === undefined ? [] : [messageTs])), isOn ? 'Removed from To do' : 'Added to To do')
  return (
    <button type="button" className={`${className}${isOn ? ' is-tagged' : ''}`} data-control="todo" data-tour={word ? 'todo' : undefined} aria-label={label} aria-describedby={describedBy} tabIndex={tabIndex} title={label} onClick={onPress(() => void toggle())}>
      <Icon name="bookmark" size={13} />
      {word && 'To do'}
    </button>
  )
}

/** Marks a ticket in To do done. It has no session there, so there is nothing to stop and nothing to ask first. */
export function TickButton({ ticket, className, onError, tabIndex, describedBy }: Props) {
  const tick = (): void => void (cameByItself() || change({ ticket, onError }, (tickets) => tickets.markDone(ticket.id), 'Marked done'))
  return (
    <button type="button" className={className} data-control="tick" aria-label="Mark done" aria-describedby={describedBy} tabIndex={tabIndex} title="Mark done" onClick={onPress(tick)}>
      <Icon name="check" size={10} strokeWidth={3} />
    </button>
  )
}
