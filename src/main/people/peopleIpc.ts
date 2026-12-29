// The window's calls about "What people get". A window names the ticket, and the row that it shows: what is read, by which model, and what goes into the terminal is
// the desk's to say (peopleDesk.ts).
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { MARKS, type PeopleState, type ToldResult } from '@shared/people'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import type { PeopleDesk } from './peopleDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN).refine((id) => id !== WATCHER_TICKET_ID)
const rowAt = z.strictObject({ list: z.number(), row: z.number().int().min(0), readAt: z.number() })
const NOT_NOW: PeopleState = { now: null, cannot: 'What people get cannot be shown for this ticket: try again.' }
const NOT_TOLD: ToldResult = { ok: false, reason: 'This could not be put into the terminal: try again.' }

/** `ipcMain`: behind the gate (windows/gate.ts). */
export function registerPeopleIpc({ ipcMain, desk }: { ipcMain: Pick<IpcMainLike, 'handle'>; desk: Pick<PeopleDesk, 'read' | 'follow' | 'lookAgain' | 'stop' | 'mark' | 'whose' | 'toClaude'> }): void {
  const handle = <S extends z.ZodType, T>(channel: string, schema: S, failed: T, fn: (given: z.output<S>) => Promise<T>): void =>
    ipcMain.handle(channel, async (_e, ...given): Promise<T> => {
      const parsed = schema.safeParse(given)
      if (!parsed.success) return failed
      return fn(parsed.data).catch((err: unknown) => {
        console.error(channel, err)
        return failed
      })
    })
  handle(IPC.peopleRead, z.tuple([ticketId]), NOT_NOW, ([id]) => desk.read(id))
  handle(IPC.peopleFollow, z.tuple([ticketId]), NOT_NOW, ([id]) => desk.follow(id))
  handle(IPC.peopleAgain, z.tuple([ticketId, z.number(), z.boolean()]), NOT_NOW, ([id, list, isAll]) => desk.lookAgain(id, list, isAll))
  handle<z.ZodType<[string]>, void>(IPC.peopleStop, z.tuple([ticketId]), undefined, ([id]) => desk.stop(id))
  handle(IPC.peopleMark, z.tuple([ticketId, rowAt, z.enum(MARKS).nullable()]), NOT_NOW, ([id, at, mark]) => desk.mark(id, at, mark))
  handle(IPC.peopleWhose, z.tuple([ticketId, z.number(), z.string().max(2000), z.enum(['product', 'tests']).nullable()]), NOT_NOW, ([id, list, surface, whose]) => desk.whose(id, list, surface, whose))
  handle(IPC.peopleToClaude, z.tuple([ticketId, rowAt]), NOT_TOLD, ([id, at]) => desk.toClaude(id, at))
}
