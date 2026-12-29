// The two ways to a new issue in Jira: the user's token, or his own Jira connector through one guarded run of Claude Code for each call
// (oneCall.ts). Both read what Jira wants, create one issue with one request that is never repeated, and look for one afterwards.
import { besideChecks } from '@shared/checkModel'
import type { JiraCredentials } from '@shared/jira'
import type { JiraVia } from '@shared/jiraMoves'
import { issueText, issueTitle, type JiraField, type JiraIssueType, type JiraProject, type NewIssueRequest } from '@shared/newTicket'
import { jiraKeysIn } from '@shared/sameWork'
import { plainText } from '@shared/sanitize'
import type { Settings } from '@shared/settings'
import { shorten } from '@shared/text'
import { isJiraSearch, isToolOf, JIRA_HIT_FIELDS, serverOf } from '@shared/watcherTools'
import type { OneCallEnd, OneCallRunner } from '../claude/oneCall'
import { textsOf } from '../claude/headless'
import { LEFT_IN_FILE } from '../search/claudeSearch'
import { jiraHitsIn, type FoundIssue } from '../search/jiraHits'
import { accountIn, fieldsIn, typesIn, type FoundField, type Page } from './issueForm'
import { readIssueAnswer, type IssueAnswer } from './issueAnswer'
import { createIssue, createMeta, issueStatus, JiraError, searchPage, whoAmIAccount } from './jiraCloud'

/** Everything of an issue that Jira is asked for: what stood on the screen, and nothing else. */
export interface IssueContent {
  project: JiraProject
  type: JiraIssueType
  title: string
  text: string
  /** The user's own account. */
  assignee: string
  fields: Array<{ field: JiraField; value: string | string[] }>
}
export type IssueEnd = Exclude<IssueAnswer, { is: 'unsure' }> | { is: 'unsure'; reason: string } | { is: 'not-made'; reason: string }

/** Reads reject with a JiraError, whose words are for the user. */
export interface IssueWay {
  via: JiraVia
  /** Whose words are kept (issueStore.ts): another connector or another token may see another Jira. */
  who: string
  types(project: JiraProject): Promise<JiraIssueType[]>
  fields(project: JiraProject, typeId: string): Promise<FoundField[]>
  account(): Promise<string>
  /** One call at most, for the user's click. Never rejects. */
  create(content: IssueContent, known: ReadonlySet<string>): Promise<IssueEnd>
  /** The issues that the user himself has made in a project within the last minutes, the first one first. */
  madeSince(project: JiraProject, minutes: number): Promise<FoundIssue[]>
}

const MAX_PAGES = 5
const MAX_FOUND = 50
export const TOO_LONG = "Jira's answer was too long for Claude Code, so the list is not whole. Make the issue in Jira, or add a Jira token in Settings."
const NOT_READ = "The app could not read Jira's answer. Try again, or make the issue in Jira."

/** All pages of a list. `readPage` gives the texts of an answer. */
async function allPages<T>(read: (texts: readonly string[]) => Page<T> | undefined, readPage: (startAt: number) => Promise<string[]>): Promise<T[]> {
  const all: T[] = []
  let startAt: number | undefined = 0
  for (let n = 0; startAt !== undefined; n++) {
    if (n === MAX_PAGES) throw new JiraError(TOO_LONG)
    const page = read(await readPage(startAt))
    if (!page) throw new JiraError(NOT_READ)
    all.push(...page.list)
    startAt = page.next
  }
  return all
}

/** No word of the user stands in it: the app looks at the titles itself. The first after the click come first. */
export const madeSinceJql = ({ key }: JiraProject, minutes: number): string => `project = "${key}" AND creator = currentUser() AND created >= "-${minutes}m" ORDER BY created ASC`

// --- With a token ---------------------------------------------------------------------------------------------

