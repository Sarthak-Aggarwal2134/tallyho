// What stands in "New ticket", and what became of it. Kept here and not in the dialog: an issue in Jira takes some seconds, and whoever
// closes the dialog meanwhile finds everything in it again when Jira did not take it.
import { create } from 'zustand'
import { issueProblem, issueTitle, issueTitleProblem, noteProblem, type JiraForm, type JiraIssueType, type JiraNewWay, type JiraProject, type JiraValues, type NewIssueRequest, type Where } from '@shared/newTicket'
import type { ReplyWay } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { useUi } from '../store'
import { moveTicket } from './moveTicket'

type Read<T> = { is: 'reading' } | { is: 'failed'; reason: string } | ({ is: 'read' } & T)

/** The places where a new one is made, and the sessions that are there already (SessionPicker.tsx). */
export type Way = Where | 'session'

export interface NewTicketState {
  where: Way
  title: string
  key: string
  description: string
  /** Where it goes once it is made: a folder of the user's own, or an epic of the list. Jira hears nothing of it. */
  folder: { id: string; name: string } | null
  /** For Jira and for Slack: only here it is a button of its own. */
  todo: Record<'jira' | 'slack', boolean>
  /** Null until main was asked. */
  ways: { jira: JiraNewWay | null; slack: ReplyWay | null }
  project: JiraProject | null
  /** By project. */
  typeId: Record<string, string>
  types: Record<string, Read<{ types: JiraIssueType[] }>>
  /** By project and type. */
  forms: Record<string, Read<{ form: JiraForm }>>
  /** By project: what was chosen for a field stays when the type is another one. */
  values: Record<string, JiraValues>
  /** By project and title: until when the app looks in Jira first, before it makes one with that title. Also once the dialog is closed. */
  looksUntil: Record<string, number>
  /** On its way now. `at`: since when. */
  going: { where: Where; at: number } | null
  /** Why the last one was not made. */
  said: string | null
}

const LAST = 'td.newIssue'
interface Last {
  project?: JiraProject
  typeId: Record<string, string>
  values: Record<string, JiraValues>
}
/** What was chosen the last time, for each project and type. It is only offered: main and the form say what is still there. */
function lastChoice(): Last {
  try {
    const { project, typeId = {}, values = {} } = JSON.parse(localStorage.getItem(LAST) ?? '{}') as Partial<Last>
    return { ...(typeof project?.site === 'string' && typeof project.key === 'string' && { project }), typeId, values }
  } catch {
    return { typeId: {}, values: {} }
  }
}
export function keepChoice(r: NewIssueRequest): void {
  const last = lastChoice()
  const [p, f] = [projectId(r.project), formId(r.project, r.typeId)]
  try {
    localStorage.setItem(LAST, JSON.stringify({ project: r.project, typeId: { ...last.typeId, [p]: r.typeId }, values: { ...last.values, [f]: r.values } }))
  } catch {
    // Without storage it is chosen anew.
  }
}

const EMPTY: Omit<NewTicketState, 'ways' | 'types' | 'forms' | 'looksUntil'> = { where: 'here', title: '', key: '', description: '', folder: null, todo: { jira: false, slack: true }, project: null, typeId: {}, values: {}, going: null, said: null }
export const emptyForm = (): NewTicketState => ({ ...EMPTY, ways: { jira: null, slack: null }, types: {}, forms: {}, looksUntil: {} })

export const projectId = ({ site, key }: JiraProject): string => `${site} ${key}`
const formId = (p: JiraProject, typeId: string): string => `${projectId(p)} ${typeId}`

// --- What it is about now ---------------------------------------------------------------------------------------

export interface JiraNow {
  types: NewTicketState['types'][string] | undefined
  typeId: string | undefined
  form: NewTicketState['forms'][string] | undefined
  /**
   * What stands on the screen, and so all that can go out: only once the types are read, this one among them, and its fields too. The
   * dialog shows no field without it.
   */
  shown: JiraForm | undefined
  isReading: boolean
  values: JiraValues
}
export function jiraNow(s: NewTicketState): JiraNow {
  const types = s.project ? s.types[projectId(s.project)] : undefined
  const chosen = s.project ? s.typeId[projectId(s.project)] : undefined
  const typeId = types?.is === 'read' ? (types.types.find((t) => t.id === chosen)?.id ?? types.types[0]?.id) : chosen
  const form = s.project && typeId !== undefined ? s.forms[formId(s.project, typeId)] : undefined
  const isIts = types?.is === 'read' && form?.is === 'read' && types.types.some((t) => t.id === form.form.type.id && t.name === form.form.type.name)
  return {
    types,
    typeId,
    form,
    shown: isIts ? form.form : undefined,
    isReading: types?.is === 'reading' || form?.is === 'reading',
    values: s.project ? (s.values[projectId(s.project)] ?? {}) : {}
  }
}

