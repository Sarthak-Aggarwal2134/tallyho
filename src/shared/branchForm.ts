// How a team names its branches and begins its commit messages, learnt from the names themselves. Pure. No project key, company or form stands
// here: a form is a few values of the app's own, and the only words of others in it (the folders) pass a pattern, so a form can go into a
// field, and a key of the user's ticket into it. The names are written by others: they are data and are only counted.

/** A branch of the server, without `origin/`. `who`: the author's address. `mine`: the user's own. */
export interface SeenBranch {
  name: string
  who: string
  author: string
  mine?: boolean
}

/** What stands in front of the last part: the kind of work, a person's name, or a fixed word. */
export type Folder = 'type' | 'name' | { word: string }

export interface BranchForm {
  /** Where the ticket's key stands. `number`: its number alone, in front. `issue`: `issue-12`. `none`: names here have no key. */
  key: 'first' | 'last' | 'number' | 'issue' | 'none'
  folders: Folder[]
  /** The key in capitals. */
  upper: boolean
  /** Between the key and the words, and between the words. */
  keyJoin: '-' | '_'
  wordJoin: '-' | '_'
  /** The words of the title are in the name. */
  title: boolean
  /** The word of a `type` folder and of a `name` folder. */
  type?: string | undefined
  name?: string | undefined
  /** The project of the keys here, when no ticket of the app has one: they are of another tracker. */
  foreign?: string | undefined
}

export interface Learnt {
  form: BranchForm
  /** How many of `of` branches have the form. */
  match: number
  of: number
}

export type CommitForm = 'bracket' | 'space' | 'colon' | 'scoped'

export const MIN_NAMES = 10
export const MAX_BRANCH_LENGTH = 60

