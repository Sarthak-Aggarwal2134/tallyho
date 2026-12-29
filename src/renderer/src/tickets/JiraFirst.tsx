// "Create a Jira ticket first" in the Start dialog, and "Create a Jira ticket" on a page: the form of "New ticket" for Jira, for a ticket that is there
// (docs/architecture/new-tickets.md). One press makes the issue and joins the two, and "Start" is another one, in the dialog that comes then. Nothing
// goes out but by a click on the button, or ⌘Enter in a field.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type JSX, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { askedFor, becomesWords, canHaveIssue, leadsOn, quotedMessage } from '@shared/issueFor'
import type { StartOptions } from '@shared/ipc'
import type { JiraProject } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import type { Leads } from '@shared/whoLeads'
import { useOpenLink } from '../dashboard/MessageText'
import { SETTLES_MS } from '../dashboard/SlackReply'
import { isOwnWindow } from '../popout/ownWindow'
import { isSendKey, SEND_ARIA, SEND_KEYS } from '../shell/shortcuts'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { JiraFields } from './JiraFields'
import { closeJiraFlow, createFor, formFor, lookFor, NOT_JOINED, openJiraFlow, readFor, useJiraFlow, type JiraFlow } from './jiraFlow'
import { jiraNow, looksFirst, newTicketProblem, type NewTicketState, type TicketForm } from './newTicketStore'

/** Whether an issue can be made for it here: that makes one row of two, so it is for the app to show, and only for somebody who has tickets from Jira. */
export function useCanHaveIssue(ticket: Ticket | undefined): boolean {
  const hasJira = useUi((s) => [s.tickets, s.merged].some((all) => Object.values(all).some((t) => t.source === 'jira')))
  return ticket !== undefined && hasJira && !isOwnWindow() && canHaveIssue(ticket)
}

export interface JiraFirst {
  isOffered: boolean
  /** The tick. */
  isOn: boolean
  setOn(on: boolean): void
  form: TicketForm
  s: NewTicketState
  /** The one that leads the row of both, when that is not the new issue. */
  on: Leads | undefined
  /** An earlier press: `waits` for what Jira says, or it is `made` and not joined. */
  waits?: Ticket
  made?: Ticket
  /** In which project it will be. */
  project: JiraProject | null
}

export function useJiraFirst(ticket: Ticket, startsOn: boolean): JiraFirst {
  const [isTicked, setOn] = useState(startsOn)
  const form = useMemo(() => formFor(ticket), [ticket.id])
  const s = form.use()
  const [tickets, merged, running, startingSince] = [useUi((x) => x.tickets), useUi((x) => x.merged), useUi((x) => x.running), useUi((x) => x.startingSince)]
  const before = useMemo(() => askedFor(ticket, [...Object.values(tickets), ...Object.values(merged)]), [ticket, tickets, merged])
  const canHave = useCanHaveIssue(ticket)
  const isOffered = canHave || s.going !== null
  const isOn = isTicked && isOffered
  const isAsked = before.waits !== undefined || before.made !== undefined
  useEffect(() => {
    if (isOn && !isAsked) void readFor(form)
  }, [isOn, isAsked, form])
  return { isOffered, isOn, setOn, form, s, on: leadsOn(ticket, (id) => running?.includes(id) === true || id in startingSince), ...before, project: s.project }
}

