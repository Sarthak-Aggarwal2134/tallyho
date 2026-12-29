// What changes how Claude works, or what runs on the user's Mac, waits for "Save". Everything else saves by itself. This is the one
// list of it, and the functions that take a form apart into its places, so that what is saved never takes along what waits.
import { same } from '@shared/settingsPatch'
import { repoName } from '../util/repoPath'
import type { FormErrors, RepoForm, SettingsForm } from './settingsForm'

type When = 'at once' | 'on save'
type RepoPart = Exclude<keyof RepoForm, 'path'>

/** In the order of the page. A new field of the form does not compile until it stands here. */
export const SAVES = {
  doneFolder: 'at once',
  keepAwake: 'at once',
  claudeNotes: 'on save',
  codeTool: 'on save',
  repos: {
    keys: 'at once',
    setupCommand: 'on save',
    cleanupCommand: 'on save',
    portVariable: 'at once',
    branchTemplate: 'at once',
    ownTemplate: 'at once'
  },
  interval: 'at once',
  idle: 'at once',
  model: 'at once',
  tools: 'on save',
  jql: 'on save',
  sessionModel: 'at once',
  sessionEffort: 'at once',
  claudeBinary: 'on save',
  editorCommand: 'at once',
  notifications: 'at once',
  readableStyle: 'on save',
  promptAdditions: 'on save',
  promptPackId: 'on save',
  promptPackHash: 'on save'
} as const satisfies Record<Exclude<keyof SettingsForm, 'repos'>, When> & { repos: Record<RepoPart, When> }

/** One field on the page: `part` is a switch, a ticket type, or a field of `repo`. A pack and the text of it that was read are one. */
export interface Place {
  field: keyof SettingsForm
  part?: string
  repo?: string
}

export const placeId = ({ field, part, repo }: Place): string => [field, part, repo].filter((x) => x !== undefined).join(' ')

export const waits = ({ field, part }: Place): boolean => (field === 'repos' ? SAVES.repos[part as RepoPart] : SAVES[field]) === 'on save'

const REPO_PARTS = Object.keys(SAVES.repos) as RepoPart[]
const isGroup = (field: keyof SettingsForm): field is 'notifications' | 'promptAdditions' => field === 'notifications' || field === 'promptAdditions'

/** The places where `form` is not as in `saved`, in the order of the page. None of a repo that is not saved: no field adds one. */
export function editsOf(saved: SettingsForm, form: SettingsForm): Place[] {
  return (Object.keys(SAVES) as Array<keyof SettingsForm>).flatMap((field): Place[] => {
    if (field === 'repos') {
      return form.repos.flatMap((r) => {
        const before = saved.repos.find((x) => x.path === r.path)
        return before ? REPO_PARTS.filter((part) => r[part] !== before[part]).map((part) => ({ field, part, repo: r.path })) : []
      })
    }
    if (isGroup(field)) {
      const [was, is] = [saved[field] as unknown as Record<string, unknown>, form[field] as unknown as Record<string, unknown>]
      return Object.keys(is).filter((part) => is[part] !== was[part]).map((part) => ({ field, part }))
    }
    if (field === 'promptPackHash') return []
    const isAsBefore = same(form[field], saved[field]) && (field !== 'promptPackId' || form.promptPackHash === saved.promptPackHash)
    return isAsBefore ? [] : [{ field }]
  })
}

/** `onto` with this one place as it is in `from`. A repo that is not in `onto` stays away: it was removed, and a field of it brings it back to nobody. */
export function lay(onto: SettingsForm, from: SettingsForm, { field, part, repo }: Place): SettingsForm {
  if (field === 'repos') {
    const row = from.repos.find((r) => r.path === repo)
    if (!row) return onto
    return { ...onto, repos: onto.repos.map((r) => (r.path === repo ? { ...r, [part as RepoPart]: row[part as RepoPart] } : r)) }
  }
  if (isGroup(field)) return { ...onto, [field]: { ...onto[field], [part as string]: (from[field] as unknown as Record<string, unknown>)[part as string] } }
  if (field === 'promptPackId') return { ...onto, promptPackId: from.promptPackId, promptPackHash: from.promptPackHash }
  return { ...onto, [field]: from[field] }
}