/** A folder's word, as it may go into a name: nothing that git refuses can be in it. */
export const FOLDER_PATTERN = /^(?=.{1,30}$)[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*$/
/** A key as Jira writes it: letters, perhaps a digit, then a number. */
export const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/
/** A key that the app made for a ticket of the user's own. It is no key of a team. */
const OWN_KEY = /^TD-\d+$/i

const TYPE_WORDS = new Set(['feature', 'features', 'feat', 'bugfix', 'bug', 'fix', 'hotfix', 'chore', 'task', 'story', 'refactor', 'docs', 'doc', 'test', 'tests', 'spike', 'improvement', 'enhancement'])
/** Branches that stay, and those that a release, a revert or a robot makes. They say nothing of how a person names work. */
const NOT_WORK = /^(?:main|master|develop|development|dev|trunk|staging|stage|production|prod|gh-pages|head)$|^(?:releases?|revert|dependabot|renovate|snyk|gh-readonly-queue|backport|cherry-pick)(?:[-/_]|$)/i
const ROBOT = /\[bot\]|(?:^|[-_.+])bot@|^(?:dependabot|renovate|github-actions)/i

const KEY_FIRST = /^([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})(?:([-_])(.*))?$/
const KEY_LAST = /^(.+?)([-_])([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})$/
const NUMBER_FIRST = /^(\d{1,7})([-_])([A-Za-z].*)$/

interface Parsed {
  branch: SeenBranch
  folders: string[]
  key: BranchForm['key']
  word?: string
  upper?: boolean
  keyJoin?: string
  rest: string
}

/** The words that stand with many different numbers at the same place, in the branches of several people, and those of the user's Jira. */
function projectsOf(names: readonly SeenBranch[], jira: ReadonlySet<string>): Set<string> {
  const seen = new Map<string, { numbers: Set<string>; people: Set<string> }>()
  for (const { name, who } of names) {
    const leaf = name.slice(name.lastIndexOf('/') + 1)
    const first = KEY_FIRST.exec(leaf)
    const last = first ? null : KEY_LAST.exec(leaf)
    const [place, word, number] = first ? ['first', first[1]!, first[2]!] : last ? ['last', last[3]!, last[4]!] : []
    if (!word) continue
    const at = `${place} ${word.toUpperCase()}`
    const one = seen.get(at) ?? { numbers: new Set<string>(), people: new Set<string>() }
    seen.set(at, { numbers: one.numbers.add(number!), people: one.people.add(who) })
  }
  const found = new Set(jira)
  for (const [at, one] of seen) {
    const word = at.slice(at.indexOf(' ') + 1)
    if (word !== 'ISSUE' && one.numbers.size >= 3 && one.people.size >= 2) found.add(word)
  }
  return found
}

function parse(branch: SeenBranch, projects: ReadonlySet<string>): Parsed {
  const folders = branch.name.split('/')
  const leaf = folders.pop()!
  const is = (word: string): boolean => projects.has(word.toUpperCase())
  const upper = (word: string): boolean => word === word.toUpperCase()
  const first = KEY_FIRST.exec(leaf)
  if (first && is(first[1]!)) return { branch, folders, key: 'first', word: first[1]!.toUpperCase(), upper: upper(first[1]!), ...(first[3] && { keyJoin: first[3] }), rest: first[4] ?? '' }
  if (first && first[1]!.toLowerCase() === 'issue') return { branch, folders, key: 'issue', upper: false, ...(first[3] && { keyJoin: first[3] }), rest: first[4] ?? '' }
  const last = KEY_LAST.exec(leaf)
  if (last && is(last[3]!)) return { branch, folders, key: 'last', word: last[3]!.toUpperCase(), upper: upper(last[3]!), keyJoin: last[2]!, rest: last[1]! }
  const number = NUMBER_FIRST.exec(leaf)
  if (number) return { branch, folders, key: 'number', keyJoin: number[2]!, rest: number[3]! }
  return { branch, folders, key: 'none', rest: leaf }
}

/** The ways in which a person's own name or address can stand as a folder. */
function namesOf({ who, author }: SeenBranch): Set<string> {
  const local = who.slice(0, Math.max(0, who.indexOf('@'))).replace(/^\d+\+/, '')
  const words = [...author.toLowerCase().split(/\s+/), ...local.toLowerCase().split(/[._+-]/)].filter((w) => w.length > 1)
  const [given, family] = [author.toLowerCase().split(/\s+/)[0] ?? '', author.toLowerCase().split(/\s+/).at(-1) ?? '']
  return new Set([...words, local.toLowerCase(), `${given}${family}`, `${given.slice(0, 1)}${family}`, `${given}-${family}`, `${given}.${family}`].filter(Boolean))
}

/** The value that is there most often; the first of equals. */
function usual<T>(values: readonly T[]): T | undefined {
  const count = new Map<T, number>()
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1)
  return [...count].reduce<[T, number] | undefined>((best, e) => (best && best[1] >= e[1] ? best : e), undefined)?.[0]
}
const most = <T>(values: readonly T[], fallback: T): T => usual(values) ?? fallback

/**
 * The form of `branches`, or none: of others, without those that stay or that a robot makes, at least `MIN_NAMES`, and more than half of
 * one form. The user's own count only for the name in `mina/…`. `jira`: the projects of the user's own Jira tickets.
 */
