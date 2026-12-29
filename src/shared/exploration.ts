// What Claude found out, and beside it what the app saw it check. The two are never mixed: the first is Claude's word.
import * as z from 'zod'
import { deriveAgentTree } from './agents'
import type { TdEvent } from './events'
import { plainParagraphs, plainText } from './sanitize'
import { readCommand } from './testing/command'
import { shorten } from './text'
import { isAppTool } from './watcherTools'

export const FINDING_STATES = ['confirmed', 'likely', 'unsure', 'ruled-out'] as const
export interface Finding {
  state: (typeof FINDING_STATES)[number]
  text: string
  /** What shows it: a path from the top of the repo. */
  file?: string
  line?: number
}
export interface Findings {
  /** What Claude wanted to know. */
  question?: string
  list: Finding[]
  updatedAt: number
}

export const MAX_FINDINGS = 30
export const MAX_FINDING_CHARS = 300
const MAX_PATH = 500

const words = z.string().transform((s) => shorten(plainText(s), MAX_FINDING_CHARS))
const findingInput = z
  .object({
    // One without a known word is unsure: nothing may look surer than Claude has said.
    state: z.enum(FINDING_STATES).catch('unsure').describe('confirmed: you have seen it in the code or in a run. likely, unsure: not checked. ruled-out: looked at, and it is not so.'),
    text: words.describe('One plain sentence'),
    // A path that is cut would name another file.
    file: z.string().max(MAX_PATH).optional().catch(undefined).describe('The file that shows it, from the top of the repository'),
    line: z.number().int().positive().optional().catch(undefined)
  })
  .transform(({ state, text, file, line }): Finding => ({ state, text, ...(file !== undefined && plainText(file) !== '' && { file, ...(line !== undefined && { line }) }) }))

export const findingsInputSchema = z.object({
  question: words.optional().catch(undefined).describe('What you want to find out, as one question'),
  list: z.array(findingInput.nullable().catch(null)).transform((list) => list.filter((f): f is Finding => f !== null && f.text !== '').slice(0, MAX_FINDINGS))
})
export const findingsSchema: z.ZodType<Findings> = z.looseObject({
  question: z.string().optional(),
  list: z.array(z.looseObject({ state: z.enum(FINDING_STATES).catch('unsure'), text: z.string(), file: z.string().optional(), line: z.number().optional() })),
  updatedAt: z.number()
})

/** Something that was looked at, how often, and by whom: Main or the names of helpers. */
export interface Looked {
  text: string
  times: number
  who: string[]
}
export interface Seen {
  files: number
  commands: number
  helpers: number
  /** The opened files by their folder. */
  folders: Array<{ folder: string; files: Looked[] }>
  /** Searches and commands that only look. */
  searches: Looked[]
  /** Web pages, and what was looked up there. */
  web: Looked[]
  /** Calls of connectors, by their name. */
  connectors: Looked[]
  reports: Array<{ id: string; name: string; text: string }>
}

/** Commands that only show something. One that is not here is counted, and not listed. */
const LOOKING = new Set(['rg', 'grep', 'egrep', 'fgrep', 'ag', 'ls', 'tree', 'cat', 'bat', 'head', 'tail', 'less', 'awk', 'wc', 'sort', 'uniq', 'cut', 'jq', 'yq', 'stat', 'file', 'which', 'diff'])
const LOOKING_GIT = new Set(['log', 'show', 'diff', 'blame', 'status', 'grep', 'ls-files', 'rev-parse', 'shortlog', 'reflog'])
function looks([program = '', ...rest]: string[]): boolean {
  if (program === 'git') return LOOKING_GIT.has(rest[0] ?? '')
  if (program === 'find' || program === 'fd') return !rest.some((w) => /^-(delete|exec|execdir|ok|okdir|x|X)$/.test(w))
  if (program === 'sed') return !rest.some((w) => /^-[a-zA-Z]*i|^--in-place/.test(w))
  return LOOKING.has(program)
}
function onlyLooks(command: string): boolean {
  const { parts } = readCommand(command)
  const outside = command.replace(/'[^']*'|"[^"]*"/g, '').replace(/\d?>&\d|[&\d]?>\s*\/dev\/null/g, '')
  return parts.length > 0 && !outside.includes('>') && parts.every((p) => looks(p.words))
}

