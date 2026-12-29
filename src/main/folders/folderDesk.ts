// The folders that the user has made, in <appData>/folders.json: only main writes it. In which of them a ticket is says the ticket (`inFolder`),
// or its conversation, which stands here. So to delete a folder, or to bring it back, is one write, and no ticket is touched.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { cleanFolderName, folderNameProblem, isEpicThere, type Chat, type OwnFolder } from '@shared/folders'
import type { Refusal } from '@shared/ipc'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import { PLACE_ID_PATTERN } from '@shared/slackLink'
import type { Ticket } from '@shared/ticket'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

const NAME = 'folders.json'
export const NO_FOLDER: Refusal = { refused: 'That folder is not there any more.' }

/** Small letters, so that it is never the key of an issue: a ticket names both in one field. The window puts it into selectors. */
const OWN_ID = /^[a-z0-9][a-z0-9-]{0,79}$/
const chatSchema = z.looseObject({ app: z.enum(['slack', 'teams']), id: z.string().regex(PLACE_ID_PATTERN), name: z.string().catch('') })
const folderSchema = z.looseObject({ id: z.string().regex(OWN_ID), name: z.string().transform(cleanFolderName).pipe(z.string().min(1)), madeAt: z.number(), conversations: z.array(z.unknown()).default([]) })
/** What this version does not understand, a folder or a conversation, stays in the file as it stands there, and is not shown. */
const fileSchema = z.looseObject({ folders: z.array(z.unknown()).default([]) })

type Entry = Record<string, unknown>
const chatIn = (raw: unknown): Chat | undefined => {
  const { data } = chatSchema.safeParse(raw)
  return data && { app: data.app, id: data.id, name: cleanFolderName(data.name) }
}
function folderIn(raw: unknown): OwnFolder | undefined {
  const { data } = folderSchema.safeParse(raw)
  return data && { id: data.id, name: data.name, madeAt: data.madeAt, conversations: data.conversations.flatMap((c) => chatIn(c) ?? []) }
}
/** Of two with one id the first counts. */
const foldersIn = (entries: readonly unknown[]): OwnFolder[] => {
  const all = entries.flatMap((raw) => folderIn(raw) ?? [])
  return all.filter((f, i) => all.findIndex((x) => x.id === f.id) === i)
}
const idIn = (raw: unknown): unknown => (typeof raw === 'object' && raw !== null ? (raw as Entry)['id'] : undefined)
const isOf = (chat: Pick<Chat, 'app' | 'id'>) => (raw: unknown): boolean => {
  const its = chatIn(raw)
  return its?.app === chat.app && its.id === chat.id
}

export interface FolderDesk {
  /** As last read or written, in the order of the file; none while that cannot be read. */
  list(): OwnFolder[]
  /**
   * False for a folder that is gone, and for an epic that is no ticket of the user's and that none of them names any more: it reads all of
   * them for that. What cannot be read now counts as there.
   */
  isThere(folder: string): Promise<boolean>
  // Each of these is one write, and rejects with an UnreadableFileError over a file that cannot be used.
  /** `chat`: the conversation that belongs to it from the start, and to no other one any more. */
  make(name: string, chat?: Chat): Promise<OwnFolder | Refusal>
  rename(id: string, name: string): Promise<Refusal | undefined>
  /** Null takes it out of the folder that it is in. */
  giveChat(chat: Chat, id: string | null): Promise<Refusal | undefined>
  remove(id: string): Promise<void>
  /** Undoes `remove`, for as long as the app runs. What belongs to another folder by now stays there. */
  putBack(id: string): Promise<Refusal | undefined>
}

export interface FolderDeskDeps {
  file: string
  now(): number
  /** Never one that was given before. */
  newId(): string
  /** Those that are shown; undefined while one cannot be read, as nobody knows then which epic it names. */
  tickets(): Promise<readonly Ticket[] | undefined>
  onChanged(all: OwnFolder[]): void
  onError(err: unknown): void
}