export function learnBranches(branches: readonly SeenBranch[], jira: readonly string[] = []): { found?: Learnt; of: number } {
  const work = branches.filter((b) => !NOT_WORK.test(b.name) && !ROBOT.test(b.who) && !ROBOT.test(b.author))
  const others = work.filter((b) => !b.mine)
  const of = others.length
  if (of < MIN_NAMES) return { of }
  const mineProjects = new Set(jira.map((k) => k.toUpperCase()))
  const projects = projectsOf(others, mineProjects)
  const parsed = others.map((b) => parse(b, projects))

  // A folder that only one person uses, where there are several such, is a person's name, whatever the address says.
  const users = new Map<string, Set<string>>()
  for (const p of parsed) {
    const top = p.folders[0]?.toLowerCase()
    if (top !== undefined && !TYPE_WORDS.has(top)) users.set(top, (users.get(top) ?? new Set()).add(p.branch.who))
  }
  const personal = [...users].filter(([, people]) => people.size === 1)
  const several = new Set(personal.length >= 3 ? personal.map(([folder]) => folder) : [])
  const kind = (folder: string, b: SeenBranch): string => {
    const low = folder.toLowerCase()
    if (TYPE_WORDS.has(low)) return 'type'
    return namesOf(b).has(low) || several.has(low) ? 'name' : `=${low}`
  }
  const shape = (p: Parsed): string => `${p.key} ${p.folders.map((f) => kind(f, p.branch)).join('/')}`

  const best = usual(parsed.map(shape))!
  const matched = parsed.filter((p) => shape(p) === best)
  if (matched.length * 2 <= of) return { of }
  const [key, kinds] = best.split(' ') as [BranchForm['key'], string]
  if (matched[0]!.folders.length > 2) return { of }

  const folders: Folder[] = []
  let type: string | undefined
  let name: string | undefined
  for (const [i, k] of (kinds === '' ? [] : kinds.split('/')).entries()) {
    const spelled = usual(matched.map((p) => p.folders[i]!))!
    if (k === 'type') {
      folders.push('type')
      type = spelled
    } else if (k === 'name') {
      // The user's own, as their earlier branches have it; never one of another person.
      name = usual(work.filter((b) => b.mine).map((b) => b.name.split('/').slice(0, -1)[i]).filter((f) => f !== undefined && !TYPE_WORDS.has(f.toLowerCase())))
      if (name === undefined || !FOLDER_PATTERN.test(name)) return { of }
      folders.push('name')
    } else folders.push({ word: spelled })
    if (!FOLDER_PATTERN.test(spelled) && k !== 'name') return { of }
  }

  const joins = matched.flatMap((p) => p.rest.match(/[-_]/g) ?? [])
  const wordJoin = most(joins, '-') as '-' | '_'
  const words = matched.map((p) => p.word).filter((w) => w !== undefined)
  const foreign = words.length > 0 && !words.some((w) => mineProjects.has(w)) ? usual(words) : undefined
  const form: BranchForm = {
    key,
    folders,
    upper: matched.filter((p) => p.upper).length * 2 > matched.length,
    keyJoin: most(matched.map((p) => p.keyJoin).filter((j) => j !== undefined), wordJoin) as '-' | '_',
    wordJoin,
    title: key === 'none' || matched.filter((p) => p.rest !== '').length * 2 > matched.length,
    ...(type !== undefined && { type }),
    ...(name !== undefined && { name }),
    ...(foreign !== undefined && { foreign })
  }
  return { of, found: { form, match: matched.length, of } }
}

/** As many whole words as there is room for. A single one that is too long is cut. */
function wholeWords(words: string, room: number, join: string): string {
  if (words.length <= room) return words
  const end = words.lastIndexOf(join, room)
  return words.slice(0, end > 0 ? end : room)
}

/**
 * The name in `form` for a ticket, or none, when the form cannot be filled for it: then the name is as without a form. The key is the
 * ticket's, never one of the branches, and is never cut; the words of the title are. `folders`, the key and the joins are all that is not
 * of `[a-z0-9]`.
 */
