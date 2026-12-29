// What the Changes tab may ask for. A window can only name a file of the list that it was given: what is read, and from where, is said here.
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { ON_TICKET, type DiffBody, type DiffFile, type DiffList, type ReadBody } from '@shared/diff'
import type { ChangeResult } from '@shared/ipc'
import { nameNow, type ReviewResult } from '@shared/review'
import { renamedIn } from '../graph/changes'
import type { GraphService } from '../graph/service'
import type { Pull, PullResult } from '@shared/pulls'
import type { OwnPull } from '@shared/saw'
import { GITHUB, parsePull, parsePullNumber, shortName } from '@shared/pulls'
import type { Gh } from './gh'
import { createGhHosts, type GhHosts } from './ghHosts'
import { createPullReader, pullBody, type ReadPull, type Which } from './pullReader'
import type { ReviewFile } from './reviewFile'
import { ticketBody } from './ticketLines'
import { createTurns } from './turns'

export interface TicketPlace {
  id: string
  worktree: string
  repo: string
}

/** A ticket that may have no folder: a pull request can be read all the same. */
export type Place = TicketPlace | { id: string; worktree?: undefined }
const hasFolder = (t: Place): t is TicketPlace => t.worktree !== undefined

export interface DiffDesk {
  list(t: TicketPlace): Promise<DiffList>
  file(t: Place, on: string, path: string, whole: boolean): Promise<ReadBody>
  /** `typed`: a link or a number; null for the one of the ticket's branch. `byItself`: nobody has pressed anything for it. */
  pull(t: Place, typed: string | null, byItself?: boolean): Promise<PullResult>
  after(ticketId: string, on: string, path: string): Promise<string[] | null>
  /** The name that a file has by the last list, when it was renamed. */
  nameNow(ticketId: string, on: string, path: string): string
  /** A pull request as it was read last. */
  pulled(on: string): ReadPull | undefined
  /** The user's tick on a file. It holds for the lines that he saw (`seal`), or without one for those of now. */
  view(t: Place, on: string, path: string, isViewed: boolean, seal?: string): Promise<ReviewResult>
}

const GONE: DiffBody = { is: 'nothing', why: 'gone' }
const MAX_SEALS = 5000
/** So many pull requests are kept in memory, and those that a ticket was given last. Another one is read again. */
const MAX_PULLS = 6
/** The most git processes at once, for all tickets. */
const MAX_GITS = 4

interface Listed {
  worktree: string
  since: string
  files: Map<string, DiffFile>
}

/** What the changed lines are, wherever they stand: the same after a commit, and after somebody else's lines came in above them. */
export function sealOf(body: DiffBody): string {
  const what = body.is === 'lines' ? body.hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' ')) : body
  return createHash('sha1').update(JSON.stringify(what)).digest('hex')
}

