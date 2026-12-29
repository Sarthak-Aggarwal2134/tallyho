// "Move to folder": a field and what it leaves of the folders. Enter takes the first, or the one that the arrows have come to.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { chatOf, chatWords } from '@shared/folders'
import type { Ticket } from '@shared/ticket'
import { plural } from '../dashboard/change/parts'
import { useUi } from '../store'
import { Dialog } from './Dialog'
import { chatTickets, moveOptions, type MoveOption } from './moveOptions'
import { moveTicket } from './moveTicket'
import { rowOf } from './TicketRow'

/** What an entry is, wherever it stands in the list. The way out of another folder is another one. */
const whatIs = (o: MoveOption): string => (o.id === 'out' ? o.label : o.id)

/** `onMoved`: it stands somewhere else now, maybe. The dialog is still there then. */
export function MoveToFolder({ ticket, onClose, onMoved }: { ticket: Ticket; onClose(): void; onMoved(): void }) {
  const tickets = useUi((s) => s.tickets)
  const own = useUi((s) => s.ownFolders)
  const [typed, setTyped] = useState('')
  const [all, setAll] = useState(false)
  /** The marked entry, by what it is: a sync can bring others before it. Undefined: the first is to be marked. */
  const [marked, setMarked] = useState<string>()
  /** The marked one went and the first has the mark, but nobody has looked since: an Enter may still be meant for the other. */
  const [isUnseen, setUnseen] = useState(false)
  const [isGoing, setGoing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const [listId, noteId] = [useId(), useId()]
  const chat = useMemo(() => chatOf(ticket), [ticket])
  const options = useMemo(() => moveOptions(ticket, { tickets, own, typed, all }), [ticket, tickets, own, typed, all])
  const along = useMemo(() => (all ? chatTickets(ticket, tickets, own) : undefined), [all, ticket, tickets, own])
  const found = options.findIndex((o) => whatIs(o) === marked)
  if (found < 0 && options.length > 0) {
    setMarked(whatIs(options[0]!))
    setUnseen(marked !== undefined)
  }
  const at = found < 0 && options.length > 0 ? 0 : found
  /** The user has come to this one, or, with none, asks for another list. */
  const mark = (option?: MoveOption): void => {
    setMarked(option && whatIs(option))
    setUnseen(false)
  }
  const optionId = (i: number): string => `${listId}-${i}`
  const { label, text } = rowOf(ticket, false)

  // In braces: Chrome gives a promise for it, and an effect may give React nothing but its end.
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: 'nearest' })
  }, [at, options])

  async function take(option: MoveOption | undefined): Promise<void> {
    if (!option || option.isOff || isGoing) return
    if (!option.goes) return onClose()
    setGoing(true)
    setError(null)
    const reason = await moveTicket(ticket.id, option.goes.to, option.goes.all)
    setGoing(false)
    if (reason === undefined) onMoved()
    else setError(reason)
  }

  function onKeyDown(e: KeyboardEvent): void {
    // A button has its own use of these, and so has a word that is being put together, as in Japanese.
    if (e.nativeEvent.isComposing || e.target instanceof HTMLButtonElement || e.metaKey || e.ctrlKey || e.altKey) return
    const to = { ArrowDown: at + 1, ArrowUp: at - 1 }[e.key]
    if (to !== undefined && options.length > 0) {
      e.preventDefault()
      mark(options[(to + options.length) % options.length])
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // One that is still down has chosen "Move to folder" in the menu.
      if (e.repeat || isGoing) return
      if (!isUnseen || at < 0) return void take(options[at])
      setUnseen(false)
      setError(`What was marked is not there any more. Press Enter again for “${options[at]!.label}”.`)
    }
  }

  return createPortal(
    <Dialog title="Move to folder" onClose={onClose}>
      <div className="move" onKeyDown={onKeyDown}>
        <p className="move-what" dir="auto">
          <span className="move-who">{label}</span> {text}
        </p>
        <label className="field">
          <span>Search your folders, or name a new one</span>
          <input
            data-first
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-activedescendant={at >= 0 ? optionId(at) : undefined}
            aria-describedby={options.length === 0 ? noteId : undefined}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              mark()
              setError(null)
            }}
          />
        </label>
        <ul ref={list} id={listId} role="listbox" aria-label="Folders" className="move-list" aria-busy={isGoing || undefined}>
          {options.map((o, i) => (
            <li
              key={o.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === at}
              aria-disabled={o.isOff}
              className={`move-option${i === at ? ' is-active' : ''}${o.id === 'new' || o.id === 'out' ? ' is-apart' : ''}`}
              onMouseMove={() => mark(o)}
              // The keyboard stays in the field.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void take(o)}
            >
              <span className="move-name" dir="auto">
                {o.label}
              </span>
              {o.key && <span className="move-key">{o.key}</span>}
              {o.note && <span className="move-note">{o.note}</span>}
            </li>
          ))}
        </ul>
        {options.length === 0 && (
          <p id={noteId} className="move-hint">
            No folder yet. Type a name to make one.
          </p>
        )}
        {chat && (
          <div>
            <label className="radio">
              <input
                type="checkbox"
                checked={all}
                onChange={(e) => {
                  setAll(e.target.checked)
                  mark()
                }}
              />
              <span dir="auto">{chatWords(chat)}, also what comes later</span>
            </label>
            {along && (
              <p className="move-hint" role="status">
                {along.go > 0 ? `${plural(along.go, 'more open ticket goes', 'more open tickets go')} along. ` : 'It has no other open ticket now. '}
                {along.stay > 0 && `${plural(along.stay, 'stays', 'stay')} where you have put ${along.stay === 1 ? 'it' : 'them'} by hand. `}
                An epic is Jira's, so all of a conversation goes only into a folder of your own.
              </p>
            )}
          </div>
        )}
        {ticket.source === 'jira' && <p className="move-hint">This is only for the list here. Nothing changes in Jira.</p>}
        {error !== null && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>,
    document.body
  )
}
