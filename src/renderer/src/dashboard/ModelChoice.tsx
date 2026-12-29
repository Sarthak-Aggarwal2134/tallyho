// The model and the effort in a ticket's header. The two chips show what Claude Code reports and never what was asked for: the note
// says so when the two differ. A click opens the menus of the Start window. While a session runs the app types Claude Code's own
// command, and the user sends it; without one the choice waits for the next Resume.
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { create } from 'zustand'
import { choiceNote, EFFORTS, modelError, modelLabel, MODELS, otherThanAsked, OWN_CHOICE, withChoice, type ModelChange, type ModelChoice } from '@shared/modelChoice'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { ChipMenu } from '../shell/ChipMenu'
import { Icon } from '../shell/Icon'
import { selectRunning, useUi } from '../store'
import { openTerminalOf } from '../terminal/openTerminal'
import { Dialog } from '../tickets/Dialog'
import { latestSettings } from './agentsGraph'

type Kind = 'model' | 'effort'

/** What became of the last click, until the next one, or until it is dismissed. Kept here, as the answer can come while another ticket is shown. */
interface Said {
  text: string
  isProblem?: true
  /** It was typed into the terminal: of no interest any more once Claude Code reports it. */
  typed?: ModelChoice
}
const useSaid = create<Record<string, Said | undefined>>(() => ({}))
const setSaid = (id: string, said: Said | undefined): void => useSaid.setState({ [id]: said })
export const forgetChoice = (id: string): void => setSaid(id, undefined)
/** For tests: as after a start of the app. */
export const resetModelChoice = (): void => useSaid.setState({}, true)

const NO_EVENTS: never[] = []
function useReported(id: string) {
  const events = useUi((s) => s.events[id]) ?? NO_EVENTS
  return useMemo(() => latestSettings(events), [events])
}
const useIsRunning = (id: string): boolean => useUi((s) => selectRunning(s, id)) === true

/** Whether the user is still where the choice was made: the terminal takes the keyboard from nothing else. */
const isStillAt = (id: string, chip: HTMLElement | null): boolean =>
  useUi.getState().selectedId === id && (document.activeElement === chip || document.activeElement === document.body)

async function choose(ticket: Ticket, change: ModelChange, isRunning: boolean, chip: HTMLElement | null): Promise<void> {
  const { id } = ticket
  setSaid(id, undefined)
  try {
    const r = await getApi().tickets.choose(id, change)
    if (!r.ok) return setSaid(id, { text: r.reason, isProblem: true })
    useUi.getState().upsertTicket(r.ticket)
    if (r.draft !== undefined) {
      setSaid(id, { text: `Typed into the terminal: ${r.draft}. It holds once you press Enter there.`, typed: withChoice({}, change) })
      if (isStillAt(id, chip)) openTerminalOf(id)
    } else if (Object.values(change)[0] === null) {
      setSaid(id, { text: `From the next Resume: ${OWN_CHOICE}.${isRunning ? ' This session goes on as it is.' : ''}` })
    }
  } catch (err) {
    setSaid(id, { text: errorMessage(err), isProblem: true })
  }
}

/** Typed by itself, either command also changes what the user has saved in Claude Code (its docs, "Model configuration"). */
const TYPED = 'Its command is typed into the terminal, and you press Enter. Claude Code then also keeps the'
const MENU_NOTE: Record<Kind, string> = {
  model: `${TYPED} model as your default for new sessions.`,
  effort: `${TYPED} effort as your default for this model, except max.`
}
/** Without a model of its own the watcher uses the user's default, which `/model` changes. */
const ALSO_CHECKS = " The watcher's checks use it too, unless Settings names a model for them."
const LATER = 'from the next Resume'