export function createDiffDesk(deps: { graph: Pick<GraphService, 'change'>; /** Absent: no pull request can be read. */ gh?: Gh; /** Handed over where others ask it too. */ hosts?: GhHosts | undefined; /** The same. */ shownBy?: Map<string, string>; /** The same. */ ownPulls?: Map<string, OwnPull>; now?(): number; review?: (ticketId: string) => Promise<ReviewFile> }): DiffDesk {
  const reader = deps.gh && createPullReader(deps.gh)
  const hosts = deps.hosts ?? (deps.gh && createGhHosts(deps.gh))
  /** Those that were read, by their address. The one asked for last is last. */
  const pulls = new Map<string, ReadPull>()
  /** The last list of each ticket. */
  const lists = new Map<string, Listed>()
  /** What was worked out before, by file and by its time and size, so that a ticked file is read again only once it was written. */
  const seals = new Map<string, Promise<string>>()
  const turn = createTurns(MAX_GITS)
  /** Which pull request each ticket was given last: the window can still show it. */
  const shownBy = deps.shownBy ?? new Map<string, string>()

  async function sealNow({ worktree }: TicketPlace, since: string, file: DiffFile): Promise<string> {
    const now = await lstat(join(worktree, file.path), { bigint: true }).then((s) => [s.size, s.mtimeNs, s.ctimeNs, s.ino].join(' '), () => 'gone')
    const key = [worktree, since, file.path, now].join('\0')
    const known = seals.get(key) ?? turn(() => ticketBody(worktree, since, file, true)).then(sealOf)
    seals.delete(key)
    seals.set(key, known)
    known.catch(() => seals.delete(key))
    if (seals.size > MAX_SEALS) seals.delete(seals.keys().next().value!)
    return known
  }

  async function described(t: TicketPlace, since: string, { files }: Extract<ChangeResult, { kind: 'ok' }>): Promise<DiffFile[]> {
    // Without it they are a new file and a deleted one.
    const renamed = await turn(() => renamedIn(t.worktree, since, files)).catch(() => new Map<string, string>())
    const nowOf = new Map([...renamed].map(([now, was]) => [was, now]))
    // Ticks that cannot be read hide no lines.
    const ticks = (await deps.review?.(t.id).catch(() => undefined))?.book.viewed?.[ON_TICKET] ?? {}
    return Promise.all(
      files.map(async (f) => {
        const [was, isNow] = [renamed.get(f.path), nowOf.get(f.path)]
        const file: DiffFile = { ...f, ...(was !== undefined && { was }), ...(isNow !== undefined && f.state === 'deleted' && { isNow }) }
        const tick = ticks[f.path]
        if (tick === undefined) return file
        return { ...file, viewed: (await sealNow(t, since, file).catch(() => undefined)) === tick ? ('yes' as const) : ('older' as const) }
      })
    )
  }

  /** Its files, with the user's ticks on the lines as they are in it. */
  async function tickedIn(ticketId: string, { pull, files }: ReadPull): Promise<Pull['files']> {
    const ticks = (await deps.review?.(ticketId).catch(() => undefined))?.book.viewed?.[pull.on] ?? {}
    return pull.files.map((f) => {
      const tick = ticks[f.path]
      return tick === undefined ? f : { ...f, viewed: sealOf(pullBody(files.get(f.path)!, true)) === tick ? ('yes' as const) : ('older' as const) }
    })
  }

  async function read(t: TicketPlace): Promise<{ listed: Listed; list: DiffList }> {
    const change = await deps.graph.change(t)
    if (change.kind !== 'ok') return { listed: { worktree: t.worktree, since: 'HEAD', files: new Map() }, list: change }
    const since = change.since ?? 'HEAD'
    const files = await described(t, since, change)
    const listed: Listed = { worktree: t.worktree, since, files: new Map(files.map((f) => [f.path, f])) }
    lists.set(t.id, listed)
    return { listed, list: { kind: 'ok', files, ...(change.sameAs !== undefined && { sameAs: change.sameAs }) } }
  }

  async function listedFile(t: TicketPlace, path: string): Promise<{ since: string; file: DiffFile } | undefined> {
    const last = lists.get(t.id)
    const listed = last?.worktree === t.worktree && last.files.has(path) ? last : (await read(t)).listed
    const file = listed.files.get(path)
    return file && { since: listed.since, file }
  }

  return {
    list: async (t) => (await read(t)).list,

    async file(t, on, path, whole) {
      if (on !== ON_TICKET) {
        const read = pulls.get(on)
        const its = read?.files.get(path)
        if (!its) return GONE
        const lines = pullBody(its, whole, read!.afters.get(path))
        return lines.is === 'held' || lines.is === 'too-large' ? lines : { ...lines, seal: sealOf(lines) }
      }
      const found = hasFolder(t) ? await listedFile(t, path) : undefined
      if (!found || !hasFolder(t)) return GONE
      const body = await turn(() => ticketBody(t.worktree, found.since, found.file, whole), true)
      return body.is === 'held' || body.is === 'too-large' ? body : { ...body, seal: sealOf(body) }
    },

    async pull(t, typed, byItself = false) {
      const refused = (reason: string): PullResult => ({ ok: false, why: 'other', reason })
      if (!reader || !hosts) return refused('Pull requests cannot be read here.')
      let which: Which
      if (typed === null) {
        if (!hasFolder(t)) return { ok: false, why: 'none', reason: 'This ticket has no branch yet. Paste the link of a pull request.' }
        which = { is: 'own', folder: t.worktree }
      } else {
        const [at, number] = [parsePull(typed), parsePullNumber(typed)]
        if (at) {
          // The link can come from anybody's message: by itself nothing is read but from where gh is signed in, github.com too.
          const isSignedIn = at.host === GITHUB && !byItself ? true : await hosts.isSignedIn(at.host)
          if (isSignedIn !== true && byItself && isSignedIn.why !== 'no-gh') return { ok: false, why: 'waits', reason: `This ticket names ${shortName(at)}. Press its name to read it.` }
          if (isSignedIn !== true) return { ok: false, ...isSignedIn }
          which = { is: 'address', at }
        }
        else if (number === undefined) return refused('That is no pull request on GitHub. Paste its link, such as https://github.com/owner/repo/pull/12, or its number.')
        else if (!hasFolder(t)) return refused('This ticket has no repository yet, so a number alone says nothing. Paste the link.')
        else which = { is: 'number', folder: t.worktree, number }
      }
      const r = await reader.read(which)
      if (!r.ok) {
        if (which.is === 'own' && r.why === 'none') deps.ownPulls?.delete(t.id)
        return r
      }
      const { pull, at } = r.read
      // That of the ticket's folder: gh has found the server in it.
      const isSignedIn = at.host === GITHUB ? true : await hosts.isSignedIn(at.host)
      if (isSignedIn !== true) return { ok: false, ...isSignedIn }
      const last = pulls.get(pull.on)
      if (last?.pull.commit === pull.commit) for (const [path, lines] of last.afters) r.read.afters.set(path, lines)
      pulls.delete(pull.on)
      pulls.set(pull.on, r.read)
      shownBy.set(t.id, pull.on)
      if (which.is === 'own') deps.ownPulls?.set(t.id, { name: pull.name, state: pull.state, head: pull.head, commit: pull.commit, ...r.read.stands, readAt: (deps.now ?? Date.now)() })
      const shown = new Set(shownBy.values())
      const others = [...pulls.keys()].filter((on) => !shown.has(on))
      for (const on of others.slice(0, Math.max(pulls.size - MAX_PULLS, 0))) pulls.delete(on)
      return { ok: true, pull: { ...pull, files: await tickedIn(t.id, r.read) } }
    },

    nameNow: (ticketId, on, path) => nameNow(path, on === ON_TICKET ? [...(lists.get(ticketId)?.files.values() ?? [])] : (pulls.get(on)?.pull.files ?? [])),

    pulled: (on) => pulls.get(on),

    after: async (_ticketId, on, path) => {
      const read = pulls.get(on)
      return read && reader ? reader.after(read, path) : null
    },

    async view(t, on, path, isViewed, seal) {
      if (!deps.review) return { ok: false, reason: 'That could not be saved.' }
      const file = await deps.review(t.id)
      const ticks = { ...file.book.viewed?.[on] }
      if (isViewed) {
        const its = pulls.get(on)?.files.get(path)
        const found = its ? undefined : on === ON_TICKET && hasFolder(t) ? await listedFile(t, path) : undefined
        if (its) ticks[path] = seal ?? sealOf(pullBody(its, true))
        else if (!found || !hasFolder(t)) return { ok: false, reason: 'This file is no longer among the changes.' }
        else ticks[path] = seal ?? (await sealNow(t, found.since, found.file))
      } else delete ticks[path]
      file.book.viewed = { ...file.book.viewed, [on]: ticks }
      await file.save()
      return { ok: true }
    }
  }
}
