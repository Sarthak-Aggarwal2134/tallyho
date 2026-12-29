// The window's calls about folders. What a ticket is moved into is looked at here, and which conversation it is from: the window names
// only the ticket.
import * as z from 'zod'
import { chatOf, choiceOf, withFolder, type FolderMoved, type OwnFolder } from '@shared/folders'
import { IPC, type Refusal } from '@shared/ipc'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import { JOINED_TO } from '@shared/joined'
import { leadIdOf } from '@shared/sameWork'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import { rowIn } from '../joined/rowBook'
import { inTurn } from '../store/inTurn'
import type { TicketStore } from '../store/ticketStore'
import { NO_FOLDER, type FolderDesk } from './folderDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)
const folderId = z.string().min(1).max(100)
const typed = z.string().max(1000)
const target = z.union([z.strictObject({ folder: folderId }), z.strictObject({ name: typed }), z.null()])

export function registerFolders({ ipcMain, desk, store, onTicketChanged }: { ipcMain: IpcMainLike; desk: FolderDesk; store: Pick<TicketStore, 'get' | 'listAll' | 'settled' | 'update'>; onTicketChanged(t: Ticket): void }): void {
  /** One that is shown: a choice for one that went into another would be seen nowhere. */
  async function ticketFor(id: string): Promise<Ticket> {
    if (id === WATCHER_TICKET_ID) throw new Error('The watcher is managed by the app')
    const t = await store.get(id)
    if (!t) throw new Error(`Unknown ticket: ${id}`)
    const row = t.mergedInto === undefined && leadIdOf(t) === undefined ? t : rowIn(await store.listAll(), id)
    if (row && row.id !== id) throw new Error(t.mergedInto === undefined ? JOINED_TO(t, row) : `${t.key} is part of ${row.key} now.`)
    return t
  }
  /** The ticket with all that was written to it until now: a click elsewhere, or its session, can change it while a folder is written. */
  async function asItIs(id: string): Promise<Ticket> {
    await store.settled(id)
    return ticketFor(id)
  }
  /** Its time stays: nothing has happened in it. Gives the ticket as it is then, as the window puts it in the place of its own. */
  const choose = async (id: string, folder: string | undefined): Promise<Ticket> => {
    const t = await asItIs(id)
    if (choiceOf(t) === folder) return t
    const saved = await store.update(id, (cur) => withFolder(cur, folder))
    onTicketChanged(saved)
    return saved
  }

  /** In turn with the reports and merges, which move a ticket into another one in two writes. The folder first: a ticket that could not be saved is where it was. */
  const put = (id: string, to: z.output<typeof target>, all: boolean): Promise<FolderMoved | Refusal> =>
    inTurn(async () => {
      const t = await ticketFor(id)
      const chat = all ? chatOf(t) : undefined
      if (all && !chat) return { refused: 'Nobody knows which conversation this ticket is from.' }
      const done = async (folder: string | null, choice: string | undefined): Promise<FolderMoved> => ({ ticket: await choose(id, choice), folder, folders: desk.list() })
      if (to === null) {
        if (!chat) return done(null, undefined)
        // The conversation alone: where the user has put a ticket of it by hand, this one too, is another choice of theirs.
        return (await desk.giveChat(chat, null)) ?? { ticket: await asItIs(id), folder: null, folders: desk.list() }
      }
      if ('name' in to) {
        const made = await desk.make(to.name, chat)
        return 'refused' in made ? made : done(made.id, chat ? undefined : made.id)
      }
      const { folder } = to
      if (chat) {
        if (ISSUE_KEY_PATTERN.test(folder)) return { refused: 'A whole conversation goes only into a folder of your own.' }
        return (await desk.giveChat(chat, folder)) ?? done(folder, undefined)
      }
      return ISSUE_KEY_PATTERN.test(folder) || desk.list().some((f) => f.id === folder) ? done(folder, folder) : NO_FOLDER
    })

  const orRefused = async (work: Promise<Refusal | undefined | void>): Promise<OwnFolder[] | Refusal> => (await work) ?? desk.list()
  ipcMain.handle(IPC.foldersList, () => desk.list())
  ipcMain.handle(IPC.foldersPut, (_e, ...args) => put(...z.tuple([ticketId, target, z.boolean()]).parse(args)))
  ipcMain.handle(IPC.foldersRename, (_e, ...args) => orRefused(desk.rename(...z.tuple([folderId, typed]).parse(args))))
  ipcMain.handle(IPC.foldersRemove, (_e, ...args) => orRefused(desk.remove(...z.tuple([folderId]).parse(args))))
  ipcMain.handle(IPC.foldersPutBack, (_e, ...args) => orRefused(desk.putBack(...z.tuple([folderId]).parse(args))))
}
