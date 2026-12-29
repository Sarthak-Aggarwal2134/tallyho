// "New ticket": only here, as an issue in Jira, or here with a note to oneself in Slack. The button says what will happen. What goes
// somewhere else goes only by a click on it, or ⌘Enter in a field; Enter alone creates only here.
import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { useOpenLink } from '../dashboard/MessageText'
import { SETTLES_MS } from '../dashboard/SlackReply'
import { isSendKey, SEND_ARIA, SEND_KEYS } from '../shell/shortcuts'
import { useUi } from '../store'
import { Dialog } from './Dialog'
import { JiraFields } from './JiraFields'
import { SessionPicker } from './SessionPicker'
import { closeNewTicket, jiraNow, leaveFolder, looksFirst, makeTicket, newTicketProblem, openNewTicket, pickWhere, setTodoToo, showTicket, useNewTicket, write, type NewTicketState, type Way } from './newTicketStore'

const WHERE: ReadonlyArray<{ id: Way; label: string }> = [
  { id: 'here', label: 'Only here' },
  { id: 'jira', label: 'Jira' },
  { id: 'slack', label: 'Slack, to myself' },
  { id: 'session', label: 'From a Claude Code session' }
]

/** What the button does, in its own words. */
function labelOf({ where, ways }: NewTicketState): string {
  if (where === 'here') return 'Create ticket'
  if (where === 'jira') return 'Create in Jira'
  return ways.slack?.ok && ways.slack.how === 'send' ? 'Create and send it to me' : 'Create and put a draft into Slack'
}
const GOING: Record<Exclude<Way, 'session'>, string> = { here: 'Creating…', jira: 'Creating in Jira…', slack: 'Creating, with a note in Slack…' }

