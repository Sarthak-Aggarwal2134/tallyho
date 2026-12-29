// A new issue in Jira, on the user's click and never otherwise: which projects there are and what Jira wants, then one call, with the
// ticket on disk before it, so that whatever ends the app then, the next start knows that Jira may have made it. Nothing is ever
// created a second time by itself; the app only looks.
import type { JiraCredentials } from '@shared/jira'
import { issueProblem, type JiraForm, type JiraFormResult, type JiraNewWay, type JiraProject, type JiraTypesResult, type NewIssueMark, type NewIssueRequest, type NewIssueResult } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import type { MakeTicket } from '../store/newTicket'
import type { TicketStore } from '../store/ticketStore'
import { takeNewIssue, type ApplyHooks } from './applySync'
import { formOf } from './issueForm'
import { DOUBT_MS, type IssueStore } from './issueStore'
import { contentOf, tokenWay, type IssueEnd, type IssueWay } from './issueWays'
import { JiraError } from './jiraCloud'
import { issueOf, OFFLINE } from './jiraMoves'
import { asking, knownKeys, newOnes, notThere, withMaybe } from './newIssue'
import { MAX_TRIES } from './recentChange'

export interface NewIssueService {
  /** Whether an issue can be made from here, how, and in which projects. Starts nothing, and asks Jira nothing. */
  way(): Promise<JiraNewWay>
  /** `again`: what is kept from today does not count. */
  types(project: JiraProject, again: boolean): Promise<JiraTypesResult>
  form(project: JiraProject, typeId: string, again: boolean): Promise<JiraFormResult>
  /** Only the window's click calls this (tests/newTicketCallers.test.ts). `madeFor`: the id of the ticket that it is made for (issueFor.ts). */
  createIssue(r: NewIssueRequest, madeFor?: string): Promise<NewIssueResult>
  /** Looks in Jira whether the issue is there, for a ticket of which nobody knows it. Creates nothing. */
  look(ticketId: string): Promise<NewIssueResult>
  /** The same at the start of the app, three times at most for one ticket. Never rejects. */
  lookOpen(): Promise<void>
  /** The user says that it is this one, of those that the ticket names. */
  take(ticketId: string, key: string): Promise<NewIssueResult>
  /** The user says that it is not in Jira, or that it is none of those. */
  notThere(ticketId: string): Promise<NewIssueResult>
  /** A ticket whose issue is on its way: the window is not to hear of it before that is over. */
  isMaking(ticketId: string): boolean
  isCreating(): boolean
  stop(): void
}

export interface NewIssuesDeps {
  store: Pick<TicketStore, 'listAll' | 'get' | 'update' | 'upsert' | 'remove'>
  makeTicket: MakeTicket
  kept: IssueStore
  credentials(): Promise<JiraCredentials | null>
  connector: { find(): Promise<{ way: IssueWay } | { reason: string }>; stop(): void }
  hooks: ApplyHooks
  isOnline(): boolean
  now(): number
  /** Jira's search finds an issue some moments after it was made. */
  settleMs?: number
  fetchImpl?: typeof fetch
}

type Refused = { ok: false; reason: string }
const refused = (reason: string): Refused => ({ ok: false, reason })
const NO_PROJECT = 'The app learns your Jira projects from your tickets, and there is none from Jira yet.'
export const CREATING = 'Another issue is still on its way to Jira.'
export const MAY_BE_THERE = 'Jira may have made it.'
const CHANGED = 'What Jira wants may have changed. Press "Read again" and look at the fields.'
const GONE = 'This ticket does not wait for an issue any more.'

