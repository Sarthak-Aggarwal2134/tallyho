// The user keeps both sessions of two tickets that are the same work (docs/architecture/two-sessions.md). Each file names the other ticket, and nothing
// else is written. What is new in one is typed into the other's session by a press alone, as a draft that the user sends.
import * as z from 'zod'
import { areBeside, besidesOf, isUnknownBesides, toldBesideOf, type Beside, type BesideNews, type ToldBeside } from '@shared/beside'
import { IPC, type Refusal, type TellResult } from '@shared/ipc'
import { knows } from '@shared/joined'
import { MAX_ALIKE } from '@shared/matches'
import { slackRefs } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { besideMessage, UNREAD } from '../claude/firstMessage'
import type { IpcMainLike } from '../ipc'
import { inTurn } from '../store/inTurn'
import { IN_THE_WAY, NOT_READ, NOT_THERE, NOT_TYPED, NOT_WRITTEN, ticketId, type JoinDeskDeps } from './joinDesk'
import { rowIn } from './rowBook'

export interface BesideDesk {
  /** Each of these stays as it is, with its session, and has the others beside it. */
  keepBoth(ticketIds: readonly string[]): Promise<{ ok: true } | Refusal>
  /** Those that this one has beside it, and what is new in each for its Claude. It only reads. */
  besides(ticketId: string): Promise<Beside[]>
  /** Types what is new in the other one into the session of this one. */
  tell(ticketId: string, otherId: string): Promise<TellResult>
  /** Neither has the other beside it any more. */
  apart(ticketId: string, otherId: string): Promise<{ ok: true } | Refusal>
}
export type BesideDeskDeps = Pick<JoinDeskDeps, 'store' | 'isRunning' | 'onTicketChanged' | 'now' | 'work' | 'onApart'> & { sessions: Pick<JoinDeskDeps['sessions'], 'inTheWay' | 'paste'> }

const ELSEHOW = (key: string): string => `${key} has others beside it in a way that this version of the app does not know, as a newer one wrote it. So nothing was changed.`
const newestMessage = (t: Ticket): string | undefined => slackRefs(t).flatMap((ref) => (ref.messages ?? []).filter((m) => !m.mine).map((m) => m.ts)).toSorted().at(-1)

