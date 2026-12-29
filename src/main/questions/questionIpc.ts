// The window's side of the questions. A window can only name a request that it was shown: whether it is still open is the desk's to say.
import * as z from 'zod'
import { IPC } from '@shared/ipc'
import { MAX_WHY_CHARS, type QuestionResult } from '@shared/questions'
import { TICKET_ID_PATTERN } from '@shared/ticket'
import type { IpcMainLike } from '../ipc'
import type { QuestionDesk } from './questionDesk'

const ticketId = z.string().regex(TICKET_ID_PATTERN)

export function registerQuestionIpc({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: QuestionDesk }): void {
  /** Strict: more or fewer arguments, or one of another kind, answer nothing. */
  const handle = <S extends z.ZodType>(channel: string, schema: S, fn: (args: z.output<S>) => QuestionResult): void =>
    ipcMain.handle(channel, (_e, ...args): QuestionResult => {
      const parsed = schema.safeParse(args)
      return parsed.success ? fn(parsed.data) : { ok: false, reason: 'Nothing was answered. Answer it in the terminal.' }
    })

  ipcMain.handle(IPC.questionsList, () => desk.list())
  handle(IPC.questionsAllow, z.tuple([ticketId, z.uuid()]), ([ticket, id]) => desk.allowOnce(ticket, id))
  handle(IPC.questionsSayNo, z.tuple([ticketId, z.uuid(), z.string().max(MAX_WHY_CHARS)]), ([ticket, id, why]) => desk.sayNo(ticket, id, why))
}
