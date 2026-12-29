// What Jira wants for a new issue, kept for a day in <appData>/new-issue.json, so that the same question is not paid for again. All of
// it can be read again: without the file, or with a damaged one, the app only asks once more. Beside it, for ten minutes, the refusals
// that nobody could be sure of.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import type { JiraForm, JiraIssueType, JiraProject } from '@shared/newTicket'
import { writeAtomic } from '../store/files'
import { ACCOUNT_ID } from './issueForm'

/** So long after a refusal that only a hint told of the app looks in Jira again before it makes an issue with that title. */
export const DOUBT_MS = 10 * 60_000
/** That refusal. `at`: the first press that Jira may have made one for, and `others`: the issues that were known then. */
export interface Doubt {
  at: number
  others: string[]
}

export const KEPT_MS = 24 * 60 * 60_000
/** A form can have hundreds of options. */
const MAX_KEPT = 30

const text = z.string().max(300)
const option = z.object({ id: text, name: text })
const type = z.object({ id: text, name: text })
const field = z.object({
  id: text,
  name: text,
  kind: z.enum(['one', 'many', 'priority', 'text', 'number', 'date']),
  options: z.array(option).optional(),
  hasDefault: z.literal(true).optional(),
  isPart: z.literal(true).optional(),
  isLong: z.literal(true).optional()
})
const form = z.object({ type, fields: z.array(field), unknown: z.array(text), needsDescription: z.literal(true).optional(), readAt: z.number() })
const entry = z.object({
  /** Of whom, of which project, and of what: `types`, `account`, or a type's id. */
  of: z.string().max(600),
  readAt: z.number(),
  types: z.array(type).optional(),
  form: form.optional(),
  account: z.string().regex(ACCOUNT_ID).optional(),
  doubt: z.object({ at: z.number(), others: z.array(text) }).optional()
})
type Entry = z.infer<typeof entry>
const fileSchema = z.object({ kept: z.array(entry.nullable().catch(null)) })

export interface IssueStore {
  types(who: string, p: JiraProject): Promise<{ types: JiraIssueType[]; readAt: number } | undefined>
  form(who: string, p: JiraProject, typeId: string): Promise<JiraForm | undefined>
  account(who: string, site: string): Promise<string | undefined>
  keepTypes(who: string, p: JiraProject, types: JiraIssueType[], readAt: number): Promise<void>
  keepForm(who: string, p: JiraProject, form: JiraForm): Promise<void>
  keepAccount(who: string, site: string, account: string, readAt: number): Promise<void>
  doubt(p: JiraProject, title: string): Promise<Doubt | undefined>
  /** `since`: when Jira refused it last. */
  keepDoubt(p: JiraProject, title: string, doubt: Doubt, since: number): Promise<void>
  dropDoubt(p: JiraProject, title: string): Promise<void>
  /** What is read anew does not count any more from its beginning on: if that fails, nothing is known. */
  dropTypes(who: string, p: JiraProject): Promise<void>
  dropForm(who: string, p: JiraProject, typeId: string): Promise<void>
  dropAccount(who: string, site: string): Promise<void>
}

function asJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function createIssueStore(file: string, now: () => number): IssueStore {
  let kept: Entry[] = []
  /** Read once. What is kept afterwards is added to it, one after the other. */
  let queue: Promise<unknown> | undefined
  const loaded = (): Promise<unknown> =>
    (queue ??= readFile(file, 'utf8').then(
      (t) => {
        const read = fileSchema.safeParse(asJson(t)).data
        kept = (read?.kept ?? []).filter((e) => e !== null)
      },
      () => undefined
    ))
  const find = async (of: string, keptMs = KEPT_MS): Promise<Entry | undefined> => {
    await loaded()
    return kept.find((e) => e.of === of && Math.abs(now() - e.readAt) < keptMs)
  }
  /** One that cannot be written is known until the app ends. */
  const put = (of: string, e?: Entry): Promise<void> => {
    const run = loaded().then(async () => {
      kept = [...kept.filter((x) => x.of !== of), ...(e ? [e] : [])].slice(-MAX_KEPT)
      await writeAtomic(file, { kept }).catch(() => undefined)
    })
    queue = run
    return run
  }
  const keep = (e: Entry): Promise<void> => put(e.of, e)
  const at = (who: string, { site, key }: JiraProject, what: string): string => [who, site, key, what].join(' ')
  return {
    async types(who, p) {
      const e = await find(at(who, p, 'types'))
      return e?.types && { types: e.types, readAt: e.readAt }
    },
    form: async (who, p, typeId) => (await find(at(who, p, `type ${typeId}`)))?.form as JiraForm | undefined,
    account: async (who, site) => (await find(`${who} ${site} account`))?.account,
    keepTypes: (who, p, types, readAt) => keep({ of: at(who, p, 'types'), readAt, types }),
    keepForm: (who, p, f) => keep({ of: at(who, p, `type ${f.type.id}`), readAt: f.readAt, form: f }),
    keepAccount: (who, site, account, readAt) => keep({ of: `${who} ${site} account`, readAt, account }),
    doubt: async (p, title) => (await find(at('doubt', p, title), DOUBT_MS))?.doubt,
    keepDoubt: (p, title, doubt, since) => keep({ of: at('doubt', p, title), readAt: since, doubt }),
    dropDoubt: (p, title) => put(at('doubt', p, title)),
    dropTypes: (who, p) => put(at(who, p, 'types')),
    dropForm: (who, p, typeId) => put(at(who, p, `type ${typeId}`)),
    dropAccount: (who, site) => put(`${who} ${site} account`)
  }
}