/** What stands below the tick, and the button for it. `without`: starts the ticket by itself, while Jira has not answered. */
export function useJiraPart(ticket: Ticket, first: JiraFirst, o: { onCreate(): void; without?: { isBlocked: boolean; start(e: MouseEvent): void } }): { body: JSX.Element; notes?: JSX.Element; button: JSX.Element | null; onKey(e: KeyboardEvent): void; closes: string } {
  const { s, form, on, waits, made } = first
  const main = useRef<HTMLButtonElement>(null)
  const settledAt = useRef(0)
  const notesId = useId()
  const { error, open } = useOpenLink()
  const isGoing = s.going !== null
  const { shown } = jiraNow(s)
  const unknown = shown?.unknown ?? []
  const problem = newTicketProblem(s)
  const quoted = useMemo(() => quotedMessage(ticket), [ticket])
  const way = s.ways.jira
  const maybe = waits?.jiraNew?.maybe ?? []
  const is = waits ? 'waits' : made ? 'made' : unknown.length > 0 ? 'unknown' : 'form'
  // What a press would do, but for what is typed and chosen, which nobody but the user changes.
  const what = [first.isOn, is, maybe.length > 0, s.project?.site, s.project?.key, shown?.type.id, shown?.readAt, on?.lead.id, isGoing].join('|')
  useLayoutEffect(() => {
    settledAt.current = Date.now()
    // The button that was pressed can have gone with what it was for.
    if (first.isOn && (!document.activeElement || document.activeElement === document.body)) main.current?.focus()
  }, [what])

  const isMeant = (): boolean => !isGoing && Date.now() - settledAt.current >= SETTLES_MS
  function press(e: KeyboardEvent | MouseEvent): void {
    e.preventDefault()
    if (is !== 'form' || problem !== undefined || !isMeant()) return
    main.current?.focus()
    void createFor(ticket, on)
    o.onCreate()
  }
  function again(): void {
    if (!isMeant()) return
    void lookFor(ticket, on)
    o.onCreate()
  }
  function onKey(e: KeyboardEvent): void {
    // On another button it is a press of that one.
    if (!first.isOn || !isSendKey(e) || (e.target instanceof HTMLButtonElement && e.target !== main.current)) return
    e.preventDefault()
    // One that is held down was pressed for something else.
    if (!e.repeat) press(e)
  }

  const said = s.said ?? error
  const alert = said !== null && said !== undefined && said !== '' && (
    <p className="inline-error" role="alert">
      {said}
    </p>
  )
  const closes = isGoing ? 'Close' : 'Cancel'
  const wide = { ref: main, type: 'button' as const, className: 'btn btn-primary', onKeyDown: noRepeat }

  if (is === 'waits' && waits) {
    return {
      onKey,
      closes,
      body: (
        <div className="jira-first-part">
          <p className="note" role="status">
            {isGoing ? 'Looking in Jira…' : maybe.length > 0 ? `Jira has ${maybe.join(', ')} with this title. Say on the page of ${waits.key} whether it is that one.` : 'Jira has not answered. The ticket may be there.'}
          </p>
          {!isGoing && maybe.length === 0 && s.said !== null && <p className="muted small">{s.said}</p>}
        </div>
      ),
      button: (
        <>
          {!isGoing && o.without && (
            <button type="button" className="btn" disabled={o.without.isBlocked} onKeyDown={noRepeat} onClick={(e) => isMeant() && o.without?.start(e)}>
              Start without it
            </button>
          )}
          {maybe.length > 0 ? (
            <button key="page" {...wide} onClick={() => isMeant() && (closeJiraFlow(), useUi.getState().select(waits.id))}>
              {`Open ${waits.key}`}
            </button>
          ) : (
            <button key="look" {...wide} aria-busy={isGoing || undefined} onClick={again}>
              {isGoing ? 'Looking in Jira…' : 'Look again'}
            </button>
          )}
        </>
      )
    }
  }
  if (is === 'made' && made) {
    return {
      onKey,
      closes,
      body: (
        <div className="jira-first-part">
          <p className="note" role="status">
            {NOT_JOINED(made.key, ticket.key)}{' '}
            {made.url !== undefined && (
              <button type="button" className="why-link" onClick={() => open(made.url!)}>
                Open in Jira
              </button>
            )}
          </p>
          {alert}
        </div>
      ),
      button: (
        <button key="join" {...wide} aria-busy={isGoing || undefined} onClick={again}>
          {isGoing ? 'Joining…' : 'Join'}
        </button>
      )
    }
  }
  const inJira = is === 'unknown' ? s.project : null
  return {
    onKey,
    closes,
    body: (
      <div className="jira-first-part">
        {!way && <p role="status" className="muted small">Looking for your Jira…</p>}
        {way?.ok === false && (
          <p className="inline-error" role="alert">
            {way.reason}
          </p>
        )}
        {way?.ok && (
          <JiraFields way={way} form={form} isDisabled={isGoing}>
            <label className="field">
              <span>Title</span>
              <input value={s.title} readOnly={isGoing} autoComplete="off" aria-keyshortcuts={SEND_ARIA} aria-describedby={`${notesId}-read`} onChange={(e) => form.write({ title: e.target.value })} />
            </label>
            <p id={`${notesId}-read`} className="muted small jira-first-hint">
              Others can read it in Jira.
            </p>
            <label className="field">
              <span>
                Description <span className="muted">{shown?.needsDescription ? '(Jira wants one)' : '(optional)'}</span>
              </span>
              <textarea rows={Math.min(8, Math.max(3, s.description.split('\n').length + 1))} value={s.description} readOnly={isGoing} onChange={(e) => form.write({ description: e.target.value })} />
            </label>
            {quoted !== undefined && (
              <button
                type="button"
                className="why-link jira-first-hint"
                aria-disabled={isGoing || s.description.includes(quoted) || undefined}
                onClick={() => !isGoing && !s.description.includes(quoted) && form.write({ description: [s.description.trimEnd(), quoted].filter((x) => x !== '').join('\n\n') })}
              >
                {s.description.includes(quoted) ? 'The message is in' : 'Put the message in'}
              </button>
            )}
          </JiraFields>
        )}
      </div>
    ),
    // With the buttons, so that it is in sight where the fields scroll.
    notes: (
      <>
        {alert}
        <div id={notesId} className="new-ticket-notes" role="status">
          {inJira && <p>{`Jira also wants ${unknown.join(', ')}, which the app cannot fill in. Create this one in Jira itself.`}</p>}
          {!inJira && !isGoing && problem !== undefined && problem !== '' && <p>{problem}</p>}
          {looksFirst(s) && !inJira && <p>{isGoing ? 'Looking in Jira first, as the last try may have made this one.' : 'The app looks in Jira first, as the last try may have made this one.'}</p>}
          {isGoing && <p>This takes a moment. You can close this window meanwhile.</p>}
        </div>
      </>
    ),
    button: inJira ? (
      <button key="open" {...wide} onClick={() => isMeant() && open(`https://${inJira.site}/browse/${inJira.key}`)}>
        Open in Jira
      </button>
    ) : (
      <button key="create" {...wide} data-first={isGoing || undefined} aria-disabled={problem !== undefined || undefined} aria-busy={isGoing || undefined} aria-describedby={notesId} title={`Create in Jira (${SEND_KEYS})`} onClick={press}>
        {isGoing ? 'Creating in Jira…' : 'Create in Jira'} {!isGoing && <kbd aria-hidden="true">{SEND_KEYS}</kbd>}
      </button>
    )
  }
}

