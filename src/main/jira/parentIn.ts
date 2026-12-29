import * as z from 'zod'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import type { JiraParent } from '@shared/ticket'

const words = z.string().optional().catch(undefined)
const parentSchema = z.object({
  key: z.string().trim().toUpperCase().regex(ISSUE_KEY_PATTERN),
  summary: words,
  fields: z.object({ summary: words }).optional().catch(undefined)
})

/**
 * What Jira's answer has right above an issue, from the issue's `fields`. Undefined when nothing stands there, which says little
 * unless it was asked for. Null for one without a key: nobody could say which it is, so it is as good as none.
 */
export function parentIn(fields: object): JiraParent | null | undefined {
  const parent: unknown = 'parent' in fields ? fields.parent : undefined
  if (parent === undefined) return undefined
  const { data } = parentSchema.safeParse(parent)
  if (!data) return null
  const title = data.fields?.summary ?? data.summary
  return { key: data.key, ...(title !== undefined && { title }) }
}