/** Text as Jira's API takes it, letter for letter: each empty line begins a paragraph, and any other break stays one. */
export const asDocument = (text: string): object => ({
  type: 'doc',
  version: 1,
  content: text
    .split(/\n[^\S\n]*\n/)
    .filter((p) => p !== '')
    .map((p) => ({ type: 'paragraph', content: p.split('\n').flatMap((line, i) => [...(i > 0 ? [{ type: 'hardBreak' }] : []), ...(line === '' ? [] : [{ type: 'text', text: line }])]) }))
})

function apiValue({ kind, isLong }: JiraField, value: string | string[]): unknown {
  if (Array.isArray(value)) return value.map((id) => ({ id }))
  if (kind === 'one' || kind === 'priority') return { id: value }
  return kind === 'number' ? Number(value) : isLong ? asDocument(value) : value
}
export const apiFields = ({ project, type, title, text, assignee, fields }: IssueContent): Record<string, unknown> => ({
  ...Object.fromEntries(fields.map(({ field, value }) => [field.id, apiValue(field, value)])),
  project: { key: project.key },
  issuetype: { id: type.id },
  summary: title,
  ...(text !== '' && { description: asDocument(text) }),
  assignee: { id: assignee }
})

export const tokenWay = (c: JiraCredentials, fetchImpl?: typeof fetch): IssueWay => ({
  via: 'api',
  who: `api ${c.site} ${c.email}`,
  types: ({ key }) => allPages(typesIn, async (startAt) => [JSON.stringify(await createMeta(c, key, undefined, startAt, fetchImpl))]),
  fields: ({ key }, typeId) => allPages(fieldsIn, async (startAt) => [JSON.stringify(await createMeta(c, key, typeId, startAt, fetchImpl))]),
  async account() {
    const { accountId } = await whoAmIAccount(c, fetchImpl)
    if (accountId === undefined) throw new JiraError('Jira does not say who you are. Make the issue in Jira.')
    return accountId
  },
  async create(content, known) {
    const answer = await createIssue(c, apiFields(content), fetchImpl)
    if (answer.is !== 'answered') return answer
    const read = readIssueAnswer({ isError: false, content: JSON.stringify(answer.json) }, { project: content.project, known })
    if (read.is === 'unsure') return { is: 'unsure', reason: "Jira's answer does not say which issue it made." }
    const status = read.is === 'made' ? await issueStatus(c, read.key, fetchImpl).catch(() => undefined) : undefined
    return { ...read, ...(status !== undefined && { status }) }
  },
  async madeSince(project, minutes) {
    const found = jiraHitsIn([JSON.stringify(await searchPage(c, madeSinceJql(project, minutes), MAX_FOUND, fetchImpl))], project.site)
    if (!found) throw new JiraError(NOT_READ)
    return found.hits.map((h) => h.issue)
  }
})

// --- Through Claude Code ----------------------------------------------------------------------------------------

export interface ConnectorDeps {
  runner: OneCallRunner
  settings(): Promise<Pick<Settings, 'watcherTools' | 'watcherModel'>>
  /** Every connector tool that a check was ever shown, the latest at the end. */
  knownTools(): Promise<string[]>
}

/** The tools of Atlassian's connector of December 2026. The one before it had others, and nothing here is known of them. */
export const issueTools = (server: string) => ({ read: `${server}executeRead`, me: `${server}atlassianUserInfo`, search: `${server}searchJiraIssuesUsingJql`, create: `${server}createJiraIssue` })

