import { useMemo } from 'react'
import { ticketLabel } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { noticeText } from '../settings/noticeText'
import { useUi } from '../store'
import { mergeNote } from './mergeNote'
import { Toast } from './Toast'

/** A ticket's key and name on one line. */
function Named({ ticket, isPart = false }: { ticket: Ticket; isPart?: boolean }) {
  const name = ticketLabel(ticket)
  return (
    <p className={isPart ? 'muted' : undefined} title={`${ticket.key} ${name}`}>
      {isPart && 'with '}
      <span className="toast-key">{ticket.key}</span> {name}
    </p>
  )
}

/** What main says about the user's files, until it is answered. Of merged tickets how many, and which ones when asked. */
export function FileNote({ notice, onDismiss, onOpenSettings }: { notice: string; onDismiss(): void; onOpenSettings(): void }) {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const short = useMemo(() => mergeNote(notice, { tickets, merged }), [notice, tickets, merged])
  const list = short && short.homes.length > 0 && (
    <ul className="toast-merged">
      {short.homes.map(({ home, from }) => (
        <li key={home.id}>
          <Named ticket={home} />
          {from.map((t) => (
            <Named key={t.id} ticket={t} isPart />
          ))}
        </li>
      ))}
    </ul>
  )
  return <Toast text={short?.text ?? noticeText(notice, { ...merged, ...tickets })} urgent onDismiss={onDismiss} onOpenSettings={onOpenSettings} {...(list && { more: { label: 'Show which', body: list } })} />
}
