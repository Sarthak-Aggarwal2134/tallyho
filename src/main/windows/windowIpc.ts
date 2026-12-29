// What a window says of itself, and what the user does with the small ones. Not behind the gate: each call says here who may make it.
import { z } from 'zod'
import { APP_PARTS, FACES, IPC, OWN_PAGES, type LeadsTo } from '@shared/ipc'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import { pageOf, partFrom } from './gate'
import type { OwnPages } from './ownPages'
import type { Popouts } from './popouts'
import type { Windows } from './registry'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const laterPress = z.object({ isChosen: z.boolean() }).optional()
const leadsTo = z.strictObject({ part: z.enum(APP_PARTS).optional() })
const boardSpot = z.strictObject({ view: z.enum(['changed', 'connects', 'cases']), service: z.int().min(0).max(9), box: z.string().regex(/^(start|(before|now)(-\d)?)$/).exactOptional(), step: z.int().min(0).max(99).exactOptional() }).optional()
const NOT_HERE = { ok: false, reason: 'This is done in the main window.' } as const

export function registerWindowIpc({ ipcMain, windows, popouts, ownPages }: { ipcMain: IpcMainLike; windows: Windows; popouts: Popouts; ownPages: OwnPages }): void {
  const isApp = (event: unknown): boolean => windows.whose(pageOf(event))?.is === 'app'
  /** The app, and for its own ticket the window that shows all of it. */
  const hasPage = (event: unknown, id: unknown): boolean => {
    const from = windows.whose(pageOf(event))
    return from?.is === 'app' || (from?.is === 'small' && from.face === 'ticket' && from.ticketId === id)
  }
  ipcMain.handle(IPC.popoutsSelf, (event) => ownPages.self(pageOf(event)) ?? popouts.self(pageOf(event)))
  ipcMain.handle(IPC.popoutsList, () => ({ out: windows.out(), whole: windows.whole() }))
  // Only the app's window has the list and the buttons for these.
  ipcMain.handle(IPC.popoutsOpen, (event, id, later) => (isApp(event) ? popouts.open(ticketId.parse(id), laterPress.parse(later)) : NOT_HERE))
  ipcMain.handle(IPC.popoutsOpenTicket, (event, id) => (isApp(event) ? popouts.openTicket(ticketId.parse(id)) : NOT_HERE))
  // From that window itself, whatever is named.
  ipcMain.handle(IPC.popoutsSetFace, (event, face) => popouts.setFace(pageOf(event), z.enum(FACES).parse(face)))
  ipcMain.handle(IPC.popoutsOpenOwnPage, (event, id, page, spot) => (hasPage(event, id) ? ownPages.open(ticketId.parse(id), z.enum(OWN_PAGES).parse(page), boardSpot.parse(spot)) : NOT_HERE))
  ipcMain.handle(IPC.popoutsOwnPages, () => ownPages.list())
  ipcMain.on(IPC.popoutsCloseOwnPage, (event, id, page) => {
    const which = z.tuple([ticketId, z.enum(OWN_PAGES)]).safeParse([id, page])
    if (hasPage(event, id) && which.success) ownPages.close(...which.data)
  })
  ipcMain.on(IPC.popoutsShow, (event, id, to) => {
    if (!isApp(event) || !ticketId.safeParse(id).success) return
    if (to === undefined) return void popouts.show(id as string)
    const page = leadsTo.safeParse(to)
    if (page.success) popouts.showPage(id as string, page.data as LeadsTo)
  })
  ipcMain.on(IPC.popoutsBringBack, (event, id) => {
    const from = windows.whose(pageOf(event))
    if (from?.is === 'small') popouts.back(from.ticketId)
    else if (from?.is === 'page') ownPages.close(from.ticketId, from.page)
    else if (from?.is === 'app' && typeof id === 'string') popouts.back(id)
  })
  ipcMain.on(IPC.popoutsOpenPage, (event, part, turn) => {
    const from = windows.whose(pageOf(event))
    // Only its id: the words that the app shows then are those that main kept.
    const named = from?.is === 'page' && from.page === 'side' ? z.uuid().safeParse(turn).data : undefined
    popouts.openPage(pageOf(event), partFrom(from, part), named)
  })
  ipcMain.on(IPC.popoutsSetOnTop, (event, isOnTop) => {
    popouts.setOnTop(pageOf(event), isOnTop === true)
    ownPages.setOnTop(pageOf(event), isOnTop === true)
  })
  ipcMain.on(IPC.popoutsSeen, (event) => popouts.seen(pageOf(event)))
  ipcMain.on(IPC.popoutsCovered, (event, isCovered) => {
    const page = pageOf(event)
    if (page !== undefined) windows.setCovered(page, isCovered === true)
  })
  ipcMain.on(IPC.popoutsRested, (event, n) => {
    const page = pageOf(event)
    if (page !== undefined && typeof n === 'number') windows.rested(page, n)
  })
}
