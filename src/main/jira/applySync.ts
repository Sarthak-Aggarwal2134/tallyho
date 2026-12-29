// The one place a Jira list is written to the store: used by the watcher's sync_jira tool and by the direct API poll.
// Nothing here writes `repoPath`; a ticket missing from the list is never marked done (R15), and a sync never marks a
// started ticket done or stops a session (I5): the list may come from a model that read untrusted Slack text.
// A ticket whose file cannot be used is not in the store's list, so it looks new here: it is skipped, never written over.
import { withFolderOf } from '@shared/folders'
import { isUntouched, joinedIds } from '@shared/sameWork'
import { plainText } from '@shared/sanitize'
import type { Ticket } from '@shared/ticket'
import { joinTodo, withTag } from '@shared/todo'
import { openLead } from '../joined/openLead'
import type { JiraSyncInput } from '../server/mcpTools'
import { inTurn } from '../store/inTurn'
import { foldersThere, mergeOne } from '../store/mergeDuplicates'
import { UnreadableFileError, type TicketStore } from '../store/ticketStore'
import { applyJiraSync, DONE_IN_JIRA, mergeSynced } from '../watcher/inbox'
import { belongsTo } from '../watcher/joining'
import { nameOf } from './jiraCloud'
import { asIssue, heldBack, hostOf, withMaybe } from './newIssue'
import { isAnsweredByList, isOutdated, withChange } from './recentChange'

export interface ApplyHooks {
  now(): number
  /** True while the ticket's Claude Code session is starting or running: such a ticket is never marked done by a sync. */
  isRunning?(ticketId: string): boolean
  /** False for a folder that is gone, one of the user's own or an epic. Absent: nobody knows of one. */
  isFolderThere?(folder: string): boolean | Promise<boolean>
  /** Called with each ticket a sync created or changed, so the window updates. */
  onTicketChanged?(ticket: Ticket): void
  /** Called after that with one that was done, and is open again as its issue is open in Jira again; of a joined one with its lead. `issue`: the ticket whose issue it is. */
  onReopened?(ticket: Ticket, issue: Ticket): void
  /** The address of the Jira site whose list it is, where the app read it itself. */
  site?: string
}

type Store = Pick<TicketStore, 'listAll' | 'get' | 'upsert' | 'update'>

/**
 * In turn, whoever calls (the watcher's sync_jira tool or the API poll): each reads the ticket list and then writes, so two at once
 * could both see a new key as absent and write it twice, over a ticket the user just started.
 */
export const applyJiraToStore = (store: Store, input: JiraSyncInput, hooks: ApplyHooks): Promise<string> => inTurn(() => applyNow(store, input, hooks))

/** A Slack ticket that names only the key of a ticket that is new becomes a thread of that one. If it cannot, it stays. */
async function takeInSlack(store: Store, added: ReadonlySet<string>, hooks: ApplyHooks): Promise<void> {
  const all = await store.listAll()
  for (const t of all) {
    const into = belongsTo(all, t, hooks.now(), hooks.isRunning)
    if (into === undefined || !added.has(into)) continue
    await mergeOne(store, { from: t.id, into }, hooks.now(), hooks).catch((err: unknown) => console.error(`${t.id} was not merged into ${into}`, err))
  }
}

const keyOf = (key: string): string => plainText(key).toLowerCase()

/**
 * What a list may say of a ticket: all, but not the status that a change in the app replaced shortly before, nor that the ticket
 * is gone, nor that it is done by that status. Asked of the ticket as it is when it is written, as the change can come between.
 */
const heard = (current: Ticket, synced: Ticket, listed: string | undefined, now: number): Ticket =>
  isOutdated(current, listed, now) ? { ...synced, sourceStatus: undefined, done: false } : synced

/** The mark of a change whose end nobody saw goes when the list has a status for the ticket, long enough after it. */
const answered = (t: Ticket, listed: string | undefined, now: number): Ticket => (isAnsweredByList(t, listed, now) ? withChange(t, undefined) : t)

/**
 * An issue that may be the one that the app has just asked Jira for gets no ticket of its own: it is noted on the ticket that waits for
 * it, and the user, or the app's own look in Jira, says whether it is that one (newIssues.ts).
 */
async function holdBack(store: Store, all: Ticket[], input: JiraSyncInput, hooks: ApplyHooks): Promise<JiraSyncInput> {
  const held = heldBack(all, input.tickets, hooks.now())
  if (held.size === 0) return input
  for (const [key, id] of held) {
    let isNew = false
    // Its ticket can be taken away at this very moment, as Jira did not take it.
    const saved = await store
      .update(id, (cur) => {
        const next = withMaybe(cur, [key])
        isNew = next !== cur
        return next
      })
      .catch(() => undefined)
    // One that no ticket asks about, for that or as it asks about enough already, gets its own.
    if (!saved?.jiraNew?.maybe?.includes(key)) held.delete(key)
    else if (isNew) hooks.onTicketChanged?.(saved)
  }
  return { ...input, tickets: input.tickets.filter((j) => !held.has(plainText(j.key).toUpperCase())) }
}

