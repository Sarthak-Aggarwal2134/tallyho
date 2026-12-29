// The window's side of tickets that change one file. It says which ticket is on screen and what was put away; when git is asked is the desk's to say.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { LINES, MAX_SHOWN } from '@shared/sameFile'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import type { SameDesk } from './sameDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const shown = z.array(z.strictObject({ ticketId, path: z.string().min(1).max(4096), lines: z.enum(LINES).optional() })).max(MAX_SHOWN)

/** `openInApp`: the page of the other ticket comes to the front, in the app. */
export function registerSame({ ipcMain, desk, openInApp }: { ipcMain: IpcMainLike; desk: Pick<SameDesk, 'look' | 'list' | 'putAway' | 'isPair'>; openInApp(ticketId: string, other: string): void }): void {
  ipcMain.on(IPC.sameFileLook, (_e, ...args) => {
    const { data } = z.tuple([ticketId]).safeParse(args)
    if (data) desk.look(...data)
  })
  ipcMain.handle(IPC.sameFileList, () => desk.list())
  ipcMain.handle(IPC.sameFilePutAway, (_e, ...args) => desk.putAway(...z.tuple([ticketId, shown]).parse(args)))
  ipcMain.handle(IPC.sameFileOpenOther, (_e, ...args) => {
    const [id, other] = z.tuple([ticketId, ticketId]).parse(args)
    // The window of one ticket leads to no other one but those that it shows.
    if (!desk.isPair(id, other)) throw new Error('That ticket changes no file of this one any more.')
    openInApp(id, other)
  })
}