/** Only what was written for the user. */
const reasonOf = (e: unknown, otherwise: string): string => (e instanceof JiraError ? e.message : otherwise)
const askAbout = (keys: readonly string[]): string => (keys.length === 1 ? `${keys[0]} has this title, but was made before you pressed the button.` : `Jira has more than one that it may be: ${keys.join(', ')}.`)
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`)

/** The projects of the user's tickets, that with the most first. */
export function projectsOf(tickets: readonly Ticket[]): JiraProject[] {
  const found = new Map<string, { project: JiraProject; count: number }>()
  for (const t of tickets) {
    const issue = issueOf(t)
    if (!issue) continue
    const project = { site: issue.site, key: issue.key.slice(0, issue.key.lastIndexOf('-')) }
    const id = `${project.site} ${project.key}`
    found.set(id, { project, count: (found.get(id)?.count ?? 0) + 1 })
  }
  return [...found.values()].sort((a, b) => b.count - a.count || (a.project.key < b.project.key ? -1 : 1)).map((x) => x.project)
}

/** Which one it is only the user can say. `reason`: whole sentences. */
interface Asks {
  is: 'asks'
  keys: string[]
  reason: string
}

export function createNewIssues(d: NewIssuesDeps): NewIssueService {
  const making = new Set<string>()
  let isCreating = false
  /** Looks that are under way, by ticket. */
  const looking = new Map<string, Promise<NewIssueResult>>()
  /** What is being read, by what it is. */
  const reading = new Map<string, Promise<unknown>>()
  let isStopped = false

  /** With a token it is always the token, as for a change of status. */
  async function find(): Promise<{ ok: true; way: IssueWay; projects: JiraProject[] } | Refused> {
    const [credentials, tickets] = await Promise.all([d.credentials(), d.store.listAll()])
    const all = projectsOf(tickets)
    if (credentials) {
      const site = new URL(credentials.site).hostname
      const projects = all.filter((p) => p.site === site)
      return projects.length === 0 ? refused(NO_PROJECT) : { ok: true, way: tokenWay(credentials, d.fetchImpl), projects }
    }
    const found = await d.connector.find()
    if ('reason' in found) return refused(found.reason)
    return all.length === 0 ? refused(NO_PROJECT) : { ok: true, way: found.way, projects: all }
  }
  /** Of a project of the user's own tickets, whatever the window names. */
  async function wayTo({ site, key }: JiraProject): Promise<{ ok: true; way: IssueWay; project: JiraProject } | Refused> {
    const found = await find()
    if (!found.ok) return found
    const project = found.projects.find((p) => p.site === site && p.key === key)
    if (!project) return refused('None of your Jira tickets is of this project any more.')
    return d.isOnline() ? { ok: true, way: found.way, project } : refused(OFFLINE)
  }

  /** Asked for twice at once, it is read once. */
  function once<T>(what: string, read: () => Promise<T>): Promise<T> {
    const running = reading.get(what) as Promise<T> | undefined
    if (running) return running
    const mine = read().finally(() => reading.delete(what))
    reading.set(what, mine)
    return mine
  }
  const typesOf = async (way: IssueWay, p: JiraProject, again: boolean): Promise<Extract<JiraTypesResult, { ok: true }>> => {
    const kept = again ? await d.kept.dropTypes(way.who, p) : await d.kept.types(way.who, p)
    if (kept) return { ok: true, ...kept }
    return once(`types ${way.who} ${p.site} ${p.key}`, async () => {
      const types = await way.types(p)
      if (types.length === 0) throw new JiraError('Jira names no type of issue that you could make in this project.')
      const readAt = d.now()
      await d.kept.keepTypes(way.who, p, types, readAt)
      return { ok: true, types, readAt }
    })
  }
  const accountOf = async (way: IssueWay, site: string, again: boolean): Promise<string> =>
    (again ? await d.kept.dropAccount(way.who, site) : await d.kept.account(way.who, site)) ??
    once(`account ${way.who} ${site}`, async () => {
      const id = await way.account()
      await d.kept.keepAccount(way.who, site, id, d.now())
      return id
    })
  const formFor = async (way: IssueWay, p: JiraProject, typeId: string, again: boolean): Promise<JiraForm> => {
    const kept = again ? await d.kept.dropForm(way.who, p, typeId) : await d.kept.form(way.who, p, typeId)
    if (kept) return kept
    return once(`form ${way.who} ${p.site} ${p.key} ${typeId}`, async () => {
      const [, found] = await Promise.all([typesOf(way, p, false), way.fields(p, typeId)])
      // Asked once more: "Read again" reads them at the same time, and what was kept before may have another name for the type.
      const { types } = await typesOf(way, p, false)
      const type = types.find((t) => t.id === typeId)
      if (!type) throw new JiraError('Jira does not have this type in the project any more. Press "Read again".')
      const form = formOf(type, found, d.now())
      await d.kept.keepForm(way.who, p, form)
      return form
    })
  }

  const tell = (t: Ticket): Ticket => {
    d.hooks.onTicketChanged?.(t)
    return t
  }

  const minutesSince = ({ at }: NewIssueMark): number => Math.ceil(Math.max(0, d.now() - at) / 60_000) + 3

  /** What the app reads in Jira of an issue that it does not know to be there. `mark`: what was asked for. */
  async function lookOnce(ticketId: string, mark: NewIssueMark): Promise<NewIssueResult> {
    const { site, key } = mark
    const waits = async (reason: string): Promise<NewIssueResult> => {
      const ticket = await d.store.get(ticketId)
      return ticket ? { ok: false, reason, ticket } : refused(reason)
    }
    const to = await wayTo({ site, key })
    if (!to.ok) return waits(to.reason)
    const { keys, sure } = newOnes(mark, await to.way.madeSince(to.project, minutesSince(mark)))
    if (sure) {
      const ticket = await takeIt(ticketId, sure, mark)
      return ticket ? { ok: true, ticket } : waits(`It is ${sure.key}, and you have a ticket ${sure.key} already.`)
    }
    if (keys.length === 0) return waits('The app has looked in Jira and does not find it. Its search can lag behind.')
    const ticket = await d.store.update(ticketId, (cur) => withMaybe(cur, keys))
    return { ok: false, reason: askAbout(keys), ticket: tell(ticket) }
  }
  function look(ticketId: string): Promise<NewIssueResult> {
    const running = looking.get(ticketId)
    if (running) return running
    const mine = (async (): Promise<NewIssueResult> => {
      const ticket = await d.store.get(ticketId)
      if (!ticket?.jiraNew || ticket.jiraNew.failed !== undefined) return refused(GONE)
      return lookOnce(ticketId, ticket.jiraNew).catch((e: unknown) => ({ ok: false, reason: reasonOf(e, 'The app could not look in Jira. Try again.'), ticket }))
    })()
      .catch(() => refused('The app could not look in Jira. Try again.'))
      .finally(() => looking.delete(ticketId))
    looking.set(ticketId, mine)
    return mine
  }
  /** One look that the app makes by itself, counted before it begins. */
  async function lookByItself(ticketId: string): Promise<NewIssueResult | undefined> {
    const counted = await d.store.update(ticketId, (cur) => (cur.jiraNew ? { ...cur, jiraNew: { ...cur.jiraNew, tries: (cur.jiraNew.tries ?? 0) + 1 } } : cur))
    return counted.jiraNew?.isOpen ? look(ticketId) : undefined
  }

  /** The ticket is this issue, and so nobody has to look for one with that title any more. */
  async function takeIt(ticketId: string, issue: { key: string; status?: string; title?: string }, mark: NewIssueMark): Promise<Ticket | undefined> {
    const taken = await takeNewIssue(d.store, ticketId, issue, d.hooks)
    if (taken) await d.kept.dropDoubt(mark, mark.title)
    return taken
  }

  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, d.settleMs ?? 3000))

  /**
   * A refusal that only the connector's hint tells of. Its tool says that an issue can be there though something beside it failed, and
   * whoever is told "not taken" presses again. So Jira is asked first.
   */
  async function sureOf(said: Extract<IssueEnd, { is: 'refused' }>, way: IssueWay, mark: NewIssueMark): Promise<IssueEnd | Asks> {
    if (isStopped) return { is: 'unsure', reason: said.said }
    await settle()
    const found = await way.madeSince(mark, minutesSince(mark)).catch(() => undefined)
    if (!found) return { is: 'unsure', reason: said.said }
    const { keys, sure } = newOnes(mark, found)
    return sure ? { is: 'made', key: sure.key, status: sure.status } : keys.length === 0 ? said : { is: 'asks', keys, reason: [MAY_BE_THERE, sentence(said.said), askAbout(keys)].join(' ') }
  }

  /**
   * After such a refusal Jira's search can have been too slow to know the issue. So before another one is made with that title, the app
   * looks for one that was made since the first press. Undefined when there is none: then it can be made.
   */
  async function lookFirst(way: IssueWay, mark: NewIssueMark): Promise<IssueEnd | Asks | undefined> {
    const doubt = await d.kept.doubt(mark, mark.title)
    if (!doubt) return undefined
    const since: NewIssueMark = { ...mark, ...doubt }
    try {
      const { keys } = newOnes(since, await way.madeSince(mark, minutesSince(since)))
      return keys.length === 0 ? undefined : { is: 'asks', keys, reason: `Jira has ${keys.join(', ')} with this title since you pressed the button before, so the app made no other one.` }
    } catch (e) {
      const why = reasonOf(e, 'Try again.')
      // What the press before may have made nobody has seen yet.
      return isStopped ? { is: 'unsure', reason: why } : { is: 'not-made', reason: `The app could not look in Jira whether this one is there already, so it made none. ${why}` }
    }
  }

  async function createOnce(r: NewIssueRequest, madeFor: string | undefined): Promise<NewIssueResult> {
    const to = await wayTo(r.project)
    if (!to.ok) return to
    const { way, project } = to
    const [types, form, account] = await Promise.all([d.kept.types(way.who, project), d.kept.form(way.who, project, r.typeId), d.kept.account(way.who, project.site)])
    const type = types?.types.find((t) => t.id === r.typeId)
    // What was filled in is what was shown, and what Jira named the last time it was asked, or nothing goes.
    if (!form || form.readAt !== r.readAt || type === undefined || type.name !== form.type.name || account === undefined || Object.keys(r.values).some((id) => !form.fields.some((f) => f.id === id))) return refused(CHANGED)
    const problem = issueProblem(r, form, way.via)
    if (problem !== undefined) return refused(problem)
    const content = contentOf({ ...r, project }, form.type, form.fields, account)
    const before = await d.store.listAll()
    const same = before.find((t) => t.jiraNew?.isOpen && !t.done && t.jiraNew.site === project.site && t.jiraNew.key === project.key && t.jiraNew.title === content.title)
    if (same) return { ...refused(`${MAY_BE_THERE} ${same.key} waits for an issue with this title: say there first whether it is in Jira.`), ticket: same }

    const known = knownKeys(before, project)
    const mark: NewIssueMark = { ...project, title: content.title, at: d.now(), isOpen: true, ...(known.length > 0 && { others: known }), ...(madeFor !== undefined && { for: madeFor }) }
    let ticket: Ticket
    try {
      ticket = await d.makeTicket({ title: content.title, ...(content.text !== '' && { description: content.text }), ...(r.todo && { todo: true }) }, { jiraNew: mark }, (made) => making.add(made.id))
    } catch {
      return refused('The app could not save the ticket, so nothing went to Jira.')
    }
    const { id } = ticket
    try {
      const said = (await lookFirst(way, mark)) ?? (await way.create(content, new Set(known)))
      const end = said.is === 'refused' && said.isHintAlone ? await sureOf(said, way, mark) : said
      switch (end.is) {
        case 'refused':
        case 'not-made': {
          const isDoubtful = end.is === 'refused' && end.isHintAlone === true
          const doubt = await d.kept.doubt(project, content.title)
          if (isDoubtful) await d.kept.keepDoubt(project, content.title, doubt ?? { at: mark.at, others: known }, d.now())
          if (isStopped) {
            // The dialog has gone with the app, so what was typed is nowhere but in the ticket.
            making.delete(id)
            // Also when nothing went this time, the try before may have made it.
            const mayBeThere = isDoubtful || doubt !== undefined
            const failed = end.is === 'refused' ? `Jira did not take it: ${sentence(end.said)}` : 'The app was closed before anything went there.'
            const left = mayBeThere ? ticket : await d.store.update(id, (cur) => ({ ...cur, jiraNew: { ...project, title: mark.title, at: mark.at, failed } }))
            return { ...refused(mayBeThere ? MAY_BE_THERE : failed), ticket: tell(left) }
          }
          // Nothing of it is left. A ticket that cannot be taken away is one of the user's own.
          const isGone = await d.store.remove(id, (t) => t.jiraNew !== undefined && t.updatedAt === ticket.updatedAt).catch(() => false)
          making.delete(id)
          if (!isGone) tell(await d.store.update(id, (cur) => ({ ...cur, jiraNew: undefined })))
          if (end.is === 'not-made') return refused(end.reason)
          const reason = `Jira did not take it: ${sentence(end.said)}`
          return isDoubtful ? { ...refused(`${reason} An issue can be there all the same: if you press again, the app looks in Jira first.`), looksUntil: d.now() + DOUBT_MS } : refused(reason)
        }
        case 'made': {
          making.delete(id)
          const taken = await takeIt(id, end, mark).catch(() => undefined)
          if (taken) return { ok: true, ticket: taken }
          // It could not be saved, or there is a ticket with this key from another site: the ticket asks about it.
          return { ...refused(`Jira has made ${end.key}, and the app could not make this ticket ${end.key}.`), ticket: tell(await d.store.update(id, (cur) => withMaybe(cur, [end.key]))) }
        }
        case 'asks': {
          making.delete(id)
          return { ...refused(end.reason), ticket: tell(await d.store.update(id, (cur) => asking(cur, end.keys))) }
        }
        case 'unsure': {
          if (!isStopped) await settle()
          making.delete(id)
          const looked = isStopped ? undefined : await lookByItself(id)
          if (looked?.ok) return looked
          const now = tell((await d.store.get(id)) ?? ticket)
          return { ok: false, reason: [MAY_BE_THERE, sentence(end.reason), ...(looked ? [looked.reason] : [])].join(' '), ticket: now }
        }
      }
    } catch {
      // Of what broke here nobody knows how far it came: the mark stands, and says so.
      making.delete(id)
      const now = await d.store.get(id).catch(() => undefined)
      return { ...refused(`${MAY_BE_THERE} Look there.`), ticket: tell(now ?? ticket) }
    }
  }

  return {
    way: () =>
      find().then(
        (f) => (f.ok ? { ok: true, via: f.way.via, projects: f.projects } : f),
        () => refused('The app could not look up how to reach Jira. Try again.')
      ),

    types: (project, again) =>
      wayTo(project)
        .then((to): JiraTypesResult | Promise<JiraTypesResult> => (to.ok ? typesOf(to.way, to.project, again) : to))
        .catch((e: unknown) => refused(reasonOf(e, 'The app could not read the types. Try again.'))),

    form: (project, typeId, again) =>
      wayTo(project)
        .then(async (to): Promise<JiraFormResult> => {
          if (!to.ok) return to
          // Without the account the issue could not be made the user's.
          const [form] = await Promise.all([formFor(to.way, to.project, typeId, again), accountOf(to.way, to.project.site, again)])
          return { ok: true, form }
        })
        .catch((e: unknown) => refused(reasonOf(e, 'The app could not read what Jira wants. Try again.'))),

    async createIssue(r, madeFor) {
      if (isCreating) return refused(CREATING)
      isCreating = true
      try {
        // A copy: what goes out is what was there at the click.
        return await createOnce(structuredClone(r), madeFor)
      } catch {
        return refused('Nothing went to Jira. Try again.')
      } finally {
        isCreating = false
      }
    },

    look,

    async lookOpen() {
      const open = (await d.store.listAll().catch(() => [])).filter((t) => t.jiraNew?.isOpen && !t.done && t.mergedInto === undefined && !making.has(t.id))
      for (const t of open) if (!isStopped && (t.jiraNew?.tries ?? 0) < MAX_TRIES) await lookByItself(t.id).catch(() => undefined)
    },

    async take(ticketId, key) {
      const ticket = await d.store.get(ticketId)
      if (!ticket?.jiraNew?.maybe?.includes(key)) return refused(GONE)
      const taken = await takeIt(ticketId, { key }, ticket.jiraNew).catch(() => undefined)
      return taken ? { ok: true, ticket: taken } : { ...refused(`You have a ticket ${key} already.`), ticket }
    },

    async notThere(ticketId) {
      if (looking.has(ticketId)) return refused('The app is just looking in Jira.')
      const { jiraNew: mark } = (await d.store.get(ticketId)) ?? {}
      const doubt = mark && (await d.kept.doubt(mark, mark.title))
      const ticket = tell(await d.store.update(ticketId, (cur) => notThere(cur, d.now())))
      // The next press does not ask about those again.
      if (doubt) await d.kept.keepDoubt(mark, mark.title, { ...doubt, others: [...doubt.others, ...(mark.maybe ?? [])] }, d.now())
      return { ok: true, ticket }
    },

    isMaking: (ticketId) => making.has(ticketId),
    isCreating: () => isCreating,
    stop() {
      isStopped = true
      d.connector.stop()
    }
  }
}
