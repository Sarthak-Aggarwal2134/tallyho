// The window's side of tickets that look like the same work: what it is told, and what the user has said. For the app's own window alone (gate.ts).
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import type { MatchDesk } from './matchDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const groups = z.array(z.array(ticketId).max(20)).max(200)
const pairs = z.array(z.tuple([ticketId, ticketId])).max(200)

export function registerMatches({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: Pick<MatchDesk, 'view' | 'asked' | 'keepApart' | 'lookNow'> }): void {
  ipcMain.handle(IPC.matchesView, () => desk.view())
  ipcMain.handle(IPC.matchesAsked, (_e, ...args) => desk.asked(...z.tuple([groups]).parse(args)))
  ipcMain.handle(IPC.matchesKeepApart, (_e, ...args) => desk.keepApart(...z.tuple([pairs]).parse(args)))
  ipcMain.handle(IPC.matchesLookNow, () => desk.lookNow())
}
