// What Jira says about a ticket's issue, in the header beside the ticket's own status, which says what Claude does. A click
// lists the changes Jira allows, and picking one makes it: the only thing in the app that changes an issue in Jira. What was asked for is
// never shown as the status; that is always what the ticket has from Jira, or a sync's own words, such as "Done in Jira"
// (real-data design, section 12). After a change whose end nobody saw it says nothing of the status until Jira was read.
import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { isStatusKnown } from '@shared/jira'
import { LIST_KEEPS_MS, MAY_HAVE_GONE_THROUGH, NO_MOVES, type JiraMove, type JiraMoveResult, type JiraMoves, type JiraRoute, type JiraVia } from '@shared/jiraMoves'
import { othersIn } from '@shared/joined'
import { slackRefs } from '@shared/sameWork'
import { isWaiting as waitsForReply, waitingAsks } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { ChipMenu } from '../shell/ChipMenu'
import { Icon } from '../shell/Icon'
import { ticketWith, useUi } from '../store'
import { keysOf } from '../tickets/joinTickets'
import { DoneButton } from '../tickets/TicketActions'

/** A click this soon after the list opened, or moved, was meant for what was there before. */
const SETTLES_MS = 400

interface Note {
  text: string
  /** `quiet`: only spoken, for the chip shows it. */
  tone: 'problem' | 'news' | 'quiet'
  offersDone?: boolean
  /** The rest is to be seen or done in Jira. */
  opensJira?: boolean
  /** It says why the status is not known. */
  isOfDoubt?: true
}

/** What goes on with one ticket's status. Kept here, not in the chip: a change goes on while another ticket is shown. */
interface Going {
  asking?: JiraVia
  /** The issue is read again, after a change whose end nobody saw. */
  isChecking?: boolean
  /** The status a change leads to, while it runs. */
  movingTo?: string
  list?: Extract<JiraMoves, { ok: true }> & { at: number }
  /** The list came while the person was elsewhere, and was not opened over what they did. */
  isWaiting?: boolean
  /** Why the last list could not be had. */
  failed?: string
  note?: Note
}

