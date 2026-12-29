// Answers for Slack that were typed and not sent, while their field is in a window of its own or on the way there or back (sideMoves.ts). In
// the app the page keeps them over a restart, in the browser's storage; such a window writes nothing there.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { keptReplySchema, type KeptReply } from '@shared/pageWords'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import { createSaver, UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

const NAME = 'unsent.json'
// Fields of a newer version stay.
const fileSchema = z.looseObject({ replies: z.record(z.string().regex(TICKET_ID_PATTERN), z.array(keptReplySchema)) })

export interface UnsentFile {
  kept: Record<string, KeptReply[]>
  /** One write at a time, of what is there by then. */
  save(replies: Record<string, KeptReply[]>): void
  /** For a quit: settles when the last letters are on disk. Undefined when they are. */
  saved(): Promise<void> | undefined
}

/** For the user, when it cannot be read: it is left as it is, and so nothing new gets into it. */
export const notKept = (err: UnreadableFileError): string =>
  `${err.message} Until it is put right or taken away, an answer for Slack that you type in a ticket's own window and do not send is gone when the app quits.`

/** `onError` hears of a file that cannot be read, which is never written over: what is typed is kept until the app ends then. */
export async function openUnsentFile(root: string, onError: (err: unknown) => void): Promise<UnsentFile> {
  const path = join(root, NAME)
  let read: z.output<typeof fileSchema> = { replies: {} }
  try {
    const text = await unlessMissing(NAME, () => readFile(path, 'utf8'))
    if (text !== undefined) {
      try {
        read = fileSchema.parse(JSON.parse(text))
      } catch {
        throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
      }
    }
  } catch (err) {
    onError(err)
    return { kept: {}, save: () => undefined, saved: () => undefined }
  }
  let now = JSON.stringify(read.replies)
  let next = read.replies
  const save = createSaver(() => writeAtomic(path, { ...read, replies: next }))
  const writing = new Set<Promise<void>>()
  return {
    kept: read.replies as Record<string, KeptReply[]>,
    save(replies) {
      const text = JSON.stringify(replies)
      if (text === now) return
      now = text
      next = replies
      const run: Promise<void> = save().catch(onError).finally(() => writing.delete(run))
      writing.add(run)
    },
    saved: () => (writing.size === 0 ? undefined : Promise.all(writing).then(() => undefined))
  }
}