/** Also where the first to-do is made: the line that adds more is in the section To do, which is not there before. */
export function NewTicketDialog({ folder, onClose }: { folder?: NewTicketState['folder']; onClose(): void }) {
  const s = useNewTicket()
  const { where, ways, going, said } = s
  const isGoing = going !== null
  const main = useRef<HTMLButtonElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const settledAt = useRef(0)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const [reasonsId, notesId] = [useId(), useId()]
  const { error, open } = useOpenLink()

  useEffect(() => {
    openNewTicket((ticket) => {
      useUi.getState().select(ticket.id)
      closeRef.current()
    }, folder)
    return closeNewTicket
    // Where it was opened from is decided once.
  }, [])

  const { shown } = jiraNow(s)
  const unknown = where === 'jira' && shown ? shown.unknown : []
  const label = labelOf(s)
  const problem = newTicketProblem(s)
  const wayOf = (id: Way): { ok: true } | { ok: false; reason: string } | null => (id === 'here' || id === 'session' ? { ok: true } : ways[id])
  // What a press would do, but for what is typed and chosen, which nobody but the user changes.
  const what = [where, label, s.project?.site, s.project?.key, shown?.type.id, shown?.readAt, unknown.join()].join('|')
  useLayoutEffect(() => {
    settledAt.current = Date.now()
  }, [what])

  const submit = (todo = false): Promise<void> => makeTicket(todo)
  /** What goes somewhere else goes only by this: a press on the button, or the key. */
  function press(e: KeyboardEvent | MouseEvent): void {
    e.preventDefault()
    if (isGoing || problem !== undefined || (where !== 'here' && Date.now() - settledAt.current < SETTLES_MS)) return
    // The field that has the keyboard cannot be written in now.
    main.current?.focus()
    void submit()
  }
  function onKey(e: KeyboardEvent): void {
    // On another button it is a press of that one.
    if (!isSendKey(e) || (e.target instanceof HTMLButtonElement && e.target !== main.current)) return
    e.preventDefault()
    // One that is held down was pressed for something else.
    if (!e.repeat && unknown.length === 0) press(e)
  }

  const reasons = WHERE.flatMap(({ id, label: name }) => {
    const way = wayOf(id)
    return way?.ok === false ? [{ id, name, reason: way.reason }] : []
  })
  const inJiraOnly = unknown.length > 0 && s.project ? s.project : undefined

  return (
    <Dialog title="New ticket" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (where === 'here') void submit()
        }}
        onKeyDown={onKey}
        className="form new-ticket"
      >
        <div className="where">
          <div className="preset-switch" role="radiogroup" aria-label="Where to create it" aria-describedby={reasons.length > 0 ? reasonsId : undefined}>
            {WHERE.map(({ id, label: name }) => {
              const isOff = wayOf(id)?.ok !== true || (isGoing && where !== id)
              return (
                <button key={id} type="button" role="radio" aria-checked={where === id} aria-disabled={isOff || undefined} className={`preset-opt${where === id ? ' is-on' : ''}`} onClick={() => !isOff && pickWhere(id)}>
                  {name}
                </button>
              )
            })}
          </div>
          {reasons.length > 0 && (
            <div id={reasonsId} className="where-reasons">
              {reasons.map((r) => (
                <p key={r.id}>{`${r.name}: ${r.reason}`}</p>
              ))}
            </div>
          )}
        </div>
        {s.folder && (
          <p className="new-ticket-in">
            <span dir="auto">{`It goes into ${s.folder.name}${where === 'jira' ? ', in this app alone. Jira hears nothing of it.' : '.'}`}</span>
            <button
              type="button"
              className="btn btn-small"
              disabled={isGoing}
              onClick={(e) => {
                leaveFolder()
                // The button goes with it. For a session there is no title.
                ;(titleRef.current ?? e.currentTarget.form?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]'))?.focus()
              }}
            >
              Leave it out of there
            </button>
          </p>
        )}
        {where === 'session' ? (
          <SessionPicker onMade={(ticket) => void showTicket(ticket)} onClose={onClose} />
        ) : (
          <>
            <label className="field">
              <span>Title</span>
              <input ref={titleRef} data-first value={s.title} readOnly={isGoing} aria-keyshortcuts={SEND_ARIA} onChange={(e) => write({ title: e.target.value })} placeholder="What needs doing?" />
            </label>
            {where !== 'jira' && (
              <label className="field">
                <span>
                  Key <span className="muted">(optional, e.g. ABC-123)</span>
                </span>
                <input value={s.key} readOnly={isGoing} onChange={(e) => write({ key: e.target.value })} />
              </label>
            )}
            <label className="field">
              <span>
                Description <span className="muted">{where === 'jira' && shown?.needsDescription ? '(Jira wants one)' : '(optional)'}</span>
              </span>
              <textarea rows={4} value={s.description} readOnly={isGoing} onChange={(e) => write({ description: e.target.value })} />
            </label>
            {where === 'jira' && ways.jira?.ok && <JiraFields way={ways.jira} isDisabled={isGoing} />}
            {where !== 'here' && (
              <label className="radio">
                <input type="checkbox" checked={s.todo[where]} disabled={isGoing} onChange={(e) => setTodoToo(where, e.target.checked)} />
                Add to To do
              </label>
            )}
            {(said ?? error) && (
              <p className="inline-error" role="alert">
                {said ?? error}
              </p>
            )}
            <div className="dialog-actions">
              {/* With the buttons, so that it is in sight where the fields scroll. */}
              <div id={notesId} className="new-ticket-notes" role="status">
                {where === 'slack' && <p>{ways.slack?.ok && ways.slack.how === 'send' ? 'The title and the description go to your own direct messages in Slack.' : 'The title and the description go to your own direct messages in Slack, as a draft. Press Enter there to send it.'}</p>}
                {inJiraOnly && <p>{`Jira also wants ${unknown.join(', ')}, which the app cannot fill in. Create this one in Jira itself.`}</p>}
                {/* What is missing first. */}
                {!inJiraOnly && where !== 'here' && !isGoing && problem !== undefined && problem !== '' && <p>{problem}</p>}
                {/* It takes longer then. */}
                {looksFirst(s) && !inJiraOnly && <p>{isGoing ? 'Looking in Jira first, as the last try may have made this one.' : 'The app looks in Jira first, as the last try may have made this one.'}</p>}
                {isGoing && where !== 'here' && <p>This takes a moment. You can close this window meanwhile.</p>}
              </div>
              <button type="button" className="btn" onClick={onClose}>
                {isGoing ? 'Close' : 'Cancel'}
              </button>
              {where === 'here' ? (
                <>
                  {/* No submit button: Enter in a field makes a ticket for now. */}
                  <button type="button" className="btn" title="Create it, and look at it later" disabled={isGoing || problem !== undefined} onClick={() => void submit(true)}>
                    Add to To do
                  </button>
                  <button key="here" ref={main} type="submit" className="btn btn-primary" disabled={isGoing || problem !== undefined}>
                    {label}
                  </button>
                </>
              ) : inJiraOnly ? (
                <button key="open" type="button" className="btn btn-primary" onClick={() => open(`https://${inJiraOnly.site}/browse/${inJiraOnly.key}`)}>
                  Open in Jira
                </button>
              ) : (
                <button
                  key="there"
                  ref={main}
                  type="button"
                  className="btn btn-primary"
                  aria-disabled={problem !== undefined || undefined}
                  aria-busy={isGoing || undefined}
                  aria-describedby={notesId}
                  title={`${label} (${SEND_KEYS})`}
                  // A key that is held down presses a button again and again.
                  onKeyDown={(e) => e.repeat && (e.key === 'Enter' || e.key === ' ') && e.preventDefault()}
                  onClick={press}
                >
                  {isGoing ? GOING[where] : label} {!isGoing && <kbd aria-hidden="true">{SEND_KEYS}</kbd>}
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </Dialog>
  )
}
