// Which Starts, Resumes and Restores are on their way, and why one failed. The answer of such a call goes to the page that has asked. That one can
// be gone by then, or the ticket's page be in another window: a page that comes knows of the start, and hears why it failed.
import { FOLDER_GONE, HALF_MADE, IPC, START_CANCELLED, type StartOptions, type StartProblem } from '@shared/ipc'
import type { FolderLook } from '@shared/restore'
import type { IpcMainLike } from '../ipc'
import { pageOf } from './gate'
import type { Windows } from './registry'

export interface StartsDeps {
  windows: Pick<Windows, 'pageOf' | 'sendOthers'>
  /** What became of the ticket's folder. */
  lookAtFolder(ticketId: string): Promise<FolderLook | undefined>
  now(): number
}

const STARTS: ReadonlySet<string> = new Set([IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsRestore])

export function createStarts({ windows, lookAtFolder, now }: StartsDeps) {
  /** Since when. */
  const all = new Map<string, number>()

  /** `presser`: the page that has asked hears it by its answer. */
  async function tell(ticketId: string, presser: number | undefined, problem: StartProblem): Promise<void> {
    const isGone = !problem.options && !problem.folder && [FOLDER_GONE, HALF_MADE].some((words) => problem.message.startsWith(words))
    const folder = isGone ? await lookAtFolder(ticketId).catch(() => undefined) : undefined
    const page = windows.pageOf(ticketId)
    if (page && page.id !== presser) page.send(IPC.ticketsOnStartFailed, ticketId, { ...problem, ...(folder && { folder }) })
  }

  const tracked =
    (fn: Parameters<IpcMainLike['handle']>[1], channel: string): Parameters<IpcMainLike['handle']>[1] =>
    async (event, ...args) => {
      const [id, second] = args
      // While one is on its way, what becomes of another press is only for who has pressed.
      if (typeof id !== 'string' || all.has(id)) return fn(event, ...args)
      const presser = pageOf(event)
      const since = now()
      all.set(id, since)
      windows.sendOthers(presser, IPC.ticketsOnStarting, id, since)
      const failed = (problem?: StartProblem): void => {
        all.delete(id)
        windows.sendOthers(presser, IPC.ticketsOnStarting, id, null)
        if (problem) void tell(id, presser, problem)
      }
      try {
        const result = await fn(event, ...args)
        const { ok, folder } = (result ?? {}) as { ok?: boolean; folder?: FolderLook }
        if (channel === IPC.ticketsRestore && ok === false && folder) failed({ message: FOLDER_GONE, folder })
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        // He has marked it done meanwhile.
        failed(message === START_CANCELLED ? undefined : { message, ...(channel === IPC.ticketsStart && { options: second as StartOptions }) })
        throw err
      } finally {
        all.delete(id)
      }
    }

  return {
    all: (): Record<string, number> => Object.fromEntries(all),
    /** `ipcMain` with an eye on these three calls. */
    through: (ipcMain: IpcMainLike): IpcMainLike => ({ on: (channel, fn) => ipcMain.on(channel, fn), handle: (channel, fn) => ipcMain.handle(channel, STARTS.has(channel) ? tracked(fn, channel) : fn) })
  }
}
export type Starts = ReturnType<typeof createStarts>
