// What a search in all of Slack or Jira has found, or how far it is. Every word of a hit is other people's: it is shown as text, and
// the one link of it is the message or the issue itself, which main opens.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { NO_TICKET, ticketOf, type OutsideHit } from '@shared/outsideSearch'
import { plainParagraphs } from '@shared/sanitize'
import { parseSearch, sourceSearch } from '@shared/searchWords'
import { slackThreads } from '@shared/slackConversation'
import { partText, slackWords } from '@shared/slackThread'
import { shorten } from '@shared/text'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { TurnClock } from '../dashboard/TurnClock'
import { useOpenLink } from '../dashboard/MessageText'
import { shownFor, useUi } from '../store'
import { marked } from '../tickets/searchTickets'
import { dateLabel } from '../util/time'
import { openFound, type FoundAt } from './foundStore'
import { clearOutside, OUTSIDE_NAME, outsideWords, searchOutside, showOutside, type LastSearch } from './outsideStore'
import { Pieces } from './Pieces'

/** The keyboard goes where the click does, or to the ticket, and is not handed on. */
const letGo = (): void => (document.activeElement as HTMLElement | null)?.blur()

/** What is seen of a long message at first. */
const SHORT_CHARS = 480
const SHORT_LINES = 8

/** Where the message is on the page of the ticket, if that has it already: of one that is joined to another, on the page of that one. */
function placeIn(ticket: Ticket, ts: string | undefined): Pick<FoundAt, 'thread' | 'entry'> | undefined {
  const ui = useUi.getState()
  const row = ui.tickets[shownFor(ui, ticket.id) ?? ''] ?? ticket
  const thread = ts === undefined ? undefined : slackThreads(row).find((x) => x.ticket.slack?.messages?.some((m) => m.ts === ts))
  return thread && { thread: thread.key, entry: ts! }
}

function HitText({ hit, words }: { hit: OutsideHit; words: readonly string[] }) {
  const [isWhole, setIsWhole] = useState(false)
  const text = useMemo(() => (hit.source === 'slack' ? plainParagraphs(slackWords(hit.text).map(partText).join('')) : hit.text), [hit])
  const short = shorten(text.split('\n').slice(0, SHORT_LINES).join('\n'), SHORT_CHARS)
  if (text === '') return <p className="outside-text is-empty">(no text)</p>
  return (
    <>
      <p className="outside-text" dir="auto">
        <Pieces of={marked(isWhole ? text : short, words)} />
      </p>
      {short !== text && !isWhole && (
        <button type="button" className="outside-more" onClick={() => setIsWhole(true)}>
          Show all of it
        </button>
      )}
    </>
  )
}