export function formName(form: BranchForm, ticketKey: string, title: string): string | undefined {
  const issue = KEY_PATTERN.test(ticketKey) && !OWN_KEY.test(ticketKey)
  let key = ''
  if (form.key === 'number' || form.key === 'issue') {
    const number = /^#?(\d{1,7})$/.exec(ticketKey)?.[1]
    if (number === undefined) return undefined
    key = form.key === 'number' ? number : `issue-${number}`
  } else if (form.key !== 'none') {
    if (issue) key = form.upper ? ticketKey.toUpperCase() : ticketKey.toLowerCase()
    // Keys of another tracker: the place for it stays empty, and no number is made up.
    else if (form.foreign === undefined || !OWN_KEY.test(ticketKey)) return undefined
  }
  const folders = form.folders.map((f) => (f === 'type' ? form.type : f === 'name' ? form.name : f.word))
  if (folders.some((f) => f === undefined || !FOLDER_PATTERN.test(f))) return undefined
  const front = folders.map((f) => `${f}/`).join('')

  const words = (title.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(form.wordJoin)
  const room = MAX_BRANCH_LENGTH - front.length - (key ? key.length + 1 : 0)
  const cut = form.title || key === '' ? wholeWords(words, Math.max(0, room), form.wordJoin) : ''
  const parts = form.key === 'last' ? [cut, key] : [key, cut]
  const last = parts.filter(Boolean).join(form.keyJoin)
  return last === '' || front.length + last.length > MAX_BRANCH_LENGTH ? undefined : front + last
}

/** "7 in 10", never "5 in 10" of more than half, and never "10 in 10" of less than all. */
function share({ match, of }: Learnt): string {
  const tenths = Math.round((match * 10) / of)
  return tenths <= 5 ? 'more than half of the' : `${match < of ? Math.min(tenths, 9) : 10} in 10`
}

/** What the branches of the form do, in the app's words. */
function does(form: BranchForm): string {
  const front = form.folders.map((f) => (f === 'type' ? 'the kind of work' : f === 'name' ? 'a name' : `${f.word}/`))
  const key = form.key === 'number' ? 'the issue number' : form.key === 'issue' ? 'issue and the number' : form.foreign !== undefined ? 'the key' : 'the Jira key'
  if (form.key === 'none') return front.length ? `begin with ${front.join(', then ')} and have no key` : 'have no key in their name'
  if (form.key === 'last') return front.length ? `begin with ${front.join(', then ')} and end with ${key}` : `end with ${key}`
  return `begin with ${[...front, key].join(', then ')}`
}

export const foundLine = (l: Learnt): string => `${share(l)} branches here ${does(l.form)}.`

/** Beside "Create a Jira ticket first": the same sentence, where the names of this repo hold a Jira key. Not by the form of other repos. */
export const keyHint = (found: BranchFound): string | undefined => (!found.fromOthers && found.form.foreign === undefined && (found.form.key === 'first' || found.form.key === 'last') ? foundLine(found) : undefined)

/** The line below the branch's field, or none where the name is not in the form of the team. */
export function dialogLine(found: BranchFound, ticketKey: string, title: string): string | undefined {
  const name = formName(found.form, ticketKey, title)
  if (name === undefined) return undefined
  if (found.fromOthers) return 'As in your other repos. This one has too few branches of its own.'
  const { key, foreign } = found.form
  if (foreign !== undefined && key !== 'none' && OWN_KEY.test(ticketKey)) return `Branches here ${key === 'last' ? 'end' : 'begin'} with a key such as ${foreign}-12.`
  return `As your team does it: ${foundLine(found)}`
}

const HEAD = String.raw`[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}`
const COMMIT_FORMS: readonly (readonly [CommitForm, RegExp])[] = [
  ['bracket', new RegExp(String.raw`^\[${HEAD}\] \S`)],
  ['colon', new RegExp(String.raw`^${HEAD}: \S`)],
  ['space', new RegExp(String.raw`^${HEAD} [^\s:]`)],
  ['scoped', new RegExp(String.raw`^[a-z]+\(${HEAD}\)!?: \S`)]
]

/** The form that more than half of these first lines of commit messages have, of at least `MIN_NAMES`. */
export function learnCommits(subjects: readonly string[]): CommitForm | undefined {
  if (subjects.length < MIN_NAMES) return undefined
  return COMMIT_FORMS.find(([, pattern]) => subjects.filter((s) => pattern.test(s)).length * 2 > subjects.length)?.[0]
}

/** The line of a session's start. Only words of the app and the ticket's key: nothing of a commit. */
export function commitLine(form: CommitForm | undefined, ticketKey: string): string | undefined {
  if (form === undefined || !KEY_PATTERN.test(ticketKey) || OWN_KEY.test(ticketKey)) return undefined
  const key = ticketKey.toUpperCase()
  const begin = { bracket: `[${key}] words`, colon: `${key}: words`, space: `${key} words`, scoped: `type(${key}): words, with fix, feat or the like as the type` }[form]
  return `Commit messages in this repo begin like this: ${begin}.`
}

/** What is known of one repo, for the window. `fromOthers`: it has too few branches of its own, and this is the form of the other repos. */
export type BranchFound = Learnt & { fromOthers?: true }