/** What would go to Jira, exactly as it stands in the dialog. Undefined while the fields are not there. */
export function issueRequest(s: NewTicketState): { r: NewIssueRequest; form: JiraForm } | undefined {
  const { shown, values } = jiraNow(s)
  if (!s.project || !shown) return undefined
  const its = Object.fromEntries(shown.fields.flatMap((f) => (values[f.id] === undefined ? [] : [[f.id, values[f.id]!] as const])))
  return { form: shown, r: { project: s.project, typeId: shown.type.id, readAt: shown.readAt, title: s.title, description: s.description, values: its, todo: s.todo.jira } }
}

export const doubtId = (p: JiraProject, title: string): string => `${projectId(p)} ${issueTitle(title)}`
/** Jira's last refusal of one with this title was not sure, so the app looks there first. */
export const looksFirst = (s: NewTicketState): boolean => s.where === 'jira' && s.project !== null && (s.looksUntil[doubtId(s.project, s.title)] ?? 0) > Date.now()

/** Why the button does nothing yet; undefined when it can be pressed. Empty when that is said elsewhere. */
export function newTicketProblem(s: NewTicketState): string | undefined {
  // Nothing is made anew: a press on a session does all of it.
  if (s.where === 'session') return ''
  if (s.where === 'here') return s.title.trim() === '' ? '' : undefined
  if (s.where === 'slack') return s.ways.slack?.ok ? noteProblem(s.title, s.description) : ''
  if (!s.ways.jira?.ok) return ''
  const it = issueRequest(s)
  if (it) return issueProblem(it.r, it.form, s.ways.jira.via)
  // The title is the first thing that is missing.
  return issueTitleProblem(s.title) ?? (jiraNow(s).isReading ? 'What Jira wants is still being read.' : 'What Jira wants was not read. Press "Read again".')
}

// --- What is read -----------------------------------------------------------------------------------------------

const failed = (err: unknown): { ok: false; reason: string } => ({ ok: false, reason: errorMessage(err) })
/** What main answers, or why it did not. */
const ask = <T,>(call: (api: ReturnType<typeof getApi>['newTicket']) => Promise<T>): Promise<T | { ok: false; reason: string }> =>
  Promise.resolve()
    .then(() => call(getApi().newTicket))
    .catch(failed)

/** What stands in the fields of a type: what is chosen there already, else what was the last time. What Jira does not have any more goes. */
function offered(s: NewTicketState, project: JiraProject, form: JiraForm): NewTicketState['values'] {
  const last = lastChoice().values[formId(project, form.type.id)] ?? {}
  const now = s.values[projectId(project)] ?? {}
  const next = form.fields.map((f): [string, string | string[]] => {
    const ids = new Set(f.options?.map((o) => o.id))
    const good = (v: string | string[] | undefined): string | string[] | undefined => {
      if (f.options === undefined) return typeof v === 'string' ? v : undefined
      if (f.kind === 'many') return Array.isArray(v) ? v.filter((x) => ids.has(x)) : undefined
      return typeof v === 'string' && ids.has(v) ? v : undefined
    }
    return [f.id, good(now[f.id]) ?? good(last[f.id]) ?? (f.kind === 'many' ? [] : '')]
  })
  return { ...s.values, [projectId(project)]: { ...now, ...Object.fromEntries(next) } }
}

// --- One form ---------------------------------------------------------------------------------------------------