const useGoing = create<Record<string, Going>>(() => ({}))
const setGoing = (id: string, going: Going): void => useGoing.setState({ [id]: going })
const goingOf = (id: string): Going => useGoing.getState()[id] ?? NOTHING
const NOTHING: Going = {}
/** Changes after which the issue was read again by itself, or need not be, in this window: one that cannot be read is not asked for on every look. */
const checked = new Set<string>()
const changeOf = (t: Ticket): string => `${t.id} ${t.jiraChange?.at ?? ''}`
/** The chips on the page, by ticket. */
const chips = new Map<string, HTMLElement>()
/** Its chip can be seen: in Flip the dashboard is there, and inert, while the terminal is shown. */
const isInSight = (id: string): boolean => chips.get(id)?.closest('[inert]') === null
const listeners = new Set<(text: string) => void>()
/** A failure whose ticket is not on the screen, once, for the window to say. It also waits on its own ticket. */
export function onJiraNews(cb: (text: string) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
/** What was said or listed of it here. A change that runs from here goes on, and says its end. */
export const forgetStatus = (id: string): void => void (isBusy(goingOf(id)) || setGoing(id, NOTHING))
/** For tests: as after a start of the app. */
export function resetJiraStatus(): void {
  useGoing.setState({}, true)
  checked.clear()
}

const isBusy = (g: Going): boolean => g.asking !== undefined || g.movingTo !== undefined || g.isChecking === true

function fail(t: Ticket, going: Omit<Going, 'note'>, note: Note): void {
  setGoing(t.id, { ...going, note })
  if (!isInSight(t.id)) for (const cb of [...listeners]) cb(`${t.key}: ${note.text}`)
}

/** Reads the list; true once it is there. */
async function ask(t: Ticket, via: JiraVia): Promise<boolean> {
  if (isBusy(goingOf(t.id))) return false
  setGoing(t.id, { asking: via })
  const r = await getApi()
    .jira.moves(t.id)
    .catch((err: unknown): JiraMoves => ({ ok: false, reason: errorMessage(err) }))
  if (r.ok) setGoing(t.id, { list: { ...r, at: Date.now() }, isWaiting: true })
  // That there is nothing to choose is an answer, and no failure.
  else fail(t, { failed: r.reason }, { text: r.reason, tone: r.reason === NO_MOVES ? 'news' : 'problem' })
  return r.ok
}

/** Makes one change, once, and takes over what Jira says afterwards. Its list is used up. */
async function make(t: Ticket, move: JiraMove): Promise<void> {
  if (isBusy(goingOf(t.id))) return
  setGoing(t.id, { movingTo: move.to })
  const r = await getApi()
    .jira.move(t.id, move.id)
    .catch((): JiraMoveResult => ({ ok: false, reason: `${MAY_HAVE_GONE_THROUGH}. Look in Jira.`, opensJira: true }))
  // Its end is seen here. If nobody can say what came of it, asking again at once would not help either.
  checked.add(changeOf(ticketNow(t)))
  if (!r.ok) return fail(t, {}, { text: r.reason, tone: 'problem', opensJira: r.opensJira })
  useUi.getState().upsertTicket(r.ticket)
  const status = statusOf(r.ticket)
  const isThere = status === move.to
  const offersDone = isThere && move.category === 'done'
  const text = `Jira says ${status} now.${r.said === undefined ? '' : ` ${r.said}`}`
  setGoing(t.id, { note: { text, tone: isThere && !offersDone && r.said === undefined ? 'quiet' : 'news', offersDone } })
}

/** Reads the issue again after a change whose end nobody saw. */
async function check(t: Ticket): Promise<void> {
  if (isBusy(goingOf(t.id))) return
  setGoing(t.id, { isChecking: true })
  const r = await getApi()
    .jira.check(t.id)
    .catch((err: unknown): JiraMoveResult => ({ ok: false, reason: errorMessage(err) }))
  if (!r.ok) {
    // Another window saw its end, and the status is known: only what came of it is to be said.
    const isKnown = isStatusKnown(ticketNow(t))
    return setGoing(t.id, { note: isKnown ? { text: r.reason, tone: 'problem', opensJira: r.opensJira } : { text: `${NOT_SEEN} ${r.reason}`, tone: 'news', opensJira: true, isOfDoubt: true } })
  }
  useUi.getState().upsertTicket(r.ticket)
  setGoing(t.id, { note: { text: `Jira says ${statusOf(r.ticket)} now.`, tone: 'quiet' } })
}
const NOT_SEEN = 'The app did not see the end of the last change.'
const ticketNow = (t: Ticket): Ticket => ticketWith(useUi.getState(), t.id) ?? t

const statusOf = (t: Ticket): string => t.sourceStatus || 'Unknown'

/**
 * What Jira says of a ticket, for its row; undefined for one that is not from Jira, and while nobody knows. A change that runs in
 * this window is no doubt yet: until it ends the row says what Jira said last.
 */
export function useJiraStatus(t: Ticket): string | undefined {
  const isMoving = useGoing((s) => s[t.id]?.movingTo !== undefined)
  return t.source === 'jira' && (isMoving || isStatusKnown(t)) ? t.sourceStatus : undefined
}

/** Whether the status can be changed from here. Asked for again when something it depends on may have changed. */
function useRoute(ticket: Ticket): { route: JiraRoute | null; look(): Promise<JiraRoute> } {
  const [route, setRoute] = useState<JiraRoute | null>(null)
  const { id, url } = ticket
  const token = useUi((s) => `${s.jira.configured} ${s.jira.site ?? ''}`)
  // A check of the watcher is what finds the connector's tools.
  const lastCheck = useUi((s) => `${s.watcherRuns[0]?.id ?? ''} ${s.watcherRuns[0]?.outcome ?? ''}`)
  const look = useCallback(async (): Promise<JiraRoute> => {
    let next: JiraRoute
    try {
      next = await getApi().jira.route(id)
    } catch (err) {
      next = { ok: false, reason: errorMessage(err) }
    }
    setRoute(next)
    return next
  }, [id])
  useEffect(() => void look(), [look, url, token, lastCheck])
  useEffect(() => {
    const again = (): void => void look()
    const events = ['online', 'offline', 'focus'] as const
    for (const e of events) window.addEventListener(e, again)
    return () => events.forEach((e) => window.removeEventListener(e, again))
  }, [look])
  return { route, look }
}

const labelOf = (m: JiraMove): string => {
  const own = hasOwnName(m) ? ` · ${m.name}` : ''
  return `${m.to}${own}${m.needsFields ? '. Needs more details: opens the issue in Jira' : m.mayNeedFields ? '. May need more details' : ''}`
}
const hasOwnName = (m: JiraMove): boolean => m.name !== '' && m.name.toLowerCase() !== m.to.toLowerCase()

function MovesMenu({ ticket, moves, chip, onPick, onClose }: { ticket: Ticket; moves: JiraMove[]; chip: HTMLElement; onPick(m: JiraMove): void; onClose(toChip: boolean): void }) {
  return (
    <ChipMenu chip={chip} label={`Change the status of ${ticket.key} in Jira`} onClose={onClose}>
      {(sinceOpen) =>
        moves.map((m) => (
          <button
            key={m.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            aria-label={labelOf(m)}
            title={labelOf(m)}
            onClick={(e) => {
              // `detail` is 0 for a key: whoever went there with the arrows means it.
              if (e.detail === 0 || sinceOpen() >= SETTLES_MS) onPick(m)
            }}
          >
            <i className={`jira-mark mark-${m.category ?? 'todo'}`} aria-hidden="true" />
            <span className="jira-text">
              <span className="jira-to">{m.to}</span>
              {hasOwnName(m) && <span className="jira-name">{m.name}</span>}
              {(m.needsFields || m.mayNeedFields) && <span className="jira-needs">{m.needsFields ? 'Needs more details' : 'May need more details'}</span>}
            </span>
          </button>
        ))
      }
    </ChipMenu>
  )
}

/** "Mark done" is for all of a row: ", with SLACK-8 (1 open question)". Those that are done already are not named. */
function withOthers(ticket: Ticket): string {
  const its = othersIn(ticket).filter((t) => !t.done).map((t): { key: string } => {
    // One that waits though no message is known counts as one.
    const open = Math.max(slackRefs(t).reduce((sum, ref) => sum + waitingAsks(ref).length, 0), waitsForReply(t) ? 1 : 0)
    return { key: open === 0 ? t.key : `${t.key} (${open} open ${open === 1 ? 'question' : 'questions'})` }
  })
  return its.length === 0 ? '' : `, with ${keysOf(its)}`
}

function Chip({ ticket }: { ticket: Ticket }) {
  const { id } = ticket
  const going = useGoing((s) => s[id]) ?? NOTHING
  const { route, look } = useRoute(ticket)
  const [isOpen, setOpen] = useState(false)
  /** It is on the page of its lead: "Mark done" there is for all, and not for this one issue. */
  const isJoined = useUi((s) => id in s.merged)
  const chip = useRef<HTMLButtonElement>(null)
  const { asking, movingTo, isChecking, list, note } = going
  const status = statusOf(ticket)
  /** A change was sent, and Jira was not read since: what the ticket has may be old. */
  const isUnknown = !isStatusKnown(ticket) && movingTo === undefined

  /** What it lists was allowed from the status that the ticket still has, a moment ago. Asked when it counts: it gets old by itself. */
  const isGood = (): boolean => list !== undefined && !isUnknown && list.current === status && Date.now() - list.at < LIST_KEEPS_MS
  const isWaiting = !isOpen && going.isWaiting === true && isGood()
  const isPulledAway = isOpen && list !== undefined && list.current !== status

  useEffect(() => {
    if (chip.current) chips.set(id, chip.current)
    return () => void chips.delete(id)
  }, [id])
  useEffect(() => {
    if (!isUnknown || checked.has(changeOf(ticket))) return
    checked.add(changeOf(ticket))
    void check(ticket)
  }, [isUnknown, id, ticket])
  // It is known by now, and the doubt is over.
  useEffect(() => {
    if (!isUnknown && note?.isOfDoubt) setGoing(id, { ...goingOf(id), note: { text: `Jira says ${status} now.`, tone: 'quiet' } })
  }, [isUnknown, note, id, status])
  // The list goes when it is no longer good, and with it "Choose a status".
  useEffect(() => {
    if (!isWaiting || !list) return
    const timer = setTimeout(() => setGoing(id, { ...goingOf(id), list: undefined, isWaiting: undefined }), list.at + LIST_KEEPS_MS - Date.now())
    return () => clearTimeout(timer)
  }, [isWaiting, list, id])
  useEffect(() => {
    if (!isPulledAway) return
    setOpen(false)
    chip.current?.focus()
    setGoing(id, { note: { text: `The status changed to ${status}. Choose again.`, tone: 'quiet' } })
  }, [isPulledAway, id, status])

  const open = (): void => {
    const { list: found } = goingOf(id)
    setGoing(id, { list: found })
    setOpen(true)
  }
  const close = (toChip: boolean): void => {
    setOpen(false)
    if (toChip) chip.current?.focus()
  }
  const dismiss = (): void => {
    setGoing(id, { ...goingOf(id), note: undefined })
    chip.current?.focus()
  }
  const say = (text: string, tone: Note['tone']): void => setGoing(id, { ...goingOf(id), note: { text, tone } })
  const complain = (text: string): void => say(text, 'problem')

  async function onChip(): Promise<void> {
    if (isBusy(going)) return
    if (isOpen) return close(true)
    // What was missing may be there by now.
    const way = route?.ok ? route : await look()
    if (!way.ok) return say(way.reason, 'news')
    // One of Claude Code opens again without asking, as each takes a run. Jira itself answers at once, so it is asked each time.
    if (isGood() && (list?.via === 'claude' || going.isWaiting)) return open()
    // It can take a while: a list never opens over what the person does by then.
    if ((await ask(ticket, way.via)) && chip.current && document.activeElement === chip.current) open()
  }

  function onPick(move: JiraMove): void {
    if (cameByItself()) return close(false)
    close(true)
    if (move.needsFields) openInJira()
    else void make(ticket, move)
  }

  function openInJira(): void {
    getApi()
      .system.openLink(ticket.url ?? '')
      .catch((err: unknown) => complain(errorMessage(err)))
  }

  const blocked = route?.ok === false ? route.reason : undefined
  const off = blocked ?? going.failed
  const doing = asking ? (asking === 'claude' ? 'Asking Claude Code…' : 'Asking Jira…') : movingTo !== undefined ? `Moving to ${movingTo}…` : isChecking ? 'Checking Jira…' : undefined
  const shown = isUnknown ? 'Not known' : status
  /** What stands on the chip for a while, in the room of the status and the arrow: the header must not jump under a click. All of it is in the tooltip and is spoken. */
  const brief = asking ? 'Asking…' : movingTo !== undefined ? 'Moving…' : isChecking ? 'Wait…' : isWaiting ? 'Choose' : undefined
  const hint = doing ?? (isUnknown && blocked === undefined ? `${NOT_SEEN} Look again` : blocked !== undefined ? `It can't be changed here. ${blocked}` : going.failed !== undefined ? `${going.failed.replace(/\.$/, '')}. Try again` : isWaiting ? 'Choose a status' : 'Change it')
  const isShown = note !== undefined && note.tone !== 'quiet'

  return (
    <>
      <button
        ref={chip}
        type="button"
        data-tour="jira-status"
        className={`jira-chip${off !== undefined && !doing ? ' is-off' : ''}${doing ? ' is-busy' : ''}${isWaiting ? ' is-waiting' : ''}`}
        aria-label={`Jira status: ${shown}. ${hint}`}
        title={off !== undefined && !doing ? off : `${shown}. ${hint}`}
        aria-disabled={blocked !== undefined || undefined}
        aria-busy={doing !== undefined || undefined}
        {...(blocked === undefined && { 'aria-haspopup': 'menu' as const, 'aria-expanded': isOpen })}
        onClick={() => void onChip()}
      >
        <Icon name="diamond" size={11} />
        <span className="jira-word">Jira</span>
        {brief === undefined ? (
          <span className="jira-now">{shown}</span>
        ) : (
          <span className="jira-now" data-holds={shown}>
            <span className="jira-brief">{brief}</span>
          </span>
        )}
        {blocked === undefined && <Icon name="chevron-down" size={12} />}
      </button>
      {isOpen && list && !isPulledAway && chip.current && <MovesMenu ticket={ticket} moves={list.moves} chip={chip.current} onPick={onPick} onClose={close} />}
      <div className={`jira-note${isShown ? '' : ' sr-only'}${note?.tone === 'problem' ? ' is-problem' : ''}`}>
        <span role="status">{note?.text ?? doing ?? (isWaiting ? "Jira's status changes are here. Choose one." : '')}</span>
        {isShown && note.offersDone && !ticket.done && !isJoined && <DoneButton ticket={ticket} label={`Mark done here too${withOthers(ticket)}`} className="btn btn-small" onDone={dismiss} onError={complain} />}
        {isShown && note.opensJira && (
          <button type="button" className="btn btn-small" onClick={openInJira}>
            Open in Jira
          </button>
        )}
        {isShown && (
          <button type="button" className="btn btn-small btn-ghost" onClick={dismiss}>
            Dismiss
          </button>
        )}
      </div>
    </>
  )
}

/** Only for a ticket from Jira. */
export function JiraStatus({ ticket }: { ticket: Ticket }) {
  return ticket.source === 'jira' ? <Chip key={ticket.id} ticket={ticket} /> : null
}
