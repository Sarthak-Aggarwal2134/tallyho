// What was said in a ticket's side conversation, in its folder: Claude Code keeps nothing of it.
import { join } from 'node:path'
import * as z from 'zod'
import type { SideTurn, SideTurnState } from '@shared/sideChat'
import { ticketDir } from '../paths'
import { readJson } from '../plans/planFiles'
import { createSaver, writeAtomic } from '../store/files'

const NAME = 'side-chat.json'

const words = z.string().optional()
const keptTurn = z.looseObject({
  id: z.string(),
  at: z.number(),
  question: z.string(),
  about: words,
  answer: z.string(),
  /** One of a newer version stays in the file, and is shown as `stopped`. */
  state: z.string(),
  why: words,
  doing: words,
  choices: z.array(z.string()).optional(),
  next: z.array(z.string()).optional(),
  forMain: words,
  handedAt: z.number().optional()
})
export type KeptTurn = z.infer<typeof keptTurn>
const sideFileSchema = z.looseObject({ turns: z.array(keptTurn) })

const STATES: readonly SideTurnState[] = ['waiting', 'answering', 'done', 'stopped', 'failed']

/** As the window gets it. */
export function shownTurn({ id, at, question, about, answer, state, why, doing, choices, next, forMain, handedAt }: KeptTurn): SideTurn {
  return {
    id,
    at,
    question,
    answer,
    state: STATES.find((s) => s === state) ?? 'stopped',
    ...(about !== undefined && { about }),
    ...(why !== undefined && { why }),
    ...(doing !== undefined && { doing }),
    ...(choices && { choices: [...choices] }),
    ...(next && { next: [...next] }),
    ...(forMain !== undefined && { forMain }),
    ...(handedAt !== undefined && { handedAt })
  }
}

/** One ticket's chat, read once. `save` resolves when what `turns` holds by then is on disk. */
export interface SideFile {
  /** Oldest first. */
  turns: KeptTurn[]
  save(): Promise<void>
}

function withoutDoing(turn: KeptTurn): KeptTurn {
  const t = { ...turn }
  delete t.doing
  return t
}

/** Rejects with an UnreadableFileError when the file is there and cannot be used: it is never written over. */
export async function openSideFile(root: string, ticketId: string): Promise<SideFile> {
  const kept = await readJson(root, ticketId, NAME, sideFileSchema)
  const file: SideFile = {
    // What was at work ended with the app, whatever that ended of.
    turns: (kept?.turns ?? []).map(withoutDoing).map((t) => (t.state === 'waiting' || t.state === 'answering' ? { ...t, state: 'stopped' } : t)),
    save: createSaver(() => writeAtomic(join(ticketDir(root, ticketId), NAME), { ...kept, turns: file.turns.map(withoutDoing) }))
  }
  return file
}
