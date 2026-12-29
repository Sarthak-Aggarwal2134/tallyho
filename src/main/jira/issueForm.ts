// What Jira wants for a new issue, read from its own answers: the types of a project, the fields of a type, and who the user is. The
// connector wraps them in `data`, Jira's API does not. Pure.
import * as z from 'zod'
import type { JiraField, JiraForm, JiraIssueType, JiraOption } from '@shared/newTicket'
import { objectsIn } from '../search/answers'
import { nameOf } from './jiraCloud'

const FIELD_ID = /^[A-Za-z][A-Za-z0-9_]{0,99}$/
const ID = /^[A-Za-z0-9_-]{1,40}$/
const id = z.union([z.string(), z.number().int()]).transform(String).pipe(z.string().regex(ID))

/** One page of a list. `next`: where the following one begins, when there is one. */
export interface Page<T> {
  list: T[]
  next?: number
}

const paging = z.object({ total: z.number().optional().catch(undefined), startAt: z.number().optional().catch(undefined), maxResults: z.number().optional().catch(undefined) })
/** `total` counts what was left out of the answer too, such as fields that are not required, so only the size of a page says whether there is more. */
function nextOf(o: object): number | undefined {
  const { total = 0, startAt = 0, maxResults = 0 } = paging.parse(o)
  const next = startAt + maxResults
  return maxResults > 0 && next < total ? next : undefined
}
const pageIn = (texts: readonly string[], name: string): { list: unknown[]; next?: number } | undefined => {
  const o = texts.flatMap(objectsIn).find((x) => Array.isArray((x as Record<string, unknown>)[name])) as Record<string, unknown> | undefined
  if (!o) return undefined
  const next = nextOf(o)
  return { list: o[name] as unknown[], ...(next !== undefined && { next }) }
}

const typeSchema = z.object({ id, name: z.string(), subtask: z.boolean().optional().catch(undefined), hierarchyLevel: z.number().optional().catch(undefined) })
/** The types that an issue of its own can have: no sub-tasks and no epics. Undefined when this is no such list. */
export function typesIn(texts: readonly string[]): Page<JiraIssueType> | undefined {
  const page = pageIn(texts, 'issueTypes')
  if (!page) return undefined
  const list = page.list.flatMap((raw) => {
    const { data: t } = typeSchema.safeParse(raw)
    const name = nameOf(t?.name ?? '')
    const isOne = t !== undefined && name !== '' && t.subtask !== true && (t.hierarchyLevel ?? 0) === 0 && name.toLowerCase() !== 'epic'
    return isOne ? [{ id: t.id, name }] : []
  })
  return { ...page, list }
}

/** What the app fills in itself, or leaves to Jira. */
const NOT_ASKED = new Set(['project', 'issuetype', 'summary', 'reporter', 'assignee'])
/** Kinds of a value that is one of a list, in Jira's words. */
const OF_LIST = new Set(['option', 'component', 'version'])

const optionSchema = z.object({ id, name: z.string().optional().catch(undefined), value: z.string().optional().catch(undefined), disabled: z.boolean().optional().catch(undefined), archived: z.boolean().optional().catch(undefined) })
const fieldSchema = z.object({
  fieldId: z.string().regex(FIELD_ID).optional().catch(undefined),
  key: z.string().regex(FIELD_ID).optional().catch(undefined),
  name: z.string().catch(''),
  required: z.boolean().optional().catch(undefined),
  hasDefaultValue: z.boolean().optional().catch(undefined),
  schema: z.object({ type: z.string(), items: z.string().optional().catch(undefined), custom: z.string().optional().catch(undefined), system: z.string().optional().catch(undefined) }).optional().catch(undefined),
  allowedValues: z.array(z.unknown()).optional().catch(undefined)
})
type RawField = z.infer<typeof fieldSchema>

function optionsOf({ allowedValues = [] }: RawField): { options: JiraOption[]; isPart: boolean } {
  const read = allowedValues.map((v) => optionSchema.safeParse(v).data)
  const options = read.flatMap((o) => {
    const name = nameOf(o?.name ?? o?.value ?? '')
    return o === undefined || o.disabled === true || o.archived === true || name === '' ? [] : [{ id: o.id, name }]
  })
  const isPart = read.some((o) => o === undefined || nameOf(o.name ?? o.value ?? '') === '')
  return { options: [...new Map(options.map((o) => [o.id, o])).values()], isPart }
}

function kindOf({ schema }: RawField): JiraField['kind'] | undefined {
  const { type, items, custom = '' } = schema ?? { type: '' }
  if (type === 'priority') return 'priority'
  if (OF_LIST.has(type)) return 'one'
  if (type === 'array') return items !== undefined && OF_LIST.has(items) ? 'many' : undefined
  if (type === 'number') return 'number'
  if (type === 'date') return 'date'
  // Of the texts only those that are text alone: others are links, or lists of an add-on.
  return type === 'string' && (custom === '' || /:(?:textfield|textarea)$/.test(custom)) ? 'text' : undefined
}

/** `unknown`: one that the app cannot fill in, by its name. */
export type FoundField = JiraField | { unknown: string } | { is: 'description' }

/** The fields that Jira wants for a type. Undefined when this is no such list. */
export function fieldsIn(texts: readonly string[]): Page<FoundField> | undefined {
  const page = pageIn(texts, 'fields')
  if (!page) return undefined
  const list = page.list.flatMap((raw): FoundField[] => {
    const { data: f } = fieldSchema.safeParse(raw)
    if (f?.required === false) return []
    const its = f?.fieldId ?? f?.key
    const name = nameOf(f?.name ?? '') || its || 'a field without a name'
    if (f === undefined || its === undefined) return [{ unknown: name }]
    if (NOT_ASKED.has(its)) return []
    if (its === 'description') return f.hasDefaultValue === true ? [] : [{ is: 'description' }]
    const kind = kindOf(f)
    const isOfList = kind === 'one' || kind === 'many' || kind === 'priority'
    const { options, isPart } = isOfList ? optionsOf(f) : { options: [], isPart: false }
    // What Jira fills in by itself nobody has to know.
    if (kind === undefined || (isOfList && options.length === 0)) return f.hasDefaultValue === true ? [] : [{ unknown: name }]
    const isLong = kind === 'text' && (/:textarea$/.test(f.schema?.custom ?? '') || f.schema?.system === 'environment')
    return [{ id: its, name, kind, ...(isOfList && { options }), ...(isPart && { isPart }), ...(f.hasDefaultValue === true && { hasDefault: true as const }), ...(isLong && { isLong }) }]
  })
  return { ...page, list }
}

export function formOf(type: JiraIssueType, found: readonly FoundField[], readAt: number): JiraForm {
  return {
    type,
    fields: found.flatMap((f) => ('id' in f ? [f] : [])),
    unknown: [...new Set(found.flatMap((f) => ('unknown' in f ? [f.unknown] : [])))],
    ...(found.some((f) => 'is' in f) && { needsDescription: true as const }),
    readAt
  }
}

export const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{7,127}$/
/** The user's own account id, from the connector's answer about him. Two different ones say nothing. */
export function accountIn(texts: readonly string[]): string | undefined {
  const ids = texts.flatMap(objectsIn).flatMap((o) => Object.entries(o).flatMap(([name, v]) => (/^account_?id$/i.test(name) && typeof v === 'string' && ACCOUNT_ID.test(v) ? [v] : [])))
  return new Set(ids).size === 1 ? ids[0] : undefined
}
