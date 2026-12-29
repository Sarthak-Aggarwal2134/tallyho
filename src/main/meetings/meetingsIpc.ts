// The window's side of the meetings. It can choose a way, ask for another reading, and press a meeting that it names by its id: never an
// address, a time, a calendar or a program.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { MEETING_PAGES, MEETINGS_FROM, type MeetingPage } from '@shared/meetings'
import type { IpcMainLike } from '../ipc'
import type { MeetingDesk } from './desk'

const from = z.enum(MEETINGS_FROM)
const page = z.enum(MEETING_PAGES)
const id = z.string().min(1).max(2000)

/** The two pages of the System Settings that the strip leads to. */
export const SETTINGS_PAGES: Record<MeetingPage, string> = {
  privacy: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
  accounts: 'x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension'
}

export function registerMeetingsIpc({ ipcMain, desk, openSettings }: { ipcMain: IpcMainLike; desk: Pick<MeetingDesk, 'view' | 'use' | 'again' | 'open'>; openSettings(url: string): Promise<void> }): void {
  ipcMain.handle(IPC.meetingsRead, () => desk.view())
  ipcMain.handle(IPC.meetingsUse, (_event, way) => desk.use(from.parse(way)))
  ipcMain.handle(IPC.meetingsAgain, () => desk.again())
  ipcMain.handle(IPC.meetingsOpen, (_event, meeting) => desk.open(id.parse(meeting)))
  ipcMain.handle(IPC.meetingsGoTo, (_event, to) => openSettings(SETTINGS_PAGES[page.parse(to)]))
}
