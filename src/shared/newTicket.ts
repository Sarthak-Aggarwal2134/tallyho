// Where a new ticket is made: only here, as an issue in Jira, or here with a note to oneself in Slack. What the dialog shows and what
// main sends come from the same rules, so that nothing else goes out than what stood on the screen.
import { ISSUE_KEY_PATTERN, type JiraVia } from './jiraMoves'
import { evenText, textProblem, type ReplyHow, type ReplyWay } from './slackReply'
import type { Ticket } from './ticket'

export type Where = 'here' | 'jira' | 'slack'

const NO_TITLE = 'Write a title first.'
const isBlank = (text: string): boolean => textProblem(evenText(text).slice(0, 1000)) !== undefined

// --- A note to oneself in Slack -------------------------------------------------------------------------------

/** What a ticket remembers of its note, written before anything goes to Slack. */
/** Of a note whose end nobody saw. */
export const NOTE_MAY_BE_THERE = 'Your note may be in Slack already'

export interface NoteMark {
  /** When the user clicked. */
  at: number
  how: ReplyHow
  text: string
  /** Nobody saw its end: it may be in Slack. */
  isOpen?: true
  /** The user's conversation with himself, as Slack's answer named it. What is said there is his own (watcher/ownNotes.ts). */
  channelId?: string
  /** That conversation in Slack, or the message. */
  url?: string
  /** It is surely not in Slack, and why. */
  failed?: string
  /** The user has read what became of it. */
  isRead?: true
}

export interface NoteRequest {
  title: string
  key?: string
  description?: string
  todo: boolean
  /** What the button said when it was pressed. */
  how: ReplyHow
}
/** `ticket`: it is there, whatever became of the note, and its mark says that. Without one nothing is left, and another press makes it. `how`: what the button says from now on. */
export type NoteResult = { ok: true; ticket: Ticket } | { ok: false; reason: string; how?: ReplyHow }

/** The note as it goes to Slack: the title, and below it the description. Empty when there is no title. */
export function noteText(title: string, description = ''): string {
  const [first, rest] = [evenText(title).trim(), evenText(description).trim()]
  return first === '' || rest === '' ? first : `${first}\n\n${rest}`
}
/** Why this note does not go, for the user. */
export const noteProblem = (title: string, description = ''): string | undefined => (isBlank(title) ? NO_TITLE : textProblem(noteText(title, description)))

// --- A session that the user had begun himself -----------------------------------------------------------------

/** One that Claude Code lists and no ticket has. `name`: Claude wrote it. */
export interface OpenSession {
  sessionId: string
  name: string
  folder: string
  since: number
  /** `waiting`: for the user. Absent: nobody says. */
  status?: 'idle' | 'busy' | 'waiting'
  /** It runs in no terminal. */
  isInBackground?: true
}
/** `isWhole`: false when Claude Code lists some that this version of the app cannot read. */
export type OpenSessions = { ok: true; sessions: OpenSession[]; isWhole: boolean } | { ok: false; reason: string }
/** `says`: it is still open, and what to do before a Resume. */
export type TakeOverResult = { ok: true; ticket: Ticket; says?: string } | { ok: false; reason: string }

// --- An issue in Jira -----------------------------------------------------------------------------------------

/** `site`: `team.atlassian.net`. */
export interface JiraProject {
  site: string
  key: string
}
export interface JiraIssueType {
  id: string
  name: string
}
export interface JiraOption {
  id: string
  name: string
}
export type JiraFieldKind = 'one' | 'many' | 'priority' | 'text' | 'number' | 'date'
/** A field that Jira wants filled in. Its names, and those of its options, are Jira's: they are shown as text. */
export interface JiraField {
  id: string
  name: string
  kind: JiraFieldKind
  /** Of `one`, `many` and `priority`. */
  options?: JiraOption[]
  /** Jira has a value of its own for it: it may stay empty. */
  hasDefault?: true
  /** The app could not read some of the options. */
  isPart?: true
  /** Jira's text field for several lines, which its API takes in another form. */
  isLong?: true
}
/** What Jira wants for one type of issue in one project. `readAt`: it is these very fields that a request was filled in for. */
export interface JiraForm {
  type: JiraIssueType
  fields: JiraField[]
  /** Fields that it wants and that the app cannot fill in, by their names. */
  unknown: string[]
  /** It wants a description too. */
  needsDescription?: true
  readAt: number
}
export type JiraTypesResult = { ok: true; types: JiraIssueType[]; readAt: number } | { ok: false; reason: string }
export type JiraFormResult = { ok: true; form: JiraForm } | { ok: false; reason: string }
export type JiraNewWay = { ok: true; via: JiraVia; projects: JiraProject[] } | { ok: false; reason: string }

/** By the field's id: the id of an option, the ids of several, or what was typed. */
export type JiraValues = Record<string, string | string[]>
export interface NewIssueRequest {
  project: JiraProject
  typeId: string
  /** The `readAt` of the form that was shown. */
  readAt: number
  title: string
  description: string
  values: JiraValues
  todo: boolean
}
/**
 * Without a `ticket` a failure left nothing behind: Jira surely made none. With one it may have made it, and that ticket says so.
 * `looksUntil`: that is not quite sure, and so until then the app looks in Jira before it makes one with this title.
 */
