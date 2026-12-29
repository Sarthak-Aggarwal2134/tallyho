import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { OUTSIDE_SOURCES, type OutsideSource, type OutsideWay } from '@shared/outsideSearch'
import { parseSearch, sourceSearch, type SearchSource } from '@shared/searchWords'
import { ticketLabel } from '@shared/slackThread'
import { allowsLess } from '@shared/watcherTools'
import { WATCHER_TICKET_ID } from '@shared/ticket'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { epicStore, isAnyAsked } from '../tickets/epicStore'
import { marked, newestFirst, readyToSearch, searchTickets, whyFound, type TicketHit } from '../tickets/searchTickets'
import { useSourcesShown } from '../tickets/sourceFilter'
import { shortcutLetter } from '../util/shortcutLetter'
import { dateLabel, shortDate } from '../util/time'
import { openFound } from './foundStore'
import { OutsideChip, OutsidePanel } from './OutsidePanel'
import { clearOutside, isSearching, loadWays, OUTSIDE_NAME, outsideStore, outsideWords, searchOutside, showOutside } from './outsideStore'
import { Pieces } from './Pieces'

const MAX_RESULTS = 8
const RESULTS_ID = 'ticket-search-results'
const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)
const inTerminal = (target: EventTarget | null): boolean => target instanceof Element && target.closest('.xterm') !== null

const FILTERS: Array<{ of: SearchSource | undefined; label: string }> = [
  { of: undefined, label: 'All' },
  { of: 'slack', label: 'Slack' },
  { of: 'teams', label: 'Teams' },
  { of: 'jira', label: 'Jira' },
  { of: 'manual', label: 'Manual' }
]
const ticketsIn = (n: number): string => (n === 1 ? '1 ticket' : `${n} tickets`)

/** How long the tickets may be read at one time beside what the window does, and the rest in between. */
const READ_MS = 8
const REST_MS = 16
/** At the start other things come first. */
const FIRST_MS = 200

/** Tickets are taken apart for the search before anybody types: all of them at the first key would be a wait. */
function useReadyToSearch(): void {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  useEffect(() => {
    const all = [...Object.values(tickets), ...Object.values(merged)]
    const next = (): void => {
      if (!readyToSearch(all, READ_MS)) timer = setTimeout(next, REST_MS)
    }
    let timer = setTimeout(next, FIRST_MS)
    return () => clearTimeout(timer)
  }, [tickets, merged])
}

/** Below a hit: the sentence that holds the words, and who wrote it, where and when. */
function Why({ hit, typed }: { hit: TicketHit; typed: string }) {
  const found = whyFound(hit, typed)
  if (!found) return null
  if (found.kind === 'went') return <div className="search-why">{found.key} is part of it now</div>
  if (found.kind === 'joined') return <div className="search-why">{found.key} is joined to it</div>
  const { who, where, at, text } = found
  const isSamePlace = who.map((p) => p.text).join('') === where.map((p) => p.text).join('')
  return (
    <div className="search-why">
      <span className="search-text" dir="auto">
        <Pieces of={text} />
      </span>
      <span className="search-by">
        <bdi>
          <Pieces of={who} />
        </bdi>
        {!isSamePlace && where.length > 0 && (
          <>
            {who.length > 0 && ' in '}
            <Pieces of={where} />
          </>
        )}
        {at !== undefined && (
          <>
            {', '}
            <time dateTime={new Date(at).toISOString()} title={dateLabel(at, Date.now())}>
              {shortDate(at, Date.now())}
            </time>
          </>
        )}
      </span>
    </div>
  )
}

/** What a search outside takes, said before anybody pays for it. Until main has said how it goes there is nothing to say. */
function wayWords(source: OutsideSource, way: OutsideWay | undefined): string {
  if (!way) return ''
  if (!way.ok) return way.reason
  // Messages of bots and apps the connector leaves out unless it is asked for them, in the checks too.
  const slack = `${way.publicOnly ? 'Public channels only' : 'Your private channels and direct messages too'}, without messages of bots and apps. `
  const reach = source === 'slack' ? slack : way.site === undefined ? '' : `On ${way.site}. `
  return `${reach}${way.via === 'api' ? 'Takes a second or two, and none' : 'Takes about half a minute, and some'} of your usage limit`
}