function OtherModel({ ticket, onUse, onClose }: { ticket: Ticket; onUse(model: string): void; onClose(): void }) {
  const [name, setName] = useState('')
  const error = modelError(name)
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    onUse(name.trim())
  }
  return (
    <Dialog title={`Another model for ${ticket.key}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Model name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="claude-opus-5-6" spellCheck={false} autoComplete="off" aria-invalid={error !== undefined} />
        </label>
        {error && (
          <span className="inline-error field-error" role="alert">
            {error}
          </span>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={name.trim() === '' || error !== undefined}>
            Use this model
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function Chip({ ticket, kind }: { ticket: Ticket; kind: Kind }) {
  const reported = useReported(ticket.id)[kind]
  const isRunning = useIsRunning(ticket.id)
  const changesChecks = useUi((s) => kind === 'model' && s.settings?.watcherModel === undefined)
  const [isOpen, setOpen] = useState(false)
  const [isTyping, setTyping] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  const isModel = kind === 'model'
  const nameOf = (value: string): string => (isModel ? modelLabel(value) : `${value} effort`)
  const asked = ticket[kind]
  const title = isModel ? 'Model' : 'Effort'

  const close = (toChip: boolean): void => {
    setOpen(false)
    if (toChip) chip.current?.focus()
  }
  const pick = (value: string | null): void => {
    close(true)
    void choose(ticket, { [kind]: value } as ModelChange, isRunning, chip.current)
  }
  const offered: readonly string[] = isModel ? MODELS : EFFORTS
  // A name that was typed in once stands there too, or nothing would be marked as chosen.
  const values = asked === undefined || offered.includes(asked) ? offered : [...offered, asked]
  const entry = (value: string | null, label: string, hint?: string) => (
    <button key={label} type="button" role="menuitemradio" aria-checked={(asked ?? null) === value} tabIndex={-1} className="jira-item model-item" {...(hint && { 'aria-label': `${label}, ${hint}` })} onClick={() => pick(value)}>
      <span className="model-check" aria-hidden="true">
        {(asked ?? null) === value && <Icon name="check" size={12} strokeWidth={3} />}
      </span>
      <span className="jira-text">
        {label}
        {hint && <span className="jira-needs">{hint}</span>}
      </span>
    </button>
  )

  return (
    <>
      <button
        ref={chip}
        type="button"
        className={`model-chip${reported === null ? ' is-unknown' : ''}`}
        aria-label={`${reported === null ? `${title}: not reported yet` : nameOf(reported)}. Change the ${kind}`}
        title={reported === null ? `Claude Code has not reported it yet.${asked === undefined ? '' : ` You asked for ${nameOf(asked)}.`}` : `Claude Code last reported ${isModel ? reported : nameOf(reported)}`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
        // The Enter that chose is still down when the chip has the focus again, and would open the menu once more.
        onKeyDown={(e) => e.repeat && e.key === 'Enter' && e.preventDefault()}
      >
        <span className="model-now">{reported === null ? title : nameOf(reported)}</span>
        <Icon name="chevron-down" size={11} />
      </button>
      {isOpen && chip.current && (
        <ChipMenu chip={chip.current} label={`${title} for ${ticket.key}`} note={isRunning ? `${MENU_NOTE[kind]}${changesChecks ? ALSO_CHECKS : ''}` : 'It holds from the next Resume.'} onClose={close}>
          {() => (
            <>
              {entry(null, OWN_CHOICE, isRunning ? LATER : undefined)}
              {values.map((v) => entry(v, isModel ? modelLabel(v) : v))}
              {isModel && (
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="jira-item model-item"
                  onClick={() => {
                    close(true)
                    setTyping(true)
                  }}
                >
                  <span className="model-check" />
                  Another model…
                </button>
              )}
            </>
          )}
        </ChipMenu>
      )}
      {isTyping && (
        <OtherModel
          ticket={ticket}
          onClose={() => setTyping(false)}
          onUse={(model) => {
            setTyping(false)
            pick(model)
          }}
        />
      )}
    </>
  )
}

/** Once the ticket was started: before that the Start window asks. */
export function ModelChips({ ticket }: { ticket: Ticket }) {
  if (ticket.sessionId === undefined) return null
  return (
    <span key={ticket.id} className="model-chips" data-tour="model">
      <Chip ticket={ticket} kind="model" />
      <Chip ticket={ticket} kind="effort" />
    </span>
  )
}

/** Below the title: what became of the last choice, else what Claude Code said of the model, or that it reports another than was asked for. */
export function ModelNote({ ticket }: { ticket: Ticket }) {
  const said = useSaid((s) => s[ticket.id])
  const reported = useReported(ticket.id)
  const isRunning = useIsRunning(ticket.id)
  if (ticket.sessionId === undefined) return null

  const typed = said?.typed
  const isKnown = typed !== undefined && (typed.model === undefined ? reported.effort : reported.model) !== null
  const last = isKnown && Object.keys(otherThanAsked(typed, reported)).length === 0 ? undefined : said
  const differs = choiceNote(ticket, reported, isRunning)
  const refusal = reported.refusal === undefined ? undefined : `Claude Code said: ${reported.refusal}`
  const text = last?.text ?? (isRunning ? (refusal ?? differs) : (differs ?? refusal))
  return (
    <div key={ticket.id} className={`model-note${text === undefined ? ' sr-only' : ''}${last?.isProblem ? ' is-problem' : ''}`}>
      <span role="status">{text}</span>
      {last && (
        <button type="button" className="btn btn-small btn-ghost" onClick={() => setSaid(ticket.id, undefined)}>
          Dismiss
        </button>
      )}
    </div>
  )
}