/** What stands in one dialog, with what is read for it: "New ticket" has one, and each ticket for which an issue is made (jiraFlow.ts). */
export type TicketForm = ReturnType<typeof createTicketForm>
export function createTicketForm(first: () => NewTicketState) {
  const use = create<NewTicketState>(first)
  const { setState: set, getState: get } = use

  async function readForm(project: JiraProject, typeId: string, again = false): Promise<void> {
    const id = formId(project, typeId)
    const before = get().forms[id]
    if (before?.is === 'reading') return
    if (before?.is === 'read' && !again) return set((s) => ({ values: offered(s, project, before.form) }))
    set((s) => ({ forms: { ...s.forms, [id]: { is: 'reading' } } }))
    const r = await ask((api) => api.issueForm(project, typeId, again))
    if (!r.ok) return set((s) => ({ forms: { ...s.forms, [id]: { is: 'failed', reason: r.reason } } }))
    set((s) => ({ forms: { ...s.forms, [id]: { is: 'read', form: r.form } }, values: offered(s, project, r.form) }))
  }

  /** The types, and with them the fields of the one that is chosen, or was the last time. */
  async function readProject(project: JiraProject, again = false): Promise<void> {
    const id = projectId(project)
    const before = get().types[id]
    const readChosen = (): void => {
      const { typeId } = jiraNow(get())
      if (typeId !== undefined && get().project && projectId(get().project!) === id) void readForm(project, typeId, again)
    }
    const last = get().typeId[id] ?? lastChoice().typeId[id]
    if (last !== undefined) set((s) => ({ typeId: { ...s.typeId, [id]: last } }))
    if (before?.is === 'reading') return
    if (before?.is === 'read' && !again) return readChosen()
    set((s) => ({ types: { ...s.types, [id]: { is: 'reading' } } }))
    // Both at once: the second one takes a run of its own.
    if (last !== undefined) void readForm(project, last, again)
    const r = await ask((api) => api.issueTypes(project, again))
    set((s) => ({ types: { ...s.types, [id]: r.ok ? { is: 'read', types: r.types } : { is: 'failed', reason: r.reason } } }))
    // Read once: a run costs money, and one that failed says so.
    if (jiraNow(get()).typeId !== last) readChosen()
  }

  const write = (next: Partial<Pick<NewTicketState, 'title' | 'key' | 'description'>>): void => set({ ...next, said: null })

  function pickProject(project: JiraProject): void {
    set({ project, said: null })
    void readProject(project)
  }
  function pickType(typeId: string): void {
    const { project } = get()
    if (!project) return
    set((s) => ({ typeId: { ...s.typeId, [projectId(project)]: typeId }, said: null }))
    void readForm(project, typeId)
  }
  function setValue(fieldId: string, value: string | string[]): void {
    const { project } = get()
    if (project) set((s) => ({ values: { ...s.values, [projectId(project)]: { ...s.values[projectId(project)], [fieldId]: value } }, said: null }))
  }
  /** Reads anew what was kept from today, or what could not be read. */
  function readAgain(): void {
    const { project } = get()
    if (project) void readProject(project, true)
  }

  return { use, set, get, write, pickProject, pickType, setValue, readAgain }
}

// --- "New ticket" -----------------------------------------------------------------------------------------------

export const newTicketForm = createTicketForm(emptyForm)
export const { use: useNewTicket, write, pickProject, readAgain } = newTicketForm
const { set, get } = newTicketForm

/** The dialog that is there now: what it does with a ticket that is made, or in doubt. */
let shown: ((ticket: Ticket) => void) | null = null
/** Jira or Slack did not take it while the dialog was closed: the next one opens with it. */
let isKept = false
/** For tests: as after a start of the app. */
export function resetNewTicket(): void {
  shown = null
  isKept = false
  set(emptyForm(), true)
}

