// The window's calls about the board of a ticket. A window only names the ticket: what is drawn, by which model and whether at all, is the
// desk's to say (boardDesk.ts).
import * as z from 'zod'
import type { BoardState, StepCode } from '@shared/board'
import { IPC } from '@shared/ipc'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import { pageOf } from '../windows/gate'
import type { BoardDesk } from './boardDesk'
import type { BoardPictures } from './boardPicture'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const stepAt = z.object({ drawnAt: z.number(), service: z.number().int().min(0), step: z.number().int().min(0) })
/** No window is larger than this. */
const MOST_POINTS = 20_000
const [from, size] = [z.number().min(0).max(MOST_POINTS), z.number().min(1).max(MOST_POINTS)]
const pagePart = z.object({ x: from, y: from, width: size, height: size })
const UNREAD: StepCode = { is: 'unread' }
const NOT_NOW: BoardState = { kept: null, cannot: 'The board of this ticket cannot be shown: try again.' }

/** `ipcMain`: behind the gate (windows/gate.ts). */
export function registerBoardIpc({ ipcMain, desk, pictures }: { ipcMain: Pick<IpcMainLike, 'handle'>; desk: Pick<BoardDesk, 'read' | 'draw' | 'stop' | 'step'>; pictures: BoardPictures }): void {
  const withArgs = <S extends z.ZodType, T>(channel: string, schema: S, failed: T, fn: (given: z.output<S>, page: number | undefined) => Promise<T>): void =>
    ipcMain.handle(channel, async (e, ...given): Promise<T> => {
      const parsed = schema.safeParse(given)
      if (!parsed.success) return failed
      return fn(parsed.data, pageOf(e)).catch((err: unknown) => {
        console.error(channel, err)
        return failed
      })
    })
  const handle = <T>(channel: string, failed: T, fn: (ticketId: string) => Promise<T>): void => withArgs(channel, z.tuple([ticketId]), failed, ([id]) => fn(id))
  handle(IPC.boardRead, NOT_NOW, (id) => desk.read(id))
  handle(IPC.boardDraw, NOT_NOW, (id) => desk.draw(id))
  withArgs(IPC.boardStep, z.tuple([ticketId, stepAt]), UNREAD, ([id, at]) => desk.step(id, at))
  withArgs(IPC.boardPicture, z.tuple([ticketId, pagePart]), null as Uint8Array | null, ([, part], page) => pictures.take(page, part))
  withArgs(IPC.boardCopyPicture, z.tuple([ticketId, z.instanceof(Uint8Array)]), false, ([, png]) => pictures.copy(png))
  handle<void>(IPC.boardStop, undefined, async (id) => void (await desk.stop(id)))
}
