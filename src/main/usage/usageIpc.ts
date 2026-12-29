// The window's side of the desk. It reads, and says that the card was opened; it can name neither a provider nor a program.
import { IPC } from '@shared/ipc'
import type { IpcMainLike } from '../ipc'
import type { AppRuns } from './appRuns'
import type { UsageDesk } from './desk'

export function registerUsageIpc({ ipcMain, desk, appRuns }: { ipcMain: IpcMainLike; desk: Pick<UsageDesk, 'read' | 'look'>; appRuns: Pick<AppRuns, 'read'> }): void {
  ipcMain.handle(IPC.usageRead, () => desk.read())
  ipcMain.handle(IPC.usageOfApp, () => appRuns.read())
  ipcMain.on(IPC.usageLook, () => desk.look())
}