const listeners = new Set<(text: string, isError: boolean) => void>()
/** What became of one whose dialog is closed: for the window to say. */
export const tellNews = (text: string, isError: boolean): void => listeners.forEach((cb) => cb(text, isError))
export function onNewTicketNews(cb: (text: string, isError: boolean) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

async function askWays(): Promise<void> {
  const [jira, slack] = await Promise.all([ask((api) => api.issueWay()), ask((api) => api.noteWay())])
  set({ ways: { jira, slack } })
}

// --- What the user does in it -----------------------------------------------------------------------------------

/** A session that was taken over is a ticket of its own now: it goes into the folder too, and the dialog that is there shows it. */
export async function showTicket(ticket: Ticket): Promise<void> {
  const { folder } = get()
  if (folder) await intoFolder(ticket, folder)
  shown?.(ticket)
}

/** The ticket is made, whatever becomes of this. */
async function intoFolder(ticket: Ticket, folder: NonNullable<NewTicketState['folder']>): Promise<void> {
  const problem = await moveTicket(ticket.id, { folder: folder.id })
  if (problem !== undefined) tellNews(`${ticket.key} was created, but it is not in ${folder.name}: ${problem}`, true)
}

/** The dialog is there. Without anything left in it from before it begins empty, and only here. `folder`: where it was opened from. */
export function openNewTicket(onMade: (ticket: Ticket) => void, folder: NewTicketState['folder'] = null): void {
  shown = onMade
  if (!isKept && !get().going) set(EMPTY)
  if (folder && !get().going) set({ folder })
  isKept = false
  void askWays()
}
export function closeNewTicket(): void {
  shown = null
  if (!get().going) set(EMPTY)
}

export const leaveFolder = (): void => set({ folder: null })
export const setTodoToo = (where: 'jira' | 'slack', on: boolean): void => set((s) => ({ todo: { ...s.todo, [where]: on } }))

export function pickWhere(where: Way): void {
  if (get().going) return
  set({ where, said: null })
  const { jira } = get().ways
  if (where === 'jira' && jira?.ok) {
    const last = lastChoice().project
    const project = get().project ?? jira.projects.find((p) => last && projectId(p) === projectId(last)) ?? jira.projects[0]
    if (project) pickProject(project)
  }
  // What the button says depends on what the connector can do, and that is asked for before anybody presses it.
  if (where === 'slack') {
    void ask((api) => api.prepareNote()).then(async (r) => {
      // Not now, or not at all? The click asks for the same again, so what may be gone by then holds nothing back.
      const slack = r.ok ? r : await ask((api) => api.noteWay())
      set((s) => ({ ways: { ...s.ways, slack }, ...(!r.ok && slack.ok && s.where === 'slack' && !s.going && { said: r.reason }) }))
    })
  }
}
/** `ticket`: made, or in doubt, and then its page says so. `reason`: nothing was made. */
type End = { ticket: Ticket; news: string; isError?: true } | { reason: string; ways?: Partial<NewTicketState['ways']> }

async function makeOnlyHere(s: NewTicketState, todo: boolean): Promise<End> {
  const ticket = await getApi().tickets.create({
    title: s.title.trim(),
    ...(s.key.trim() !== '' && { key: s.key.trim() }),
    ...(s.description.trim() !== '' && { description: s.description.trim() }),
    ...(todo && { todo: true })
  })
  return { ticket, news: `${ticket.key} was created.` }
}
async function makeInJira(s: NewTicketState): Promise<End> {
  const it = issueRequest(s)
  if (!it) return { reason: 'The fields are not there yet.' }
  const r = await getApi().newTicket.createIssue(it.r)
  if (r.ok) {
    keepChoice(it.r)
    return { ticket: r.ticket, news: `${r.ticket.key} was created in Jira.` }
  }
  const { looksUntil } = r
  if (looksUntil !== undefined) set((now) => ({ looksUntil: { ...now.looksUntil, [doubtId(it.r.project, it.r.title)]: looksUntil } }))
  return r.ticket ? { ticket: r.ticket, news: `${r.ticket.key}: ${r.reason}`, isError: true } : { reason: r.reason }
}
async function makeWithNote(s: NewTicketState): Promise<End> {
  const { slack } = s.ways
  if (!slack?.ok) return { reason: slack?.reason ?? 'The app is still looking for your Slack connector.' }
  const r = await getApi().newTicket.createWithNote({ title: s.title.trim(), ...(s.key.trim() !== '' && { key: s.key.trim() }), ...(s.description.trim() !== '' && { description: s.description.trim() }), todo: s.todo.slack, how: slack.how })
  if (!r.ok) return { reason: r.reason, ...(r.how && { ways: { slack: { ok: true, how: r.how } } }) }
  const { note, key } = r.ticket
  const isLost = note?.isOpen || note?.failed !== undefined
  return isLost ? { ticket: r.ticket, news: `${key} was created. ${note?.failed ?? 'Its note may be in Slack: look there.'}`, isError: true } : { ticket: r.ticket, news: `${key} was created, and its note is in Slack.` }
}

/**
 * Only for the click on a button of the dialog, or its key (tests/newTicketCallers.test.ts). What became of it goes to the dialog that is
 * there then, also when that is another one, and is told in the window when there is none. `todo`: of a ticket that is made only here.
 */
export async function makeTicket(todo = false): Promise<void> {
  const s = get()
  if (s.going || s.where === 'session' || newTicketProblem(s) !== undefined || (s.where !== 'here' && cameByItself())) return
  set({ going: { where: s.where, at: Date.now() }, said: null })
  // What broke on the way to main says nothing of what was done. Its own refusals come as answers.
  const end = await (s.where === 'here' ? makeOnlyHere(s, todo) : s.where === 'jira' ? makeInJira(s) : makeWithNote(s)).catch((err: unknown): End => ({ reason: errorMessage(err) }))
  if ('ticket' in end) {
    useUi.getState().upsertTicket(end.ticket)
    if (s.folder) await intoFolder(end.ticket, s.folder)
    set(EMPTY)
    if (shown) shown(end.ticket)
    else tellNews(end.news, end.isError === true)
    return
  }
  set((now) => ({ going: null, said: end.reason, ways: { ...now.ways, ...end.ways } }))
  if (shown) return
  isKept = true
  tellNews(`${end.reason} What you filled in is still in "New ticket".`, true)
}
