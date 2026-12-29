// The window's side of a side conversation. A window can only ask, stop and hand over what it was shown: whether, and what for, is the
// desk's to say (sideDesk.ts).
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { pageWordsSchema } from '@shared/pageWords'
import { MAX_KEPT_CHARS, MAX_QUESTION_CHARS, type SideChat, type SideResult } from '@shared/sideChat'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import { pageOf } from '../windows/gate'
import type { SideDesk } from './sideDesk'
import type { SideMoves } from './sideMoves'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const MAX_ABOUT = 10_000
/** The desk says itself how long a question may be, in words for the user. */
const question = z.strictObject({ id: z.uuid(), text: z.string().max(200_000), about: z.string().max(MAX_ABOUT).optional() })
const about = z.string().optional()
const given = z.strictObject({ text: z.string(), about, question: z.string().optional(), page: pageWordsSchema.optional() })
/** Refused whole when it is longer, and never cut: main goes on with what it has then. A question is on its way or held, so two at most. The words of the page are looked at apart from that (`pageOnly`). */
const keptAbout = z.string().max(MAX_ABOUT).optional()
const kept = z.strictObject({
  taken: z.number(),
  draft: z.strictObject({ text: z.string().max(MAX_KEPT_CHARS), about: keptAbout }).optional(),
  questions: z.array(z.strictObject({ id: z.uuid(), text: z.string().max(MAX_QUESTION_CHARS), about: keptAbout })).max(2),
  /** By itself (`pageOnly`). */
  page: z.unknown().optional()
}).transform(({ taken, draft, questions }) => ({ taken, ...(draft && { draft }), questions }))
const pageOnly = z.object({ taken: z.number(), page: pageWordsSchema })

export interface SideIpcDeps {
  /** Behind the gate (windows/gate.ts). */
  ipcMain: IpcMainLike
  /** Not behind it, for the last words of a window that closes: it counts no more then, and `moves` knows its page still. */
  direct: IpcMainLike
  desk: SideDesk
  moves: SideMoves
  /** The window that has the chat comes to the front, if it is not the app's. */
  show(ticketId: string): void
}

export function registerSideIpc({ ipcMain, direct, desk, moves, show }: SideIpcDeps): void {
  const handle = <S extends z.ZodType>(channel: string, schema: S, failed: string, fn: (args: z.output<S>) => Promise<SideResult>): void =>
    ipcMain.handle(channel, async (_e, ...args): Promise<SideResult> => {
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, reason: failed }
      return fn(parsed.data).catch((err: unknown) => {
        console.error(channel, err)
        return { ok: false, reason: failed }
      })
    })

  ipcMain.handle(IPC.sideRead, async (_e, ...args): Promise<SideChat> => {
    const parsed = z.tuple([ticketId]).safeParse(args)
    if (!parsed.success) return { ticketId: '', turns: [], cannot: 'no-conversation' }
    const [id] = parsed.data
    return desk.read(id).catch((err: unknown) => {
      console.error(IPC.sideRead, err)
      return { ticketId: id, turns: [], cannot: 'unreadable' }
    })
  })
  handle(IPC.sideAsk, z.tuple([ticketId, question]), 'The question could not be asked. Try again.', ([id, q]) => desk.ask(id, q))
  handle(IPC.sideStop, z.tuple([ticketId]), 'It could not be stopped.', ([id]) => desk.stop(id))
  handle(IPC.sideRenew, z.tuple([ticketId]), 'That did not work. Try again.', ([id]) => desk.renew(id))
  handle(IPC.sideClear, z.tuple([ticketId]), 'It could not be cleared.', ([id]) => desk.clear(id))
  handle(IPC.sideHandOver, z.tuple([ticketId, z.uuid()]), 'It could not be handed over.', ([id, turn]) => desk.handOver(id, turn))

  ipcMain.handle(IPC.sideTake, (event, id) => moves.take(pageOf(event), ticketId.parse(id)))
  ipcMain.handle(IPC.sideWaiting, () => moves.waiting())
  // The gate takes this from the app's window, and from the one with this very ticket.
  ipcMain.handle(IPC.sideGive, (event, id, what) => {
    const [to, words] = [ticketId.parse(id), given.parse(what)]
    moves.give(to, words, pageOf(event))
    if (words.question !== undefined) show(to)
  })
  direct.on(IPC.sideKeep, (event, all) => {
    const [chat, page] = [kept.safeParse(all).data, pageOnly.safeParse(all).data]
    // Words of the one that are too long keep nothing back of the other.
    if (chat) moves.keep(pageOf(event), chat)
    if (page) moves.keepPage(pageOf(event), page)
  })
}