function connectorValue({ kind }: JiraField, value: string | string[]): unknown {
  if (Array.isArray(value)) return value.map((id) => ({ id }))
  return kind === 'one' ? { id: value } : kind === 'number' ? Number(value) : value
}
/** The one input that the call may have. The type and a priority go by their names, as the tool wants them; what else is chosen, by its id. */
export function connectorInput({ project, type, title, text, assignee, fields }: IssueContent): Record<string, unknown> {
  const priority = fields.find((f) => f.field.kind === 'priority')
  const name = priority?.field.options?.find((o) => o.id === priority.value)?.name
  const others = fields.filter((f) => f !== priority).map(({ field, value }) => ({ id: field.id, value: connectorValue(field, value) }))
  return {
    cloudId: project.site,
    projectKey: project.key,
    summary: title,
    issueType: type.name,
    ...(text !== '' && { description: text }),
    assignee: { id: assignee },
    ...(name !== undefined && { priority: name }),
    ...(others.length > 0 && { fields: others })
  }
}

/** As for an answer in Slack: it copies as exactly as the larger ones, for a fraction of the cost (docs/architecture/slack-replies.md). */
const COPIES = 'haiku'
const NOT_LOOKED_UP = 'The name of the operation is right as it stands: do not look it up.'
const NO_CONNECTOR = 'The app has not seen a Jira connector in your Claude Code that can create issues. Let the watcher check once, or add a Jira token in Settings.'
const CREATES = 'Create one issue in Jira for me. I filled it in in the Tallyho app and clicked "Create in Jira": I agree that it is created now.'

