// The window's side of the form of the branch names. It reads, and names the repos that it shows; main runs git in the app's own repos alone.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import type { IpcMainLike } from '../ipc'
import type { BranchDesk } from './branchNames'

const reposSchema = z.array(z.string().max(4096)).max(100)

export function registerBranchIpc({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: Pick<BranchDesk, 'forms'> }): void {
  ipcMain.handle(IPC.branchForms, (_event, use: unknown) => desk.forms(reposSchema.parse(use)))
}