export const NOTHING_YET = 'Nothing goes to Jira before you press.'

/** What has become of an earlier press, while the tick is not set: opened again the dialog does not begin as if there had been none. */
function beforeWords({ s, waits, made }: JiraFirst, { key }: Ticket): string | undefined {
  if (s.going) return 'Jira is still asked for it. The tick shows how far that is.'
  if (waits) return `Jira has not answered, and the ticket may be there: ${waits.key} waits for it.`
  return made && NOT_JOINED(made.key, key)
}

/** What the folded rest of the Start dialog says. */
function thenWords({ mode, branch, plan, repoPath }: StartOptions, isAlone: boolean): string {
  const how = { 'no-copy': 'no repo copy', 'existing-branch': branch ? `the branch ${branch}` : 'an existing branch', 'new-branch': branch ? `new branch ${branch}` : 'new branch by the key' }[mode]
  return `${isAlone ? 'Without it' : 'Then'}: ${how}${plan ? ', with a plan first' : ''}${repoPath === '' ? '. No repository is picked yet.' : `, in ${repoPath}.`}`
}

/**
 * The form of the Start dialog. With the tick the form for Jira stands in it, and what `children` has is folded to one line. `made`: the two are
 * joined, and "Start" stands where "Create in Jira" was pressed.
 */