const FILES = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const MCP = /^mcp__(.+?)__(.+)$/
const textOf = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

/** A path as the tab shows it: from the top of the ticket's folder when it is in there. */
function shownPath(path: string, folder: string | undefined): string {
  const inFolder = folder !== undefined && path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path
  return inFolder.replace(/^(\.\/)+/, '')
}

const pathOf = (e: Extract<TdEvent, { kind: 'tool-start' }>): string | undefined => (FILES.has(e.tool) ? (textOf(e.input['file_path']) ?? textOf(e.input['notebook_path'])) : undefined)

export function seenIn(events: readonly TdEvent[], folder?: string): Seen {
  const helpers = deriveAgentTree(events).filter((n) => n.parentId !== null)
  const names = new Map(helpers.map((n) => [n.id, plainText(n.description || n.agentType)]))
  const lists = { files: new Map<string, Looked>(), searches: new Map<string, Looked>(), web: new Map<string, Looked>(), connectors: new Map<string, Looked>() }
  const note = (list: keyof typeof lists, text: string, agentId: string | undefined): void => {
    const clean = plainText(text)
    const entry = lists[list].get(clean) ?? { text: clean, times: 0, who: [] }
    const who = agentId === undefined ? 'Main' : `Helper "${names.get(agentId) ?? 'unknown'}"`
    lists[list].set(clean, { ...entry, times: entry.times + 1, who: entry.who.includes(who) ? entry.who : [...entry.who, who] })
  }
  let commands = 0
  for (const e of events) {
    if (e.kind !== 'tool-start') continue
    const path = pathOf(e)
    const { input } = e
    if (path !== undefined) {
      if (e.tool === 'Read') note('files', shownPath(path, folder), e.agentId)
    } else if (e.tool === 'Grep' || e.tool === 'Glob') {
      note('searches', `"${textOf(input['pattern']) ?? ''}"${textOf(input['path']) ? ` in ${shownPath(textOf(input['path']) ?? '', folder)}` : ''}`, e.agentId)
    } else if (e.tool === 'Bash') {
      commands++
      const command = textOf(input['command'])
      if (command !== undefined && onlyLooks(command)) note('searches', command, e.agentId)
    } else if (e.tool === 'WebFetch' || e.tool === 'WebSearch') {
      note('web', textOf(input['url']) ?? `"${textOf(input['query']) ?? ''}"`, e.agentId)
    } else if (!isAppTool(e.tool)) {
      const [, server = '', tool = ''] = MCP.exec(e.tool) ?? []
      if (tool !== '') note('connectors', `${tool} (${server})`, e.agentId)
    }
  }
  const folders = new Map<string, Looked[]>()
  for (const f of lists.files.values()) {
    const at = f.text.lastIndexOf('/')
    const name = at < 0 ? './' : f.text.slice(0, at + 1)
    folders.set(name, [...(folders.get(name) ?? []), { ...f, text: f.text.slice(at + 1) }])
  }
  return {
    files: lists.files.size,
    commands,
    helpers: helpers.length,
    folders: [...folders].sort(([a], [b]) => a.localeCompare(b)).map(([name, files]) => ({ folder: name, files })),
    searches: [...lists.searches.values()],
    web: [...lists.web.values()],
    connectors: [...lists.connectors.values()],
    reports: helpers.flatMap((n) => (n.lastMessage ? [{ id: n.id, name: names.get(n.id) ?? '', text: plainParagraphs(n.lastMessage) }] : []))
  }
}

/** Whether the app saw the file being opened, or named in a command: without that Claude may only believe what it says of it. */
export function wasSeen(file: string, events: readonly TdEvent[], folder?: string): boolean {
  const wanted = shownPath(file, folder)
  return events.some((e) => {
    if (e.kind !== 'tool-start') return false
    const path = pathOf(e)
    if (path !== undefined) return shownPath(path, folder) === wanted
    return e.tool === 'Bash' && typeof e.input['command'] === 'string' && e.input['command'].includes(wanted)
  })
}

/** How many edits of Claude's own tools went well since then. */
export const editsSince = (events: readonly TdEvent[], at: number): number => events.filter((e) => e.kind === 'tool-end' && e.at > at && e.ok !== false && EDITS.has(e.tool)).length
