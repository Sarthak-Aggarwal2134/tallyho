// The folders of done tickets in the preview: they wait, go and come back as in the app, and nothing is on any disk.
import { DONE_WAIT_MS, type DoneFolder, type DoneFolderChoice } from '@shared/doneFolder'
import type { RemoveResult, TdApi, WorktreeHealth } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'

const GOES_MS = 900
/** As of a repo without a setup command, whose main folder has the same .env. */
const WITHOUT = ['.env', 'node_modules']
/** What a folder takes, by its place in the list: as those of real projects do. */
const SIZES = [412, 268, 187, 455].map((mb) => mb * 1024 * 1024)
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export function createDemoDoneFolders(d: {
  need(id: string): Ticket
  save(t: Ticket): Ticket
  reopen(id: string): Ticket
  choice(): DoneFolderChoice
  /** The clean-up command of its repo. */
  cleanup(t: Ticket): string | undefined
  health(t: Ticket): Promise<WorktreeHealth | undefined>
  emit(id: string, state: DoneFolder | null): void
}): { marked(id: string): void; opened(id: string): void; isGone(t: Ticket): boolean; removeNow(id: string): Promise<RemoveResult>; roomOf(id: string): Promise<number | null>; api: Omit<TdApi['doneFolder'], 'onChanged'> } {
  const states = new Map<string, DoneFolder>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const say = (id: string, state: DoneFolder | null): void => {
    if (state) states.set(id, state)
    else states.delete(id)
    d.emit(id, state)
  }
  async function whyStays(t: Ticket): Promise<string | undefined> {
    const its = await d.health(t)
    if (!its) return 'git does not know it as a worktree of this repo any more'
    if (its.dirty) return `${its.changes ?? 1} files are not committed`
    return (its.unpushed ?? 0) > 0 ? `has ${its.unpushed} unpushed commits` : undefined
  }
  async function go(id: string): Promise<void> {
    say(id, { is: 'going', without: WITHOUT })
    await wait(GOES_MS)
    if (!d.need(id).done) return
    d.save({ ...d.need(id), folderRemoved: true })
    say(id, { is: 'gone', without: WITHOUT })
  }
  const opened = (id: string): void => {
    clearTimeout(timers.get(id))
    if (states.has(id)) say(id, null)
  }
  return {
    marked(id) {
      const [t, choice] = [d.need(id), d.choice()]
      if (choice === 'leave' || t.worktreePath === undefined || t.folderRemoved || t.startMode === 'no-copy' || t.startMode === 'taken-over') return
      void whyStays(t).then((why) => {
        if (!d.need(id).done) return
        if (why !== undefined) return say(id, { is: 'stays', why })
        const runs = d.cleanup(t)
        if (choice === 'ask' || runs !== undefined) return say(id, { is: 'asks', ...(runs !== undefined && { runs }), without: WITHOUT })
        say(id, { is: 'waits', without: WITHOUT })
        timers.set(id, setTimeout(() => void go(id), DONE_WAIT_MS))
      })
    },
    opened,
    isGone: (t) => t.folderRemoved === true,
    async removeNow(id) {
      await wait(GOES_MS)
      const why = await whyStays(d.need(id))
      if (why !== undefined) return { ok: false, reason: why }
      opened(id)
      d.save({ ...d.need(id), folderRemoved: true })
      return { ok: true }
    },
    roomOf: async (id) => (await wait(500), SIZES[id.length % SIZES.length]!),
    api: {
      list: async () => [...states].map(([ticketId, state]) => ({ ticketId, state })),
      read: async (id) => (states.has(id) ? [{ ticketId: id, state: states.get(id)! }] : []),
      answer: async (id, isYes) => (isYes ? void go(id) : say(id, null)),
      undo: async (id) => {
        const wasGone = states.get(id)?.is === 'gone'
        clearTimeout(timers.get(id))
        const t = d.reopen(id)
        if (!wasGone) say(id, null)
        else {
          say(id, { is: 'comes-back' })
          void wait(GOES_MS).then(() => {
            d.save({ ...d.need(id), folderRemoved: undefined })
            say(id, null)
          })
        }
        return t
      },
      putAway: async (id) => say(id, null)
    }
  }
}
