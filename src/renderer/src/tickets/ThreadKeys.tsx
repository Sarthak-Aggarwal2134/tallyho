// "The thread names SHOP-198." in the Start dialog, with "Use SHOP-198" (docs/architecture/new-tickets.md). A thread often names another ticket, so
// nothing of it is done by itself. A ticket that the app has is joined as "Join with …" would, and one that it does not have gives its key to the
// branch alone.
import { useId, useMemo, useState, type JSX } from 'react'
import type { StartOptions } from '@shared/ipc'
import { partsOf, othersIn } from '@shared/joined'
import { threadKeys } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { hiddenWords, leadWords, whoLeads } from '@shared/whoLeads'
import { cameByItself } from '../popout/front'
import { shownFor, ticketWith, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { closeJiraFlow, openJiraFlow } from './jiraFlow'
import { folderWords } from './JoinWith'
import { joinTickets } from './joinTickets'
import { onPress } from './TodoButton'

type Other = { id: string; key: string; url?: string | undefined }
interface Line {
  key: string
  words: string
  press(): void
  /** Of one that names the branch: the field has that name. */
  isPressed?: boolean
}

function withoutBranch(options: StartOptions): StartOptions {
  const rest = { ...options }
  delete rest.branch
  return rest
}

/**
 * After a join the window is the Start dialog of the one that leads, as after "Create in Jira". Where Claude has worked in it, "Start" would begin a
 * new conversation: then its page is shown.
 */
export function goOnAs(leadId: string, ticket: Ticket, other: Other, options: StartOptions | undefined): void {
  const ui = useUi.getState()
  const lead = ticketWith(ui, leadId)
  if (!lead) return closeJiraFlow()
  if (partsOf(lead).some((t) => t.sessionId !== undefined || ui.running?.includes(t.id) === true || t.id in ui.startingSince)) {
    closeJiraFlow()
    const shown = shownFor(useUi.getState(), leadId)
    if (shown !== null) useUi.getState().select(shown)
    return
  }
  // A new branch gets its name from the lead's key, unless this ticket goes on leading.
  const kept = options && options.mode === 'new-branch' && leadId !== ticket.id ? withoutBranch(options) : options
  openJiraFlow({ ticketId: ticket.id, is: 'start', ...(kept && { options: kept }), made: { lead: leadId, words: `${ticket.key} is joined with ${other.key}.`, url: other.url } })
}

interface Props {
  ticket: Ticket
  /** As they would start now. */
  options: StartOptions
  /** Undefined where there is no new branch to name. */
  branchOf: ((key: string) => string) | undefined
  branch: string
  /** Without a name: the suggestion again. */
  onBranch(name?: string): void
  onClose(): void
}

export function ThreadKeys({ ticket, options, branchOf, branch, onBranch, onClose }: Props): JSX.Element | null {
  const [tickets, merged, ownFolders, running, startingSince] = [useUi((s) => s.tickets), useUi((s) => s.merged), useUi((s) => s.ownFolders), useUi((s) => s.running), useUi((s) => s.startingSince)]
  const [isGoing, setGoing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  const keys = useMemo(() => threadKeys(partsOf(ticket), [...Object.values(tickets), ...Object.values(merged)].flatMap(partsOf).filter((t) => t.source === 'jira')), [ticket, tickets, merged])

  /** The row that has a ticket of this key, and that ticket. One from Jira before one made here. */
  function has(key: string): { row: Ticket; its: Ticket } | undefined {
    const all = Object.values(tickets).flatMap((row) => partsOf(row).map((its) => ({ row, its })))
    const ofKey = all.filter(({ row, its }) => row.id !== ticket.id && its.key.toUpperCase() === key && (its.source === 'jira' || its.source === 'manual'))
    return ofKey.find(({ its }) => its.source === 'jira') ?? ofKey[0]
  }

  /** `direct`: nobody has to be asked anything, and what "Join with …" would say stands beside the button. */
  function joining(row: Ticket): { direct?: { lead: Ticket; goes: Ticket[] }; words: string } {
    const all = [...partsOf(ticket), ...partsOf(row)]
    const isBegun = (t: Ticket): boolean => t.sessionId !== undefined || running?.includes(t.id) === true || t.id in startingSince
    const who = whoLeads(all, (t) => running?.includes(t) === true || t in startingSince)
    if (all.some(isBegun) || !('lead' in who)) return { words: 'Shows who would lead before anything is joined.' }
    const goes = all.filter((t) => t.id !== who.lead.id && !othersIn(tickets[who.lead.id] ?? who.lead).includes(t))
    return { direct: { lead: who.lead, goes }, words: ['Joins the two.', leadWords(who), hiddenWords(who), folderWords(tickets, ownFolders, [ticket, row], who.lead)].filter(Boolean).join(' ') }
  }

  async function use(row: Ticket, its: Ticket): Promise<void> {
    if (isGoing || cameByItself()) return
    const other: Other = { id: row.id, key: its.key, url: its.url }
    const { direct } = joining(row)
    if (!direct) {
      // This page can go with its row, so that dialog stands in the app itself.
      onClose()
      return openJiraFlow({ ticketId: ticket.id, is: 'join', options, other })
    }
    setGoing(true)
    setError(null)
    const reason = await joinTickets(ticket.id, row.id, direct.lead, direct.goes)
    setGoing(false)
    if (reason !== undefined) return setError(reason)
    // Closed first: this can be the dialog that the next one takes the place of.
    onClose()
    goOnAs(direct.lead.id, ticket, other, options)
  }

  const lines = keys.flatMap((key): Line[] => {
    const found = has(key)
    const its = found && !found.its.done && !found.row.done ? found : undefined
    if (its) return [{ key, words: joining(its.row).words, press: () => void use(its.row, its.its) }]
    if (!branchOf) return []
    const name = branchOf(key)
    return [{ key, words: `${found ? `${key} is done. ` : ''}The branch gets ${key}. The two are not joined.`, press: () => onBranch(branch === name ? undefined : name), isPressed: branch === name }]
  })
  if (lines.length === 0) return null
  return (
    <div className="thread-keys">
      {lines.map(({ key, words, press, isPressed }) => (
        <div key={key} className="thread-key">
          <p className="small">{`The thread names ${key}.`}</p>
          <button type="button" className="btn btn-small" aria-describedby={`${id}-${key}`} aria-pressed={isPressed} aria-busy={isGoing || undefined} onKeyDown={noRepeat} onClick={onPress(press)}>
            {`Use ${key}`}
          </button>
          <p id={`${id}-${key}`} className="muted small">
            {words}
          </p>
        </div>
      ))}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