export function StartForm({ ticket, first, made, choices, plans, isBlocked, head, hint, keys, children, actions, onSubmit, onClose }: { ticket: Ticket; first: JiraFirst; made: JiraFlow['made']; /** As they would start now. */ choices: StartOptions; plans: boolean; isBlocked: boolean; head: ReactNode; /** How branches here begin, and the keys that the thread names: both only while the tick is out. */ hint?: string | undefined; keys?: ReactNode; children: ReactNode; actions: ReactNode; onSubmit(e: FormEvent | MouseEvent): void; onClose(): void }): JSX.Element {
  const { isOn, isOffered, setOn, s, on, waits } = first
  const [isUnfolded, setUnfolded] = useState(false)
  const changedAt = useRef(made ? Date.now() : 0)
  const { error, open } = useOpenLink()
  const hintId = useId()
  const goesOn = useJiraFlow((x) => x.flow !== null)
  const isSettled = (): boolean => Date.now() - changedAt.current >= SETTLES_MS
  const withPlan: StartOptions = plans && choices.mode !== 'no-copy' ? { ...choices, plan: true } : choices
  /** For the dialog that comes then. A new branch gets its name from the key, unless this ticket goes on leading. */
  const kept = (): StartOptions => {
    const { branch, ...rest } = withPlan
    return branch !== undefined && (on || rest.mode !== 'new-branch') ? { ...rest, branch } : rest
  }
  /** The tick is offered and out, and no earlier press has left something to say. */
  const isOut = isOffered && !isOn && s.going === null && !waits && !first.made
  const part = useJiraPart(ticket, first, {
    // From here on the dialog stands in the app itself: this page goes with its row once the two are joined.
    onCreate: () => {
      if (useJiraFlow.getState().flow?.ticketId === ticket.id) return
      openJiraFlow({ ticketId: ticket.id, is: 'start', options: kept() })
      onClose()
    },
    without: { isBlocked, start: onSubmit }
  })
  return (
    <form
      className={`form${isOffered || made ? ' jira-first' : ''}${goesOn ? ' is-carried' : ''}`}
      onKeyDown={part.onKey}
      onSubmit={(e) => {
        e.preventDefault()
        // Enter in a field makes nothing in Jira and, with the tick, starts nothing either.
        if (!isOn && isSettled()) onSubmit(e)
      }}
    >
      {head}
      {made && (
        <p className="note" role="status">
          {made.words}{' '}
          {made.url !== undefined && (
            <button type="button" className="why-link" onClick={() => open(made.url!)}>
              Open in Jira
            </button>
          )}
        </p>
      )}
      {error !== null && error !== undefined && !isOn && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {isOffered && (
        <label className="radio">
          <input
            type="checkbox"
            checked={isOn}
            disabled={isOn && s.going !== null}
            aria-describedby={isOut && hint !== undefined ? hintId : undefined}
            onChange={(e) => {
              changedAt.current = Date.now()
              setOn(e.target.checked)
            }}
          />
          <span>
            Create a Jira ticket first
            <span className="muted small block">{(!isOn && beforeWords(first, ticket)) || `${becomesWords(on)} ${NOTHING_YET}`}</span>
          </span>
        </label>
      )}
      {isOut && hint !== undefined && (
        <p id={hintId} className="muted small jira-first-about">
          {hint}
        </p>
      )}
      {isOut && keys}
      {isOn && part.body}
      {isOn && !isUnfolded && (
        <p className="note">
          {thenWords(waits ? withPlan : kept(), waits !== undefined)}{' '}
          <button type="button" className="why-link" disabled={s.going !== null} aria-label="Change how Claude starts" onClick={() => setUnfolded(true)}>
            Change
          </button>
        </p>
      )}
      {(!isOn || isUnfolded) && children}
      {isOn ? (
        <div className="dialog-actions">
          {part.notes}
          <button type="button" className="btn" onClick={onClose}>
            {part.closes}
          </button>
          {part.button}
        </div>
      ) : (
        actions
      )}
    </form>
  )
}