/** Main is asked when the lines come up, and again when something may have changed: a check began, a token or another answer was saved, a search ended. */
function useWays(isWanted: boolean): Partial<Record<OutsideSource, OutsideWay>> {
  const watcher = useUi((s) => s.watcher.state)
  const hasToken = useUi((s) => s.jira.configured)
  const settings = useUi((s) => s.settings)
  const isRunning = outsideStore(isSearching)
  const isEpicAsked = epicStore(isAnyAsked)
  useEffect(() => {
    if (isWanted) void loadWays()
  }, [isWanted, watcher, hasToken, settings, isRunning, isEpicAsked])
  return outsideStore((s) => s.ways) ?? {}
}

/**
 * What Enter would open: a hit by its place in the list, or a search outside, which is paid for. So only the arrows lead to that one,
 * and never the pointer, which may only rest there. Null: the first hit.
 */
type Active = number | OutsideSource | null

/** "Search tickets" (⌘K): the words in the key, the title, people, channels and every message; Enter opens the highlighted ticket. */
export function TicketSearch() {
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const [typed, setTyped] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<Active>(null)
  const last = outsideStore((s) => s.last)
  const isPanel = outsideStore((s) => s.isShown && s.last !== null)
  const chip = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useReadyToSearch()

  const showList = open && !isPanel && typed.trim() !== ''
  const newest = useMemo(() => (showList ? newestFirst(Object.values(tickets).filter((t) => t.id !== WATCHER_TICKET_ID)) : []), [tickets, showList])
  const { hits, counts } = useMemo(() => searchTickets(newest, typed, Object.values(merged)), [newest, typed, merged])
  const { source, words } = useMemo(() => parseSearch(typed), [typed])
  // As in the list: only what this user has, and what they have typed.
  const shown = useSourcesShown()
  const filters = useMemo(() => FILTERS.filter((f) => f.of === undefined || shown.includes(f.of) || f.of === source), [shown, source])
  const results = hits.slice(0, MAX_RESULTS)
  const ways = useWays(showList && words.length > 0)
  const outside = showList && words.length > 0 ? OUTSIDE_SOURCES : []
  /** By what it is and not by its place: a hit that goes away must not leave its place to a search. */
  const places: Active[] = [...results.keys(), ...outside]
  const at = places.indexOf(typeof active === 'string' ? active : Math.min(active ?? 0, results.length - 1))
  const activeId = at < 0 ? undefined : `${RESULTS_ID}-${places[at]}`

  // Slack was searched with an answer that allowed more than the one now.
  const slackScope = useUi((s) => s.settings?.slackScope)
  useEffect(() => {
    if (last?.source === 'slack' && last.result && last.scope && allowsLess(slackScope ?? 'off', last.scope)) clearOutside()
  }, [last, slackScope])

  useEffect(() => {
    // ⌘K anywhere; Ctrl+K too, except inside the terminal, where it belongs to the shell (kill line).
    const onKey = (e: globalThis.KeyboardEvent): void => {
      // The printed letter on a Latin layout, the key's place on any other (Cyrillic, Greek…).
      if (shortcutLetter(e) !== 'k' || e.altKey || e.shiftKey) return
      if (!e.metaKey && !(e.ctrlKey && !inTerminal(e.target))) return
      // A dialog is open: the search behind it must not take the key (nor show its results above the overlay).
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /** The panel is gone with the keyboard in it: on to the button in the field, which is there only then, or else to the field. */
  const takeKeyboard = (): void =>
    void setTimeout(() => {
      if (!outsideStore.getState().isShown) (chip.current ?? input.current)?.focus()
    })
  const search = (text: string): void => {
    setTyped(text)
    setOpen(true)
    setActive(null)
  }
  const close = (): void => {
    setTyped('')
    setOpen(false)
    setActive(null)
    input.current?.blur()
  }
  const choose = (hit: TicketHit): void => {
    const found = whyFound(hit, typed)
    openFound(hit.ticket.id, found?.kind === 'message' ? found : undefined)
    close()
  }

  const chooseOutside = (source: OutsideSource): void => {
    if (!ways[source]?.ok) return
    setOpen(false)
    setActive(null)
    void searchOutside(source, typed)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    // Enter ends a word that is still being composed, as in Japanese, and Tab picks one.
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (places.length === 0) return
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive(places[(at < 0 ? (step > 0 ? 0 : places.length - 1) : at + step + places.length) % places.length]!)
    } else if (e.key === 'Enter') {
      const pick = places[at]
      if (pick === undefined || pick === null) return
      e.preventDefault()
      // One that is still down was meant for what was here before.
      if (e.repeat) return
      if (typeof pick === 'string') chooseOutside(pick)
      else choose(results[pick]!)
    } else if (e.key === 'Tab' && showList && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      const at = filters.findIndex((f) => f.of === source)
      search(sourceSearch(typed, filters[(at + (e.shiftKey ? filters.length - 1 : 1)) % filters.length]!.of))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  return (
    <div className="search" data-tour="search">
      <Icon name="search" />
      <input
        ref={input}
        className="search-input"
        type="text"
        role="combobox"
        aria-label="Search tickets"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={RESULTS_ID}
        aria-activedescendant={showList ? activeId : undefined}
        placeholder="Search tickets"
        spellCheck={false}
        autoComplete="off"
        value={typed}
        onChange={(e) => search(e.target.value)}
        onFocus={() => {
          setOpen(true)
          showOutside(false)
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {last && !isPanel && <OutsideChip ref={chip} last={last} />}
      <kbd className="search-kbd" aria-hidden="true">
        {isMac ? '⌘K' : 'Ctrl K'}
      </kbd>
      <span className="sr-only" role="status">
        {last && outsideWords(last)}
      </span>
      <span className="sr-only" role="status">
        {showList && `${ticketsIn(hits.length)} found. Tab changes the filter.`}
      </span>
      {showList && (
        // Keep focus in the field so the click lands before the list closes on blur.
        <div className="search-results" onMouseDown={(e) => e.preventDefault()}>
          <div className="search-filters" role="group" aria-label="Filter">
            {filters.map(({ of, label }) => (
              <button
                key={label}
                type="button"
                className="search-filter"
                tabIndex={-1}
                aria-pressed={of === source}
                aria-label={`${label}, ${ticketsIn(counts[of ?? 'all'])}`}
                onClick={() => search(sourceSearch(typed, of))}
              >
                {label} <span className="search-count">{counts[of ?? 'all']}</span>
              </button>
            ))}
            <span className="search-hint" aria-hidden="true">
              <kbd>Tab</kbd> next filter
            </span>
          </div>
          <ul className="search-list" id={RESULTS_ID} role="listbox" aria-label="Tickets found">
            {results.length === 0 && (
              <li className="search-empty" role="presentation">
                No tickets match.
              </li>
            )}
            {results.map((hit, i) => (
              <li
                key={hit.ticket.id}
                id={`${RESULTS_ID}-${i}`}
                role="option"
                aria-selected={i === at}
                className={`search-result${i === at ? ' is-active' : ''}`}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(hit)}
              >
                <div className="search-line">
                  <span className="search-key">
                    <Pieces of={marked(hit.ticket.key, words)} />
                  </span>
                  <span className="search-title">
                    <Pieces of={marked(ticketLabel(hit.ticket), words)} />
                  </span>
                  {hit.ticket.done && <span className="search-tag">Done</span>}
                </div>
                <Why hit={hit} typed={typed} />
              </li>
            ))}
            {hits.length > results.length && (
              <li className="search-empty" role="presentation">
                {hits.length - results.length} more. One more word finds fewer.
              </li>
            )}
            {outside.map((of, i) => (
              <li
                key={of}
                id={`${RESULTS_ID}-${of}`}
                role="option"
                aria-selected={places[at] === of}
                aria-disabled={!ways[of]?.ok || undefined}
                className={`search-result is-outside${i === 0 ? ' is-first' : ''}${places[at] === of ? ' is-active' : ''}`}
                onClick={() => chooseOutside(of)}
              >
                <div className="search-line">Search all of {OUTSIDE_NAME[of]}</div>
                <div className="search-why">{wayWords(of, ways[of])}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {isPanel && last && <OutsidePanel last={last} onHidden={takeKeyboard} />}
    </div>
  )
}
