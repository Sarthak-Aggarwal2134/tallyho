// "Join with …": a field and the tickets that it leaves, as in "Move to folder". A ticket that is chosen says who would lead, and only "Join", or
// Enter in the field, joins.
import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { asRow, fileOf, othersIn, partsOf } from '@shared/joined'
import { whereTicketsStand, type OwnFolder } from '@shared/folders'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { hiddenWords, leadWords } from '@shared/whoLeads'
import { useUi } from '../store'
import { Dialog } from './Dialog'
import { useGoesOn } from './GoesOn'
import { SourceTile } from './JoinedRows'
import { standingOf } from './folders'
import { joinTickets, keepBoth, keysOf } from './joinTickets'
import { newestFirst, searchTickets } from './searchTickets'
import { rowOf } from './TicketRow'

/** Up to so many the list shows; the rest is found by a word. */
const MAX_SHOWN = 50

interface Option {
  ticket: Ticket
  note: string | undefined
}

/** In which folder of the list the row of both will stand, when that is another one than now for one of them. It goes by the lead. */
export function folderWords(tickets: Record<string, Ticket>, own: readonly OwnFolder[], both: readonly Ticket[], lead: Ticket): string | undefined {
  const parts = both.flatMap(partsOf)
  const after = whereTicketsStand([...Object.values(tickets).filter((t) => !both.some((x) => x.id === t.id)), asRow(fileOf(lead), parts.filter((t) => t.id !== lead.id))], own)
  const folder = after.places.get(lead.id)?.folder
  const now = standingOf(tickets, own).places
  if (both.every((t) => now.get(t.id)?.folder === folder)) return undefined
  return `The row stands in ${folder === undefined ? 'no folder' : `the folder ${after.titles.get(folder) ?? folder}`} from then on.`
}