export async function openFolderDesk({ file, now, newId, tickets, onChanged, onError }: FolderDeskDeps): Promise<FolderDesk> {
  let known: OwnFolder[] = []
  /** The ids of all that stand in the file, also of those that are not understood; undefined while it cannot be read. */
  let ids: Set<unknown> | undefined
  const removed = new Map<string, { entry: Entry; at: number }>()

  async function load(): Promise<z.output<typeof fileSchema>> {
    const text = await unlessMissing(NAME, () => readFile(file, 'utf8'))
    if (text === undefined) return { folders: [] }
    try {
      return fileSchema.parse(JSON.parse(text))
    } catch {
      throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
    }
  }
  const learn = (entries: readonly unknown[]): void => {
    known = foldersIn(entries)
    ids = new Set(entries.map(idIn))
  }

  /** One at a time, each on the file as it is then. `change` gives the entries to write, a refusal, or null when nothing is to be done. */
  let queue: Promise<unknown> = Promise.resolve()
  function edit(change: (entries: unknown[], own: OwnFolder[]) => unknown[] | Refusal | null): Promise<Refusal | undefined> {
    const next = queue.then(async () => {
      const data = await load()
      learn(data.folders)
      const to = change(data.folders, known)
      if (to === null) return undefined
      if ('refused' in to) return to
      await writeAtomic(file, { ...data, folders: to })
      learn(to)
      onChanged(known)
      return undefined
    })
    queue = next.catch(() => undefined)
    return next
  }

  /** The entries with a change of the one folder. */
  const withEntry = (entries: unknown[], id: string, change: (entry: Entry) => Entry): unknown[] => {
    const at = entries.findIndex((raw) => folderIn(raw)?.id === id)
    return entries.map((raw, i) => (i === at ? change(raw as Entry) : raw))
  }
  const chatsOf = (entry: Entry): unknown[] => (entry['conversations'] as unknown[] | undefined) ?? []
  const withoutChat = (entries: unknown[], chat: Chat): unknown[] =>
    entries.map((raw) => (folderIn(raw)?.conversations.some((c) => isOf(chat)(c)) ? { ...(raw as Entry), conversations: chatsOf(raw as Entry).filter((c) => !isOf(chat)(c)) } : raw))

  try {
    learn((await load()).folders)
  } catch (err) {
    onError(err)
  }

  return {
    list: () => known,
    async isThere(folder) {
      if (!ISSUE_KEY_PATTERN.test(folder)) return ids === undefined || ids.has(folder)
      const all = await tickets()
      return all === undefined || isEpicThere(all, folder)
    },
    async make(typed, chat) {
      const name = cleanFolderName(typed)
      const folder: OwnFolder = { id: newId(), name, madeAt: now(), conversations: chat ? [chat] : [] }
      const refusal = await edit((entries, own) => {
        const problem = folderNameProblem(name, own)
        return problem === undefined ? [...(chat ? withoutChat(entries, chat) : entries), folder] : { refused: problem }
      })
      return refusal ?? folder
    },
    rename: (id, typed) =>
      edit((entries, own) => {
        const name = cleanFolderName(typed)
        const its = own.find((f) => f.id === id)
        if (!its) return NO_FOLDER
        const problem = folderNameProblem(name, own, id)
        if (problem !== undefined) return { refused: problem }
        return its.name === name ? null : withEntry(entries, id, (entry) => ({ ...entry, name }))
      }),
    giveChat: (chat, id) =>
      edit((entries, own) => {
        if (id !== null && !own.some((f) => f.id === id)) return NO_FOLDER
        const has = own.filter((f) => f.conversations.some((c) => isOf(chat)(c))).map((f) => f.id)
        if (has.join() === (id ?? '')) return null
        const without = withoutChat(entries, chat)
        return id === null ? without : withEntry(without, id, (entry) => ({ ...entry, conversations: [...chatsOf(entry), chat] }))
      }),
    async remove(id) {
      await edit((entries) => {
        const at = entries.findIndex((raw) => folderIn(raw)?.id === id)
        if (at < 0) return null
        removed.set(id, { entry: entries[at] as Entry, at })
        return entries.toSpliced(at, 1)
      })
    },
    putBack: (id) =>
      edit((entries, own) => {
        if (own.some((f) => f.id === id)) return null
        const was = removed.get(id)
        if (!was) return NO_FOLDER
        const problem = folderNameProblem(folderIn(was.entry)!.name, own)
        if (problem !== undefined) return { refused: problem }
        const isFree = (raw: unknown): boolean => !own.some((f) => f.conversations.some((c) => isOf(c)(raw)))
        return entries.toSpliced(was.at, 0, { ...was.entry, ...('conversations' in was.entry && { conversations: chatsOf(was.entry).filter(isFree) }) })
      })
  }
}
