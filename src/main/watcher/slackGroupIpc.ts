// The window's side of the Slack groups: what it is told, and what the user has said. For the app's own window alone (gate.ts).
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { GROUP_ID_PATTERN } from '@shared/settings'
import type { IpcMainLike } from '../ipc'
import type { GroupDesk } from './slackGroupFinds'

const id = z.string().regex(GROUP_ID_PATTERN)
const said = z.strictObject({ mine: z.array(z.strictObject({ id, name: z.string().max(80).optional() })).max(200), not: z.array(id).max(500) })

export function registerSlackGroups({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: Pick<GroupDesk, 'view' | 'answer' | 'lookAgain' | 'addLink'> }): void {
  ipcMain.handle(IPC.slackGroupsView, () => desk.view())
  ipcMain.handle(IPC.slackGroupsAnswer, (_e, ...args) => desk.answer(...z.tuple([said]).parse(args)))
  ipcMain.handle(IPC.slackGroupsLookAgain, () => desk.lookAgain())
  ipcMain.handle(IPC.slackGroupsAddLink, (_e, ...args) => desk.addLink(...z.tuple([z.string().max(2000)]).parse(args)))
}