/** Why this place of `form` cannot be saved as it is. */
export function errorAt(errors: FormErrors, form: SettingsForm, { field, part, repo }: Place): string | undefined {
  if (field === 'repos') return part === 'portVariable' ? errors.portVariable[form.repos.findIndex((r) => r.path === repo)] : undefined
  if (field === 'tools') return Object.values(errors.tools)[0]
  if (field === 'promptAdditions') return errors.promptAdditions[part as keyof typeof errors.promptAdditions]
  return field in errors ? (errors as unknown as Record<string, string | undefined>)[field] : undefined
}

const NAMES: Record<Exclude<keyof SettingsForm, 'repos'>, string> = {
  doneFolder: 'folders of done tickets',
  keepAwake: 'keeping the Mac awake',
  claudeNotes: 'test plan and findings',
  codeTool: 'code index',
  interval: 'check interval',
  idle: 'idle time',
  model: 'model of the watcher',
  tools: 'watcher tools',
  jql: 'Jira search',
  sessionModel: 'model for new tickets',
  sessionEffort: 'effort for new tickets',
  claudeBinary: 'binary override',
  editorCommand: 'editor command',
  notifications: 'notifications',
  readableStyle: 'Prompts',
  promptAdditions: 'Prompts',
  promptPackId: 'Prompts',
  promptPackHash: 'Prompts'
}
const REPO_NAMES: Record<RepoPart, string> = {
  keys: 'Jira project keys',
  setupCommand: 'setup command',
  cleanupCommand: 'clean-up command',
  portVariable: 'variable with the port',
  branchTemplate: 'branch template',
  ownTemplate: 'own branch template'
}

/** What a place is called in a sentence. Two repos of one name are told apart by their whole path. */
export function placeName({ field, part, repo }: Place, form: SettingsForm): string {
  if (field !== 'repos' || repo === undefined) return NAMES[field as keyof typeof NAMES]
  const isAlone = form.repos.filter((r) => repoName(r.path) === repoName(repo)).length < 2
  return `${REPO_NAMES[part as RepoPart]} of ${isAlone ? repoName(repo) : repo}`
}

/** The names of these places, once each, and what belongs to each name. */
export function namesOf(places: readonly Place[], form: SettingsForm): Array<{ name: string; places: Place[] }> {
  const names = new Map<string, Place[]>()
  for (const p of places) {
    const name = placeName(p, form)
    names.set(name, [...(names.get(name) ?? []), p])
  }
  return [...names].map(([name, of]) => ({ name, places: of }))
}

/** A save that main has not answered yet, or that waits for the one before it. */
export interface Way {
  /** What it makes of the settings that are saved by then. */
  apply(saved: SettingsForm): SettingsForm
  /** The places that it saves, and the form as it stood when it was asked for. */
  places: readonly Place[]
  typed: SettingsForm
  /** The repo that it takes away. Until that is answered nothing else of it is sent. */
  takes?: string
  /** The repo that it brings back. */
  brings?: string
}

export interface RemovedRepo {
  /** Its place in the list. */
  at: number
  /** As it was saved. */
  saved: RepoForm
  /** As it stood on the page, with what was not saved yet. */
  typed: RepoForm
}

/** Whether this place is the same in both. */
export const isSameAt = (a: SettingsForm, b: SettingsForm, place: Place): boolean => same(lay(a, b, place), a)

/** The settings as they will be once all that is on its way is saved. */
export const coming = (saved: SettingsForm, ways: readonly Way[]): SettingsForm => ways.reduce((form, w) => w.apply(form), saved)

/** What is still to be saved of `form`: where it is not as it is saved, or not as it will be. The last is what somebody typed back meanwhile. */
export function openEdits(saved: SettingsForm, form: SettingsForm, ways: readonly Way[]): Place[] {
  const open = editsOf(saved, form)
  if (ways.length === 0) return open
  const ids = new Set(open.map(placeId))
  return [...open, ...editsOf(coming(saved, ways), form).filter((p) => !ids.has(placeId(p)))]
}