export type NewIssueResult = { ok: true; ticket: Ticket } | { ok: false; reason: string; ticket?: Ticket; looksUntil?: number }

/**
 * A ticket of the user's for which an issue is made, and joined with it once it is there (main/jira/issueFor.ts). `leads`: the id of the one of its
 * row that the dialog has said would lead, as it has a session or a folder already. Without it the issue does.
 */
export interface IssueFor {
  ticketId: string
  leads?: string
}

/** What a ticket remembers of an issue that was asked of Jira for it, written before the call. */
export interface NewIssueMark extends JiraProject {
  /** Here `key` is that of the project, as in `JiraProject`. */
  title: string
  /** When the user clicked. */
  at: number
  /** Nobody knows whether Jira made it. */
  isOpen?: true
  /** When the user said that it is not in Jira. For a day a list can still show that it is. */
  saidAt?: number
  /** Surely none was made, and why. It waits for none then. */
  failed?: string
  /** How often the app has looked in Jira for it by itself. */
  tries?: number
  /** Issues that it may be. The user says which. */
  maybe?: string[]
  /** Issues that are not it: the app knew them at the click, or the user has said so. */
  others?: string[]
  /** The id of the ticket that it is made for (`IssueFor`). That one is in no doubt: this mark never stands on it. */
  for?: string
}

export interface NewTicketWays {
  jira: JiraNewWay
  slack: ReplyWay
}

export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]+$/
export const SITE_PATTERN = /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/
export const projectOf = (issueKey: string): string => issueKey.slice(0, issueKey.lastIndexOf('-'))
export const isIssueOf = (project: JiraProject, issueKey: string): boolean => ISSUE_KEY_PATTERN.test(issueKey) && projectOf(issueKey) === project.key

/** What Jira takes in a title. */
export const MAX_ISSUE_TITLE = 255
/** What Jira takes in a description; through Claude Code a model copies it, and longer ones than for an answer in Slack were not tried. */
export const MAX_ISSUE_TEXT: Record<JiraVia, number> = { api: 32_000, claude: 4000 }

/** A title is one line, and the same one in the ticket, in Jira and in what the app looks for there. */
export const issueTitle = (typed: string): string => evenText(typed).replace(/[\r\n\t]+/g, ' ').trim()
export const issueText = (typed: string): string => evenText(typed).trim()

/** As a field for dates gives it. A day that is none, such as 31 February, comes back as another one. */
function isDay(s: string): boolean {
  const at = new Date(`${s}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(s)
}

/** What is wrong with the value of a field, for the user; undefined when it can go. */
export function fieldProblem(f: JiraField, value: string | string[] | undefined): string | undefined {
  const isEmpty = value === undefined || (Array.isArray(value) ? value.length === 0 : value.trim() === '')
  if (isEmpty) return f.hasDefault ? undefined : `${f.name}: Jira wants this.`
  const has = (id: string): boolean => f.options?.some((o) => o.id === id) === true
  switch (f.kind) {
    case 'many':
      return Array.isArray(value) && value.every(has) && new Set(value).size === value.length ? undefined : `${f.name}: choose from the list again.`
    case 'one':
    case 'priority':
      return typeof value === 'string' && has(value) ? undefined : `${f.name}: choose from the list again.`
    case 'number':
      return typeof value === 'string' && Number.isFinite(Number(value)) ? undefined : `${f.name}: this is no number.`
    case 'date':
      return typeof value === 'string' && isDay(value) ? undefined : `${f.name}: this is no date.`
    case 'text':
      return typeof value === 'string' && value.length <= MAX_ISSUE_TEXT.claude ? undefined : `${f.name}: this is too long.`
  }
}

export function issueTitleProblem(typed: string): string | undefined {
  const title = issueTitle(typed)
  if (isBlank(title)) return NO_TITLE
  return title.length > MAX_ISSUE_TITLE ? `The title has ${title.length} characters. Jira takes ${MAX_ISSUE_TITLE} at most.` : undefined
}

/** Why this issue cannot be made as it stands, for the user. The first thing that is missing, from top to bottom. */
export function issueProblem(r: Pick<NewIssueRequest, 'title' | 'description' | 'values'>, form: JiraForm, via: JiraVia): string | undefined {
  const [problem, text] = [issueTitleProblem(r.title), issueText(r.description)]
  if (problem !== undefined) return problem
  if (form.needsDescription && text === '') return 'Description: Jira wants this.'
  if (text.length > MAX_ISSUE_TEXT[via]) return `The description has ${text.length.toLocaleString('en-US')} characters. ${via === 'api' ? 'Jira takes' : 'Through Claude Code the app sends'} ${MAX_ISSUE_TEXT[via].toLocaleString('en-US')} at most.`
  if (form.unknown.length > 0) return `Jira also wants ${form.unknown.join(', ')}, which the app cannot fill in.`
  return form.fields.map((f) => fieldProblem(f, r.values[f.id])).find((p) => p !== undefined)
}