export function createConnectorWay(d: ConnectorDeps): { find(): Promise<{ way: IssueWay } | { reason: string }>; stop(): void } {
  /** Why nothing goes through this server until the app is started again: the guard does not hold here, or it cannot create. */
  const closed = new Map<string, string>()
  /** Claude Code did not take that model. */
  let hasNoCopier = false

  async function find(): Promise<{ way: IssueWay } | { reason: string }> {
    const problem = await d.runner.problem()
    if (problem !== undefined) return { reason: problem }
    const [{ watcherTools }, known] = await Promise.all([d.settings(), d.knownTools()])
    const seen = (server: string): number => known.indexOf(issueTools(server).read)
    const [server] = [...new Set(watcherTools.filter(isJiraSearch).map(serverOf))].filter((s) => seen(s) >= 0).sort((a, b) => seen(b) - seen(a))
    if (server === undefined) return { reason: NO_CONNECTOR }
    const reason = closed.get(server)
    return reason === undefined ? { way: wayOf(server) } : { reason }
  }

  function wayOf(server: string): IssueWay {
    const tools = issueTools(server)

    async function call(tool: string, input: Record<string, unknown>, errand: string, notes: string[] = []): Promise<OneCallEnd> {
      const isWriting = tool === tools.create
      const [{ watcherModel }, known] = await Promise.all([d.settings(), d.knownTools()])
      const model = hasNoCopier ? besideChecks(watcherModel) : COPIES
      const end = await d.runner.makeCall({
        call: { tool, input },
        errand,
        name: 'Jira',
        notes,
        // A run that reads looks for the tool that creates, which stands under a rule that denies it.
        shown: isWriting ? [] : [tools.create],
        // The tool that reads is not named in a run that may not use it.
        isAsPromised: (there) => there.includes(tools.create) && there.includes(tool),
        // No other connector creates it in its place, also where hooks are off.
        known: [...known, ...[...new Set(known.filter((t) => isToolOf('jira', t)).map(serverOf))].map((s) => issueTools(s).create)],
        ...(model !== undefined && { model })
      })
      if (end.unguarded !== undefined) closed.set(server, end.why)
      if (end.isOther) closed.set(server, 'Your Jira connector does not let the app create issues. Make the issue in Jira, or add a Jira token in Settings.')
      if (end.isModelRefused && model === COPIES) {
        hasNoCopier = true
        // Surely nothing was called. A call that only reads is made again at once, one that creates waits for another click.
        if (!isWriting) return call(tool, input, errand, notes)
      }
      return end
    }

    async function read(tool: string, input: Record<string, unknown>, errand: string, notes?: string[]): Promise<string[]> {
      const end = await call(tool, input, errand, notes).catch((e: unknown) => {
        throw new JiraError(e instanceof Error ? e.message : NOT_READ)
      })
      if (!end.answer) throw new JiraError(end.isOther ? closed.get(server)! : end.why)
      const texts = textsOf(end.answer.content)
      if (texts.some((t) => LEFT_IN_FILE.test(t.slice(0, 1000)) && !t.trimStart().startsWith('{'))) throw new JiraError(TOO_LONG)
      if (end.answer.isError) throw new JiraError(`The Jira connector answered: ${shorten(plainText(texts.join(' ')), 200)}`)
      return texts
    }
    const operation = (name: string, { site }: JiraProject, inputs: Record<string, unknown>, startAt: number): Promise<string[]> =>
      read(tools.read, { name, cloudId: site, inputs: { ...inputs, ...(startAt > 0 && { startAt }) } }, 'Read what Jira wants for a new issue. This only reads.', [NOT_LOOKED_UP])

    return {
      via: 'claude',
      who: server,
      types: (project) => allPages(typesIn, (startAt) => operation('listJiraProjectIssueTypesMetadata', project, { projectIdOrKey: project.key }, startAt)),
      fields: (project, typeId) => allPages(fieldsIn, (startAt) => operation('getJiraIssueTypeMetaWithFields', project, { projectIdOrKey: project.key, issueTypeId: typeId }, startAt)),
      async account() {
        const id = accountIn(await read(tools.me, {}, 'Read who I am in Jira. This only reads.'))
        if (id === undefined) throw new JiraError('Your Jira connector does not say who you are, so the issue would not be yours. Make it in Jira.')
        return id
      },
      async create(content, known) {
        let end: OneCallEnd
        try {
          end = await call(tools.create, connectorInput(content), CREATES)
        } catch (e) {
          // The runner rejects only when it started nothing.
          return { is: 'not-made', reason: e instanceof Error ? e.message : 'Claude Code could not be started. Try again.' }
        }
        if (end.isPastGuard) return { is: 'unsure', reason: end.why }
        if (end.isModelRefused) return { is: 'not-made', reason: `${end.why} Nothing went to Jira. Press it again.` }
        if (!end.isSent || end.isDenied) return { is: 'not-made', reason: end.isOther ? closed.get(server)! : end.why }
        const own = jiraKeysIn([content.title, content.text, ...content.fields.flatMap((f) => f.value)])
        const answer = end.answer ? readIssueAnswer(end.answer, { project: content.project, known: new Set([...known, ...own]) }) : undefined
        if (answer === undefined || answer.is === 'unsure') return { is: 'unsure', reason: end.answer ? "The connector's answer does not say which issue it made." : end.why }
        return answer
      },
      async madeSince(project, minutes) {
        const input = { cloudId: project.site, jql: madeSinceJql(project, minutes), fields: [...JIRA_HIT_FIELDS], maxResults: MAX_FOUND }
        const found = jiraHitsIn(await read(tools.search, input, 'Look for issues in Jira that I have just made. This only reads.'), project.site)
        if (!found) throw new JiraError(NOT_READ)
        return found.hits.map((h) => h.issue)
      }
    }
  }
  return { find, stop: () => d.runner.stop() }
}

/** What stood on the screen, evened out once (`evenText`), for the ticket, the call and the look afterwards alike. */
export const contentOf = (r: NewIssueRequest, type: JiraIssueType, fields: readonly JiraField[], assignee: string): IssueContent => ({
  project: { site: r.project.site, key: r.project.key },
  type,
  title: issueTitle(r.title),
  text: issueText(r.description),
  assignee,
  fields: fields.flatMap((field) => {
    const typed = r.values[field.id]
    const value = Array.isArray(typed) ? [...typed] : field.kind === 'text' ? (field.isLong ? issueText(typed ?? '') : issueTitle(typed ?? '')) : (typed ?? '').trim()
    return value.length === 0 ? [] : [{ field, value }]
  })
})
