// The window's side of Claude's memory. It reads, says which ticket is on screen, and that a checkpoint was read; when a record is read is the
// desk's to say.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import type { MemoryDesk } from './memoryDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const ofTicket = z.tuple([ticketId])
const ofCheckpoint = z.tuple([ticketId, z.uuid()])

export function registerMemoryIpc({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: Pick<MemoryDesk, 'read' | 'look' | 'checkpoint' | 'seen'> }): void {
  ipcMain.handle(IPC.memoryRead, (_e, ...args) => desk.read(...ofTicket.parse(args)))
  ipcMain.handle(IPC.memoryCheckpoint, (_e, ...args) => desk.checkpoint(...ofCheckpoint.parse(args)))
  ipcMain.on(IPC.memoryLook, (_e, ...args) => {
    const { data } = ofTicket.safeParse(args)
    if (data) desk.look(...data)
  })
  ipcMain.on(IPC.memorySeen, (_e, ...args) => {
    const { data } = ofCheckpoint.safeParse(args)
    if (data) void desk.seen(...data).catch((err: unknown) => console.error(IPC.memorySeen, err))
  })
}
