// What was left out of the tickets as written by an app, kept in <appData>/left-out.json. Slack marks a message, and only
// what somebody writes elsewhere shows that he is a person who used an app (slackApps.ts): then what he asked is still here, and comes
// back (createToolHandlers in ipc.ts).
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import type { InboxItemInput } from '../server/mcpTools'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

/** Of each author the latest, so that an app which writes all day pushes out nobody else. By no age: he may be known only after a long absence. */
export const MAX_OF_ONE = 20
export const MAX_ASIDE = 500

export interface LeftReport {
  /** When it was left out. */
  at: number
  channelId: string
  /** Slack's ids of the apps that wrote in it. */
  authors: string[]
  /** As it was reported, or made of what a search has found. */
  item: InboxItemInput
}

export interface LeftAside {
  read(): Promise<LeftReport[]>
  write(all: readonly LeftReport[]): Promise<void>
}

const text = z.string()
const itemSchema = z.object({
  channel: text,
  author: text,
  permalink: text,
  threadTs: text,
  text,
  messages: z.array(z.object({ ts: text, author: text, text, mine: z.boolean().optional(), mentionsMe: z.boolean().optional(), threadTs: text.optional() })).optional()
})
const reportSchema = z.object({ at: z.number(), channelId: text, authors: z.array(text).min(1), item: itemSchema })
const fileSchema = z.looseObject({ left: z.array(reportSchema.nullable().catch(null)).transform((all) => all.filter((r) => r !== null)) })

export function latestOf(all: readonly LeftReport[]): LeftReport[] {
  const count = new Map<string, number>()
  return all
    .toReversed()
    .filter(({ authors }) => {
      const n = Math.min(...authors.map((id) => count.get(id) ?? 0))
      for (const id of authors) count.set(id, (count.get(id) ?? 0) + 1)
      return n < MAX_OF_ONE
    })
    .slice(0, MAX_ASIDE)
    .reverse()
}

/** Without a file it is kept until the app is closed. One that cannot be read is never replaced. */
export function createLeftAside({ file, onError }: { file?: string; onError(err: unknown): void }): LeftAside {
  let known: { left: LeftReport[]; canSave: boolean } | undefined

  async function load(): Promise<{ left: LeftReport[]; canSave: boolean }> {
    if (file === undefined) return { left: [], canSave: false }
    try {
      const said = await unlessMissing('left-out.json', () => readFile(file, 'utf8'))
      if (said === undefined) return { left: [], canSave: true }
      let json: unknown
      try {
        json = JSON.parse(said)
      } catch {
        // Below.
      }
      const { data } = fileSchema.safeParse(json)
      if (!data) throw new UnreadableFileError('left-out.json is damaged')
      return { left: data.left, canSave: true }
    } catch (err) {
      onError(err)
      return { left: [], canSave: false }
    }
  }

  return {
    read: async () => (known ??= await load()).left,
    async write(all) {
      const { canSave } = (known ??= await load())
      known = { left: [...all], canSave }
      if (canSave && file !== undefined) await writeAtomic(file, { left: all })
    }
  }
}