export function createBesideDesk(d: BesideDeskDeps): BesideDesk {
  async function standing(other: Ticket): Promise<Omit<ToldBeside, 'sessionId' | 'at'>> {
    const page = await d.work.page(other)
    const [commit, message] = [other.lastSeen?.commit, newestMessage(other)]
    return { ...(page !== undefined && { page }), ...(commit !== undefined && { commit }), ...(message !== undefined && { message }) }
  }
  async function newsOf(t: Ticket, other: Ticket): Promise<{ news: BesideNews[]; now: Omit<ToldBeside, 'sessionId' | 'at'>; told: ToldBeside | undefined }> {
    const now = await standing(other)
    const told = toldBesideOf(t, other.id)
    if (t.sessionId === undefined) return { news: [], now, told }
    if (!told || !knows(t, { toldIn: told }, await d.store.readEvents(t.id), d.isRunning(t.id))) return { news: ['all'], now, told: undefined }
    const news: BesideNews[] = [
      ...(now.page !== undefined && now.page !== told.page ? (['page'] as const) : []),
      ...(now.commit !== undefined && now.commit !== told.commit ? (['commits'] as const) : []),
      ...(now.message !== undefined && now.message > (told.message ?? '') ? (['messages'] as const) : [])
    ]
    return { news, now, told }
  }
  /** Writes both, or neither. Gives why not. */
  async function writeAll(ids: readonly string[], change: (t: Ticket) => Ticket): Promise<string | undefined> {
    const before: Ticket[] = []
    try {
      for (const id of ids) {
        const was = await d.store.get(id)
        if (!was) throw new Error(`${id} is gone`)
        const saved = await d.store.update(id, change)
        before.push(was)
        d.onTicketChanged(saved)
      }
      return undefined
    } catch (err) {
      console.error('Tickets beside each other', err)
      // One that cannot be put back names the other by itself: both sides go by either, and the next press tries it again.
      for (const { id, besides, toldBesides } of before) await d.store.update(id, (cur) => withFields(cur, besides, toldBesides)).then(d.onTicketChanged, (e: unknown) => console.error(`${id} was not put back`, e))
      return NOT_WRITTEN
    }
  }

  return {
    keepBoth: (ids) =>
      inTurn(async () => {
        const all = await d.store.listAll()
        const rows = ids.map((id) => rowIn(all, id))
        if (!rows.every((r) => r !== undefined)) return { refused: NOT_THERE }
        if (new Set(rows.map((r) => r.id)).size < 2) return { refused: 'These are joined already.' }
        const odd = rows.find(isUnknownBesides)
        if (odd) return { refused: ELSEHOW(odd.key) }
        const its = [...new Set(rows.map((r) => r.id))]
        const refused = await writeAll(its, (cur) => ({ ...cur, besides: [...(Array.isArray(cur.besides) ? (cur.besides as unknown[]) : []), ...its.filter((id) => id !== cur.id && !besidesOf(cur).includes(id))] }))
        return refused === undefined ? { ok: true } : { refused }
      }),

    async besides(id) {
      const all = await d.store.listAll()
      const t = all.find((x) => x.id === id)
      const row = t && rowIn(all, id)
      if (!t || !row) return []
      // In one row they are joined, and hear of each other by that.
      const others = all.filter((x) => areBeside(t, x) && rowIn(all, x.id)?.id !== row.id)
      return Promise.all(others.map(async (x): Promise<Beside> => ({ ticketId: x.id, news: await newsOf(t, x).then((r) => r.news, () => []) })))
    },

    async tell(id, otherId) {
      const refused = (reason: string): TellResult => ({ ok: false, reason })
      const [t, other] = [await d.store.get(id), await d.store.get(otherId)]
      if (!t || !other || !areBeside(t, other)) return refused(NOT_THERE)
      const its = await newsOf(t, other).catch(() => undefined)
      if (!its) return refused(NOT_READ)
      const { news, now, told } = its
      if (news.length === 0) return { ok: true }
      const handover = news.some((n) => n !== 'messages')
        ? await d.work.handover(other, { news, after: told?.commit }).catch((err: unknown) => {
            console.error(`The news of ${otherId}`, err)
            return UNREAD
          })
        : undefined
      return inTurn(async () => {
        // Two presses at one moment: the first has told it.
        const cur = await d.store.get(id)
        if (!cur || toldBesideOf(cur, otherId)?.at !== toldBesideOf(t, otherId)?.at) return { ok: true }
        if (!d.isRunning(id)) return refused(NOT_TYPED['not-running'])
        const way = d.sessions.inTheWay(id)
        if (way !== undefined) return refused(IN_THE_WAY[way])
        const outcome = d.sessions.paste(id, besideMessage(other, news, handover, told?.message))
        if (outcome !== 'ok') return refused(NOT_TYPED[outcome])
        if (handover?.isPart) return { ok: true, unread: `The page of ${other.key} could not be read, and the text says so. Once you have sent it, press “Tell Claude” to try it again.` }
        const note: ToldBeside = { sessionId: cur.sessionId ?? '', at: d.now(), ...now }
        await d.store.update(id, (x) => (areBeside(x, other) ? { ...x, toldBesides: { ...(typeof x.toldBesides === 'object' ? x.toldBesides : {}), [otherId]: note } } : x)).then(d.onTicketChanged, (err: unknown) => console.error(`That Claude was told of ${otherId} was not noted`, err))
        return { ok: true }
      })
    },

    apart: (id, otherId) =>
      inTurn(async () => {
        const its = [await d.store.get(id), await d.store.get(otherId)]
        const odd = its.find((t) => t && isUnknownBesides(t))
        if (odd) return { refused: ELSEHOW(odd.key) }
        // Of one that is gone the other forgets it all the same.
        const there = its.flatMap((t) => (t ? [t.id] : []))
        const refused = await writeAll(there, (cur) => {
          const other = cur.id === id ? otherId : id
          const left = (Array.isArray(cur.besides) ? (cur.besides as unknown[]) : []).filter((x) => x !== other)
          const told = Object.entries((cur.toldBesides ?? {}) as object).filter(([x]) => x !== other)
          return withFields(cur, left.length > 0 ? left : undefined, told.length > 0 ? Object.fromEntries(told) : undefined)
        })
        if (refused !== undefined) return { refused }
        d.onApart?.(there)
        return { ok: true }
      })
  }
}

function withFields(t: Ticket, besides: unknown, toldBesides: unknown): Ticket {
  const next = { ...t }
  delete next.besides
  delete next.toldBesides
  return { ...next, ...(besides !== undefined && { besides }), ...(toldBesides !== undefined && { toldBesides }) }
}

export function registerBesides({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: BesideDesk }): void {
  const two = z.tuple([ticketId, ticketId])
  ipcMain.handle(IPC.joinedKeepBoth, async (_e, ...args) => desk.keepBoth(...z.tuple([z.array(ticketId).min(2).max(MAX_ALIKE)]).parse(args)))
  ipcMain.handle(IPC.joinedBesides, async (_e, ...args) => desk.besides(...z.tuple([ticketId]).parse(args)))
  ipcMain.handle(IPC.joinedTellBeside, async (_e, ...args) => desk.tell(...two.parse(args)))
  ipcMain.handle(IPC.joinedNotBeside, async (_e, ...args) => desk.apart(...two.parse(args)))
}