function Hit({ hit, words, ticket }: { hit: OutsideHit; words: readonly string[]; ticket: Ticket | undefined }) {
  const { error, setError, open } = useOpenLink()
  const [isBusy, setIsBusy] = useState(false)
  const headId = useId()
  async function make(): Promise<void> {
    setIsBusy(true)
    setError(null)
    const made = await getApi()
      .search.makeTicket(hit.id)
      .catch((e: unknown) => ({ ok: false as const, reason: errorMessage(e) }))
    setIsBusy(false)
    if (!made.ok) setError(made.reason)
  }
  const openTicket = (t: Ticket): void => {
    letGo()
    openFound(t.id, placeIn(t, hit.slack?.ts))
    showOutside(false)
  }
  return (
    <li className="outside-hit">
      <div className="outside-head" id={headId}>
        {hit.source === 'slack' && <bdi className="outside-who">{hit.mine ? 'You' : (hit.who ?? 'Someone')}</bdi>}
        {hit.where !== hit.who && <bdi className={hit.source === 'jira' ? 'search-key' : undefined}>{hit.where}</bdi>}
        {hit.status !== undefined && <span>{hit.status}</span>}
        {hit.at !== undefined && <time dateTime={new Date(hit.at).toISOString()}>{dateLabel(hit.at, Date.now())}</time>}
      </div>
      <HitText hit={hit} words={words} />
      <div className="outside-actions">
        {(ticket || !hit.noTicket) && (
          // One button, so that the keyboard stays on it when the ticket is there.
          <button type="button" className="btn btn-small" aria-describedby={headId} aria-disabled={isBusy || undefined} onClick={() => (ticket ? openTicket(ticket) : !isBusy && void make())}>
            {ticket ? `Open ${ticket.key}` : isBusy ? 'Making a ticket…' : 'Make a ticket'}
          </button>
        )}
        {/* What is so for all of them is said once, above the list. */}
        {!ticket && hit.noTicket && hit.noTicket !== 'who' && <span className="outside-none">{NO_TICKET[hit.noTicket]}</span>}
        <button type="button" className="btn btn-small btn-ghost" title={hit.url} aria-describedby={headId} onClick={() => open(hit.url)}>
          Open in {OUTSIDE_NAME[hit.source]}
        </button>
      </div>
      {error && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

function Hits({ hits, unread, words, name }: { hits: OutsideHit[]; unread: number; words: readonly string[]; name: string }) {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const known = useMemo(() => {
    const all = [...Object.values(tickets), ...Object.values(merged)]
    return new Map(hits.map((h) => [h.id, ticketOf(h, all)]))
  }, [hits, tickets, merged])
  return (
    <>
      {hits.some((h) => h.noTicket === 'who' && !known.get(h.id)) && <p className="outside-note">{NO_TICKET.who}</p>}
      {hits.length === 0 ? (
        <p className="outside-note">Nothing found in {name}.</p>
      ) : (
        <ol className="outside-list" aria-label={`Found in ${name}, the newest first`}>
          {hits.map((h) => (
            <Hit key={h.id} hit={h} words={words} ticket={known.get(h.id)} />
          ))}
        </ol>
      )}
      <p className="outside-note">
        {unread > 0 && `${unread} more could not be read. `}
        {hits.length > 0 && 'The newest first, 20 at most. Nothing of this is saved but the tickets you make.'}
      </p>
    </>
  )
}

export function OutsidePanel({ last, onHidden }: { last: LastSearch; onHidden(): void }) {
  const { source, typed, startedAt, result } = last
  const name = OUTSIDE_NAME[source]
  const site = (result?.ok ? result.site : undefined) ?? last.site
  const panel = useRef<HTMLElement>(null)
  const words = useMemo(() => parseSearch(typed).words, [typed])
  // It takes the keyboard when it comes, and again when the button that had it is gone.
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus({ preventScroll: true })
  }, [startedAt])
  useEffect(() => {
    if (result && document.activeElement === document.body) panel.current?.focus({ preventScroll: true })
  }, [result])
  // When it goes with the keyboard in it, that is handed on.
  const handOn = useRef(onHidden)
  handOn.current = onHidden
  useLayoutEffect(() => {
    const el = panel.current
    return () => void (el?.contains(document.activeElement) && handOn.current())
  }, [])
  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (!(e.target instanceof Node) || panel.current?.contains(e.target)) return
      letGo()
      showOutside(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    showOutside(false)
  }
  let body: ReactNode
  if (!result) {
    body = (
      <p className="outside-note">
        Searching, <TurnClock since={startedAt} />. You can go on working: the field above says when it is done.
      </p>
    )
  } else if (!result.ok) {
    body = (
      <div className="outside-failed">
        <p className="inline-error" role="alert">
          {result.reason}
        </p>
        <button type="button" className="btn btn-small" onClick={() => void searchOutside(source, typed)}>
          Try again
        </button>
      </div>
    )
  } else body = <Hits hits={result.hits} unread={result.unread} words={words} name={name} />
  return (
    <section ref={panel} className="search-results outside-panel" role="dialog" aria-label={`Search in all of ${name}`} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="outside-top">
        <h2>
          All of {name}: <span dir="auto">{sourceSearch(typed, undefined)}</span>
        </h2>
        {site !== undefined && <span className="outside-site">{site}</span>}
        {result ? (
          <button type="button" className="btn btn-small btn-ghost" onClick={clearOutside}>
            Clear
          </button>
        ) : (
          <button type="button" className="btn btn-small" onClick={() => getApi().search.stop()}>
            Stop
          </button>
        )}
      </div>
      <div className="outside-body">{body}</div>
    </section>
  )
}

/** In the field, while the panel is away: how far the search is, or what it found. */
export function OutsideChip({ last, ref }: { last: LastSearch; ref: Ref<HTMLButtonElement> }) {
  const { source, result } = last
  const name = OUTSIDE_NAME[source]
  return (
    <button ref={ref} type="button" className="search-outside" aria-label={`${outsideWords(last).replace(/\.$/, '')}. Show it`} onClick={() => showOutside(true)}>
      {!result ? `${name}\u2026` : result.ok ? `${result.hits.length} in ${name}` : `${name}: failed`}
    </button>
  )
}