/**
 * The ticket `id`, for which the app has asked Jira for an issue, is that issue from now on, and there is one ticket of it, whatever a
 * list has brought meanwhile. Undefined when the ticket does not wait for one any more, or when both have work of the user in them.
 */
export const takeNewIssue = (store: Store, id: string, issue: { key: string; status?: string; title?: string }, hooks: ApplyHooks): Promise<Ticket | undefined> =>
  inTurn(async () => {
    const all = await store.listAll()
    const its = all.find((t) => t.id === id)
    if (!its?.jiraNew) return undefined
    const other = all.find((t) => t.id !== id && t.source === 'jira' && keyOf(t.key) === keyOf(issue.key))
    if (other) {
      // It goes into that one, as two tickets of one thread do, and what the user wants of it goes along.
      const joined = joinedIds(all)
      const mayGo = (t: Ticket): boolean => t.jiraNew !== undefined && isUntouched(t) && !joined.has(t.id) && !hooks.isRunning?.(t.id)
      if (!mayGo(its) || hostOf(other.url) !== its.jiraNew.site) return undefined
      const isThere = await foldersThere(hooks, other, its)
      const madeFor = its.jiraNew.for
      const home = await store.update(other.id, (cur) => withFolderOf({ ...(cur.done || !its.todo ? cur : withTag(cur, joinTodo(cur.todo, its.todo))), ...(madeFor !== undefined && { madeFor }) }, its, isThere))
      hooks.onTicketChanged?.(home)
      let isGone = false
      const gone = await store.update(id, (cur) => {
        isGone = mayGo(cur)
        if (!isGone) return cur
        const next: Ticket = { ...cur, mergedInto: other.id, updatedAt: hooks.now() }
        delete next.jiraNew
        return next
      })
      hooks.onTicketChanged?.(gone)
      return isGone ? home : undefined
    }
    const saved = await store.update(id, (cur) => asIssue(cur, issue, hooks.now()))
    hooks.onTicketChanged?.(saved)
    if (saved.source !== 'jira') return undefined
    await takeInSlack(store, new Set([id]), hooks)
    return (await store.get(id)) ?? saved
  })

async function applyNow(store: Store, listing: JiraSyncInput, hooks: ApplyHooks): Promise<string> {
  const isRunning = (id: string): boolean => hooks.isRunning?.(id) ?? false
  const all = await store.listAll()
  const input = await holdBack(store, all, listing, hooks)
  const { upserts, missing, says } = applyJiraSync(all, input, hooks.now(), isRunning, hooks.site)
  // The status of each ticket as the list has it, which "Done in Jira" does not show. Of a key that is there twice the first
  // counts, as it does above.
  const byKey = new Map(input.tickets.map((j) => [keyOf(j.key), nameOf(j.status)] as const).reverse())
  const listed = (t: Ticket): string | undefined => byKey.get(keyOf(t.key))
  const added = new Set<string>()
  let skipped = 0
  for (const t of upserts) {
    let saved: Ticket
    let isReopened = false
    /** On its fresh copy. A list that a change in the app has outdated says nothing of the issue either. */
    const merged = (cur: Ticket): Ticket => {
      const said = isOutdated(cur, listed(t), hooks.now()) ? undefined : says.get(t.id)
      const next = answered(mergeSynced(cur, heard(cur, t, listed(t), hooks.now()), isRunning, said), listed(t), hooks.now())
      isReopened = cur.done && !next.done
      return next
    }
    try {
      // Existing tickets keep their own fields (repo, worktree, branch, session); only the synced ones change.
      const known = await store.get(t.id)
      saved = known ? await store.update(t.id, merged) : (await store.upsert(t), t)
      if (!known) added.add(t.id)
    } catch (e) {
      if (!(e instanceof UnreadableFileError)) throw e
      skipped++
      continue
    }
    hooks.onTicketChanged?.(saved)
    if (isReopened) hooks.onReopened?.(await openLead(store, all, saved, hooks.now(), hooks.onTicketChanged), saved)
  }
  // The status that a ticket has already is no change of it, and answers all the same. Any other was not written, as for a key that a
  // manual ticket has too: then what the ticket says stays unknown.
  const isSaid = (t: Ticket): boolean => t.sourceStatus === DONE_IN_JIRA || (t.sourceStatus !== undefined && nameOf(t.sourceStatus) === listed(t))
  for (const t of all) {
    if (t.source !== 'jira' || upserts.some((u) => u.id === t.id) || !isSaid(t) || !isAnsweredByList(t, listed(t), hooks.now())) continue
    try {
      const saved = await store.update(t.id, (cur) => (isSaid(cur) ? answered(cur, listed(cur), hooks.now()) : cur))
      hooks.onTicketChanged?.(saved)
    } catch (e) {
      if (!(e instanceof UnreadableFileError)) throw e
    }
  }
  if (added.size > 0) await takeInSlack(store, added, hooks)
  const updated = upserts.length - added.size - skipped
  const left = skipped === 1 ? 'the ticket file could not be used, and was not changed' : 'the ticket files could not be used, and were not changed'
  return (
    `Synced ${listing.tickets.length} Jira tickets: ${added.size} new, ${updated} updated, ${missing.length} not in your open list.` +
    (skipped > 0 ? ` Skipped ${skipped}: ${left}.` : '')
  )
}
