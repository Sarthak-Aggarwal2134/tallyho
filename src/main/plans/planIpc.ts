// The window's side of the plans. A window can only name a plan it was shown: what is answered, and whether, is the desk's to say.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { APPROVALS, MAX_COMMENT_CHARS, type PlanResult } from '@shared/plans'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import { UnreadableFileError, type TicketStore } from '../store/ticketStore'
import type { PlanDesk } from './planDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const planId = z.uuid()
const commentInput = z.strictObject({ id: z.uuid(), planId, step: z.number().int().nullable(), text: z.string().max(MAX_COMMENT_CHARS) })

export function registerPlanIpc({ ipcMain, desk, store }: { ipcMain: IpcMainLike; desk: PlanDesk; store: Pick<TicketStore, 'list'> }): void {
  /** Whatever goes wrong comes back as a reason: the window keeps what the user wrote, and shows it. */
  const handle = <S extends z.ZodType>(channel: string, schema: S, failed: string, fn: (args: z.output<S>) => Promise<PlanResult>): void =>
    ipcMain.handle(channel, async (_e, ...args): Promise<PlanResult> => {
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, reason: failed }
      return fn(parsed.data).catch((err: unknown) => {
        console.error(channel, err)
        return { ok: false, reason: err instanceof UnreadableFileError ? err.message : failed }
      })
    })

  // Only a ticket that was started can have one.
  ipcMain.handle(IPC.plansList, async () => desk.list((await store.list()).flatMap((t) => (t.sessionId === undefined ? [] : [t.id]))))
  ipcMain.handle(IPC.plansEarlier, (_e, id) => desk.earlier(ticketId.parse(id)))
  handle(IPC.plansComment, z.tuple([ticketId, commentInput]), 'Your comment could not be saved.', ([id, c]) => desk.comment(id, c))
  handle(IPC.plansUnsend, z.tuple([ticketId, z.uuid()]), 'That could not be saved.', ([id, comment]) => desk.unsend(id, comment))
  // Strict: more or fewer arguments, or an approval that is not one of the two, approve nothing.
  handle(IPC.plansApprove, z.tuple([ticketId, planId, z.enum(APPROVALS)]), 'The plan was not approved. Answer it in the terminal.', ([id, plan, how]) => desk.approve(id, plan, how))
  handle(IPC.plansSendBack, z.tuple([ticketId, planId]), 'Your comments could not be saved, so nothing was sent.', ([id, plan]) => desk.sendBack(id, plan))
  handle(IPC.plansToTerminal, z.tuple([ticketId, planId]), 'Your comments could not be saved, so nothing was typed.', ([id, plan]) => desk.toTerminal(id, plan))
}
