// Duplicates that are in the list already are merged at launch (section 4a of the design). Nothing is deleted: a merged ticket
// keeps its file and is hidden, and the folder is copied first. Whatever fails leaves two tickets, never a hidden ask.
import { MERGED_NOTICE } from '@shared/ipc'
import { byId, isUntouched, joinedIds, sameWork, visibleTickets } from '@shared/sameWork'
import { ticketTime } from '@shared/sourceTime'
import type { Ticket } from '@shared/ticket'
import { hiddenAs, reportOf, splitOffAs, takeIn } from '../watcher/joining'
import type { SlackTicket } from '../watcher/slackTicket'
import type { TicketStore } from './ticketStore'

const byAge = (a: Ticket, b: Ticket): number => a.createdAt - b.createdAt || ticketTime(a) - ticketTime(b) || (a.id < b.id ? -1 : 1)

/** What becomes of the ticket that `from` goes into at launch; undefined when it stays on its own. */
function takenBy(from: Ticket, shown: Ticket[], now: number): Ticket | undefined {
  const joined = joinedIds(shown)
  if (from.source !== 'slack' || !from.slack || from.done || joined.has(from.id)) return undefined
  const own = splitOffAs(shown, from.id, from.slack)
  if (own) return own.done ? undefined : takeIn(own, from, now)
  // The oldest takes in the others, unless the user has started another one. All Jira tickets are there, as each of them says
  // that a key is one.
  let others = shown.filter((t) => t.id !== from.id && (t.source === 'jira' || byAge(t, from) < 0 || !isUntouched(t)))
  for (;;) {
    const found = sameWork(others, reportOf(from as SlackTicket, now), now, joined)
    const into = others.find((t) => t.id === found?.ticketId)
    if (!into) return undefined
    // Done ones are left alone.
    const taken = into.done ? undefined : takeIn(into, from, now)
    if (taken || into.source === 'jira') return taken
    others = others.filter((t) => t !== into)
  }
}

/** Which tickets go into which, in this order. Nothing is left to merge afterwards. */
export function planMerges(tickets: readonly Ticket[], now = Date.now()): Array<{ from: string; into: string }> {
  const shown = byId(visibleTickets(tickets))
  const plan: Array<{ from: string; into: string }> = []
  // Each merge hides a ticket, so this ends. Another turn, as a ticket that took in others may name a key by now.
  for (let more = true; more; ) {
    more = false
    for (const { id } of [...shown.values()].sort(byAge)) {
      const into = takenBy(shown.get(id)!, [...shown.values()], now)
      if (!into) continue
      shown.set(into.id, into).delete(id)
      plan.push({ from: id, into: into.id })
      more = true
    }
  }
  return plan
}

export interface MergeHooks {
  /** A ticket whose session is starting or running never goes into another one. */
  isRunning?(ticketId: string): boolean
  /** False for a folder that is gone, one of the user's own or an epic (folders/folderDesk.ts). Absent: nobody knows of one. */
  isFolderThere?(folder: string): boolean | Promise<boolean>
  /** Called with each ticket that was written, the one that took the other in first. */
  onTicketChanged?(ticket: Ticket): void
}

/**
 * Which of the folders that the user has put the two into are there, asked before the write, which cannot wait for it. Only when both were
 * put somewhere, as it can read every ticket. One that is chosen meanwhile counts as there.
 */
export async function foldersThere({ isFolderThere }: MergeHooks, into: Ticket, from: Ticket): Promise<(folder: string) => boolean> {
  const gone = new Set<string>()
  if (isFolderThere && into.inFolder !== undefined && from.inFolder !== undefined) {
    for (const { inFolder } of [into, from]) if (typeof inFolder === 'string' && !(await isFolderThere(inFolder))) gone.add(inFolder)
  }
  return (folder) => !gone.has(folder)
}

/**
 * Merges one ticket into another, each on its fresh copy, and gives the one that is left; undefined when they stay two. The one
 * that is left is written first: if the second write fails, both are shown, and the next try ends it.
 */
export async function mergeOne(store: Pick<TicketStore, 'get' | 'update'>, m: { from: string; into: string }, now: number, hooks: MergeHooks = {}): Promise<Ticket | undefined> {
  const isRunning = (id: string): boolean => hooks.isRunning?.(id) ?? false
  const [from, target] = [await store.get(m.from), await store.get(m.into)]
  if (!from || !target || !takeIn(target, from, now, isRunning)) return undefined
  const isThere = await foldersThere(hooks, target, from)
  let took = false
  const into = await store.update(m.into, (cur) => {
    const next = takeIn(cur, from, now, isRunning, isThere)
    took = next !== undefined
    return next ?? cur
  })
  if (!took) return undefined
  hooks.onTicketChanged?.(into)
  // Changed meanwhile, it may have an ask that the other one does not, or a session.
  let left = false
  const hidden = await store.update(m.from, (cur) => {
    left = JSON.stringify(cur) === JSON.stringify(from) && !isRunning(m.from)
    return left ? hiddenAs(cur, m.into, now) : cur
  })
  if (!left) return undefined
  hooks.onTicketChanged?.(hidden)
  return into
}

const list = (keys: string[]): string => (keys.length < 2 ? keys.join('') : `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}`)

/** "SLACK-2 and SLACK-3 into SLACK-1, SLACK-4 into ABC-1", each with the ticket it is in now. */
function whereTo(merged: Array<{ from: string; into: string }>, tickets: Ticket[]): string {
  const all = byId(tickets)
  const target = new Map(merged.map((m) => [m.from, m.into]))
  const groups = new Map<string, string[]>()
  for (const { from, into } of merged) {
    let home = into
    while (target.has(home)) home = target.get(home)!
    groups.set(home, [...(groups.get(home) ?? []), all.get(from)?.key ?? from])
  }
  return [...groups].map(([home, keys]) => `${list(keys)} into ${all.get(home)?.key ?? home}`).join(', ')
}

/**
 * The pass at launch, before anything else reads or writes the tickets. Gives how many were merged. A complete copy of the tickets
 * folder that has each of them comes first; without one nothing is merged.
 */
export async function mergeDuplicates(store: TicketStore, now: number, hooks: Pick<MergeHooks, 'isFolderThere'> = {}): Promise<number> {
  const plan = planMerges(await store.listAll(), now)
  if (plan.length === 0) return 0
  let copy
  try {
    copy = await store.backUp(now, plan.flatMap((m) => [m.from, m.into]))
  } catch (e) {
    const { code, message } = e as NodeJS.ErrnoException
    store.note(`The tickets folder could not be copied (${code ?? message}), so nothing was merged: some Slack tickets are there twice.`)
    return 0
  }
  const merged: typeof plan = []
  for (const m of plan) {
    try {
      if (await mergeOne(store, m, now, hooks)) merged.push(m)
    } catch (e) {
      console.error(`${m.from} was not merged into ${m.into}`, e)
    }
  }
  if (merged.length > 0) {
    const [n, where] = [merged.length, whereTo(merged, await store.listAll())]
    const what = n === 1 ? '1 duplicate Slack ticket into the one it belongs to' : `${n} duplicate Slack tickets into the ones they belong to`
    store.note(`${MERGED_NOTICE}${what}. Nothing was deleted. ${where}. The tickets folder from before is kept as ${copy}.`)
  }
  return merged.length
}