/** `onJoined`: with the lead, whose row has all of them now. The dialog is still there then. */
export function JoinWith({ ticket, picked, onClose, onJoined }: { ticket: Ticket; /** Chosen already, by a press that said so. */ picked?: { id: string; key: string } | undefined; onClose(): void; onJoined(leadId: string): void }): JSX.Element {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const [typed, setTyped] = useState(picked?.key ?? '')
  /** By its id: a sync can bring others before it. */
  const [marked, setMarked] = useState(picked?.id)
  const [isGoing, setGoing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const [listId, noteId, leadId] = [useId(), useId(), useId()]

  const options = useMemo((): Option[] => {
    const all = newestFirst(Object.values(tickets).filter((t) => t.id !== WATCHER_TICKET_ID && t.id !== ticket.id)).sort((a, b) => Number(a.done) - Number(b.done))
    const hits = typed.trim() === '' ? all.map((t) => ({ ticket: t, went: undefined })) : searchTickets(all, typed, Object.values(merged)).hits.filter((h) => h.ticket.id !== ticket.id)
    return hits.slice(0, MAX_SHOWN).map(({ ticket: t, went }) => {
      const others = othersIn(t)
      const joined = went && others.includes(went) ? `${went.key} is joined to it` : others.length > 0 ? `with ${keysOf(others)}` : undefined
      return { ticket: t, note: [t.done && 'Done', joined].filter(Boolean).join(', ') || undefined }
    })
  }, [tickets, merged, ticket.id, typed])
  const found = options.findIndex((o) => o.ticket.id === marked)
  // Nothing until the user has said what it is about: the newest ticket is as good as any.
  const at = found < 0 && options.length > 0 && typed.trim() !== '' ? 0 : found
  const chosen = options[at]?.ticket

  const all = useMemo(() => (chosen ? [...partsOf(ticket), ...partsOf(chosen)] : []), [chosen, ticket])
  const goesOn = useGoesOn(all)
  const who = chosen && goesOn.who
  const leads = chosen && goesOn.leads?.lead
  /** Those that have no row of their own by this press: the lead has the others of its own already. */
  const goes = leads ? [...partsOf(ticket), ...partsOf(chosen!)].filter((t) => t.id !== leads.id && !othersIn(tickets[leads.id] ?? leads).includes(t)) : []
  const words = who === undefined || 'choose' in who ? '' : 'refused' in who ? who.refused : `${leadWords(who)} ${keysOf(goes)} ${goes.length === 1 ? 'goes' : 'go'} into its row and onto its page.`
  const ownFolders = useUi((s) => s.ownFolders)
  const notes = useMemo(() => (who && 'lead' in who ? [hiddenWords(who), folderWords(tickets, ownFolders, [ticket, chosen!], who.lead)].filter((x) => x !== undefined) : []), [who, tickets, ownFolders, ticket, chosen])
  const optionId = (i: number): string => `${listId}-${i}`
  const { label, text } = rowOf(ticket, false)

  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' })
  }, [at, options])

  async function join(): Promise<void> {
    if (!chosen || !leads || isGoing || !goesOn.isReady) return
    setGoing(true)
    setError(null)
    const reason = await joinTickets(ticket.id, chosen.id, leads, goes, [], goesOn.said)
    setGoing(false)
    if (reason === undefined) onJoined(leads.id)
    else {
      setError(reason)
      goesOn.lookAgain()
    }
  }

  async function keep(): Promise<void> {
    if (!chosen || isGoing) return
    setGoing(true)
    setError(null)
    const reason = await keepBoth([ticket, chosen])
    setGoing(false)
    if (reason === undefined) onClose()
    else setError(reason)
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.nativeEvent.isComposing || e.target instanceof HTMLButtonElement || (e.target instanceof HTMLInputElement && e.target.type !== 'text') || e.metaKey || e.ctrlKey || e.altKey) return
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1 }[e.key]
    if (to !== undefined && options.length > 0) {
      e.preventDefault()
      setMarked(options[(to + options.length) % options.length]!.ticket.id)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // One that is still down has chosen "Join with …" in the menu.
      if (!e.repeat) void join()
    }
  }

  return createPortal(
    <Dialog title="Join with …" onClose={onClose}>
      <div className="move join" onKeyDown={onKeyDown}>
        <p className="move-what" dir="auto">
          <span className="move-who">{ticket.source === 'slack' ? `${ticket.key} ${label}` : label}</span> {text}
        </p>
        <label className="field">
          <span>Search the ticket that is about the same work</span>
          <input
            data-first
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-activedescendant={at >= 0 ? optionId(at) : undefined}
            aria-describedby={options.length === 0 ? noteId : leadId}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setMarked(undefined)
              setError(null)
            }}
          />
        </label>
        <ul ref={list} id={listId} role="listbox" aria-label="Tickets" className="move-list" aria-busy={isGoing || undefined}>
          {options.map(({ ticket: t, note }, i) => {
            const its = rowOf(t, false)
            return (
              <li
                key={t.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === at}
                className={`move-option join-option${i === at ? ' is-active' : ''}`}
                // The keyboard stays in the field. A press only chooses: what would come of it stands below the list.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMarked(t.id)
                  setError(null)
                }}
              >
                <SourceTile ticket={t} />
                <span className="move-key">{t.key}</span>
                <span className="move-name" dir="auto">
                  {t.source === 'slack' ? `${its.label}: ${its.text}` : its.text}
                </span>
                {note && (
                  <span className="move-note" title={note}>
                    {note}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
        {options.length === 0 && (
          <p id={noteId} className="move-hint">
            {typed.trim() === '' ? 'There is no other ticket.' : 'No other ticket has these words.'}
          </p>
        )}
        {goesOn.ask}
        <p id={leadId} className="join-leads" role="status" data-testid="who-leads">
          {[words, ...notes].join(' ')}
        </p>
        <p className="move-hint">Each keeps its file, its status in Jira and its threads. &quot;Separate&quot; brings one back as it was.</p>
        {error !== null && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {goesOn.worked.length > 1 && (
            <button type="button" className="btn" disabled={isGoing} title="Nothing is joined and no session is paused. The page of each says what is new in the other." onClick={() => void keep()}>
              Keep both
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={!leads || !goesOn.isReady || isGoing} onClick={() => void join()}>
            Join
          </button>
        </div>
      </div>
    </Dialog>,
    document.body
  )
}
