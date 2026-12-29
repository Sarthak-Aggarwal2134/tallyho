// "Remove" in Worktrees: the only place where the app takes a folder away. What stands against it is asked first, then the clean-up command of
// the repo runs in the folder, and then git removes it, never by force (`removeWorktree()`). It can take minutes, in which nothing starts there.
// The folder of a ticket that was marked done goes the same way (doneFolder.ts). Nobody looks into that one, so more has to be right (`removeOf()`).
import { stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { portOf } from '@shared/port'
import type { RemoveResult } from '@shared/ipc'
import type { HalfDone } from '@shared/restore'
import { plainParagraphs } from '@shared/sanitize'
import type { RepoSettings } from '@shared/settings'
import { hasOwnFolder, isTakenOver, type LastSeen, type Ticket } from '@shared/ticket'
import { findRepoSettings } from '../repoSettings'
import type { SessionManager } from '../sessions/sessionManager'
import type { WhoIsIn } from '../sessions/whoIsIn'
import type { TicketStore } from '../store/ticketStore'
import { onlyHere, type Goes, type Seen } from './onlyHere'
import { isFree } from './restore'
import { mayBeUsers, usersFolderAt } from './usersFolders'
import { halfDoneAt, isGoing, isManaged, listWorktrees, ownersOf, realPathOf, removeWorktree, runSetup, samePath, takenBy, whileGoing, whyItStays } from './worktrees'

export interface RemoverDeps {
  store: Pick<TicketStore, 'listAll' | 'listWithUnread' | 'readSettings' | 'update'>
  sessions: Pick<SessionManager, 'isRunning' | 'folders'>
  /** While a folder goes, no side conversation of these tickets reads in it. */
  withoutSide<T>(ticketIds: string[], work: () => Promise<T>): Promise<T>
  /** Asked only for a folder that nobody looks into. */
  whoIsIn: WhoIsIn
  changed(t: Ticket): void
  now(): number
}

export interface RemoveOptions {
  /** What is half done in it, as the user was told. */
  said?: HalfDone | undefined
  /** The clean-up command has failed, and he wants the folder to go all the same. It counts only when it did fail. */
  withoutCleanup?: true | undefined
}

/**
 * What becomes of the folder of a done ticket. `runs`: the clean-up command of its repo. With `ok` it is what the user has to be told of before anything
 * goes; otherwise it is why nothing went, as he was not told of this one. `without`: what a folder that is made again would not have.
 */
export type DoneRemoval = { ok: true; runs?: string; without?: string[] } | { ok: false; reason: string; cleanup?: string; runs?: string }

export interface Remover {
  remove(repo: string, path: string, o?: RemoveOptions): Promise<RemoveResult>
  /**
   * Whether the folder of this done ticket could go without anybody having looked into it, as far as that can be said while its session is still
   * ending. It changes nothing. Undefined: it has no folder that is the app's to remove, and there is nothing to say.
   */
  mayGo(ticketId: string): Promise<DoneRemoval | undefined>
  /**
   * Removes it, if nothing at all is lost by it. `isStill` is asked before each step: after a no nothing more happens. `told`: the clean-up command to which
   * the user has said yes. It can lose something outside of the folder, so no other one runs.
   */
  removeOf(ticketId: string, isStill: () => Promise<boolean>, told?: string): Promise<DoneRemoval | undefined>
  /** The folder that `removeOf()` would look at, when the ticket has one. */
  folderOfDone(ticketId: string, tickets: Ticket[]): Promise<string | undefined>
}

type Refused = { ok: false; reason: string; runs?: string }
/** Of a ticket that was marked done. */
interface Unseen {
  ticketId: string
  isStill(): Promise<boolean>
  told: string | undefined
}

const CANNOT_TELL = 'the app could not look at all that is in it'
const NOT_TOLD = 'your clean-up command would run there first'
const HAS_CHANGED = 'something in it has changed just now'
const NOT_DELETED = 'git could not delete it, or not all of it'
/** Of a folder that nobody looks into: the line at the ticket has no words of git's. */
const inWords = ({ reason, byGit }: { reason: string; byGit?: true }, isUnseen: boolean, words: string): Refused => ({ ok: false, reason: byGit && isUnseen ? words : reason })
/** Nobody hears of it: whoever has changed his mind knows. */
const NOT_WANTED: Refused = { ok: false, reason: 'is not to go any more' }

const commandOf = (settings: RepoSettings | undefined): string | undefined => settings?.cleanupCommand?.trim() || undefined
/** Enough to say that there are more. */
const MAX_NAMED = 100
/** What a package manager made is not worth a word where the setup command does that again, with the next Resume. */
function without({ files, installed, built }: Goes, settings: RepoSettings | undefined): { without?: string[] } {
  const names = [...files, ...(settings?.setupCommand?.trim() ? [] : installed), ...built].slice(0, MAX_NAMED)
  return names.length === 0 ? {} : { without: names }
}
const CLEANUP_FAILED = 'your clean-up command failed'
const OUTPUT_TAIL = 2000

export function createRemover(d: RemoverDeps): Remover {
  /** The folders whose clean-up has failed last, by their real path. */
  const failed = new Set<string>()

  /** The live or starting session that works in `folder` or below it, asked of the sessions: a ticket file may be unreadable. */
  async function busyIn(folder: string, owners: Ticket[], besides?: string): Promise<Refused | undefined> {
    let busy: { key: string } | undefined = owners.find((t) => t.id !== besides && d.sessions.isRunning(t.id))
    for (const f of d.sessions.folders()) {
      if (f.ticketId === besides) continue
      const path = await realPathOf(f.path)
      if (path === folder || path.startsWith(folder + sep)) busy ??= f
    }
    return busy && { ok: false, reason: `Claude Code is running in it for ${busy.key}; stop that session first` }
  }

  /** Half done work in it that the user was not told of: it goes with the worktree without a trace. */
  async function untoldIn(repo: string, path: string, said: HalfDone | undefined, isUnseen = false): Promise<Refused | undefined> {
    const what = (await halfDoneAt(repo, path))?.what
    if (what !== undefined && isUnseen) return { ok: false, reason: `a ${what} is half done in it` }
    return what === undefined || what === said ? undefined : { ok: false, reason: `has a ${what} that is half done, which would not come back. Press Refresh, then Remove again` }
  }

  /** The tickets of a folder that is torn down need the setup command again, whatever becomes of it: noted before anything runs, as a quit can come at any time. */
  async function noteSetup(owners: Ticket[]): Promise<void> {
    for (const owner of owners) await d.store.update(owner.id, (t) => (t.worktreePath === owner.worktreePath ? { ...t, setupPendingFor: t.worktreePath } : t))
  }

  /** The command, in a folder that git would let go, or why it does not run. `was`: what was checked out in it. Undefined: there is none, or nothing to run it in. */
  async function cleanUp(repo: string, path: string, owners: Ticket[], settings: RepoSettings | undefined, isUnseen: boolean): Promise<Refused | { ok: true; run: { ok: boolean; output: string }; was?: LastSeen } | undefined> {
    const command = commandOf(settings)
    if (command === undefined) return undefined
    // Before anything is torn down: a folder that stays needs what the command would take away.
    const its = await whyItStays(repo, path)
    if (!its.ok) return inWords(its, isUnseen, CANNOT_TELL)
    // In a folder that is gone it could only run somewhere else.
    if (its.isMissing) return undefined
    let branch: string | null = null
    for (const w of await listWorktrees(repo)) if (await samePath(w.path, path)) branch = w.branch
    if (settings?.setupCommand) await noteSetup(owners)
    const { done } = runSetup(path, command, undefined, portOf(ownersOf(owners, branch).at(-1)?.port, settings))
    return { ok: true, run: await done, ...(its.was && { was: its.was }) }
  }

  /** The command can have removed the worktree itself. */
  async function isGone(repo: string, path: string): Promise<boolean> {
    if (await stat(path).then(() => true, () => false)) return false
    for (const w of await listWorktrees(repo)) if (await samePath(w.path, path)) return false
    return true
  }

  /** Its tickets keep the folder's place, its branch and their conversation, so that Resume can bring them back. */
  async function noteGone(owners: Ticket[], was: LastSeen | undefined): Promise<void> {
    const its = new Set(ownersOf(owners, was?.branch ?? null))
    for (const owner of owners) {
      const saved = await d.store.update(owner.id, (t) => {
        if (t.worktreePath !== owner.worktreePath) return t
        const next: Ticket = { ...t }
        if (next.setupPendingFor === t.worktreePath) delete next.setupPendingFor
        return its.has(owner) ? { ...next, ...(was && { lastSeen: was }), folderRemoved: true, madeAgain: undefined, updatedAt: d.now() } : next
      })
      if (its.has(owner)) d.changed(saved)
    }
  }

  /** The folder that this done ticket has for itself, in the app's own place. `reason`: it stays, whatever is in it. Undefined: there is none. */
  async function folderOf(ticketId: string, tickets: Ticket[]): Promise<{ repo: string; path: string } | Refused | undefined> {
    const t = tickets.find((x) => x.id === ticketId)
    if (!t?.done || t.repoPath === undefined || t.worktreePath === undefined || t.folderRemoved || !hasOwnFolder(t) || isTakenOver(t)) return undefined
    const { repoPath: repo, worktreePath: path } = t
    // Of one that is gone git can still have what was staged. Resume brings that back, and a removal would throw it away.
    if (await isFree(path)) return undefined
    if (await takenBy(t, tickets)) return undefined
    for (const other of tickets) {
      if (other.id === t.id || other.done || other.mergedInto !== undefined || other.folderRemoved || other.worktreePath === undefined) continue
      if (await samePath(other.worktreePath, path)) return { ok: false, reason: `${other.key} works in it too` }
    }
    return (await isManaged(repo, path)) ? { repo, path } : { ok: false, reason: 'it is not in .claude/worktrees, so the app could not make it again' }
  }
  /** As `folderOf()`, from the files of all tickets as they are now. One that cannot be read may say something else. */
  async function folderNow(ticketId: string): Promise<{ repo: string; path: string } | Refused | undefined> {
    const { tickets, unread } = await d.store.listWithUnread()
    const its = await folderOf(ticketId, tickets)
    return its && !('ok' in its) && unread[0] !== undefined ? { ok: false, reason: `${unread[0]} cannot be read now, and that ticket may work in it too` } : its
  }

  const refused = (reason: string | undefined): Refused | undefined => (reason === undefined ? undefined : { ok: false, reason })
  type MayGo = Exclude<Seen, { stays: string }>
  /** All that speaks against taking something away from a folder that nobody looks into, as it is now: asked right before each such step. */
  async function against({ ticketId, isStill }: Unseen, repo: string, path: string): Promise<Refused | MayGo> {
    // By the files of all tickets once more: this one, or another with the same folder, can have been opened meanwhile.
    const its = await folderNow(ticketId)
    if (its === undefined) return NOT_WANTED
    if ('ok' in its) return its
    const who = refused(await d.whoIsIn.claude(path))
    if (who) return who
    // What is on the disk last: from here on it must not change any more.
    const seen = await onlyHere(repo, path)
    if ('stays' in seen) return { ok: false, reason: seen.stays }
    return (await isStill()) ? seen : NOT_WANTED
  }
  /** Right before git deletes: comparing all of it took a while, and an editor can have saved meanwhile. */
  async function lastLook({ isStill }: Unseen, seen: MayGo): Promise<string | undefined> {
    try {
      if (!(await isStill())) return NOT_WANTED.reason
      return (await seen.isAsItWas()) ? undefined : HAS_CHANGED
    } catch {
      return CANNOT_TELL
    }
  }
  /** Whatever fails on the way keeps the folder. */
  async function orStays<T>(work: () => Promise<T>): Promise<T | Refused> {
    try {
      return await work()
    } catch {
      return { ok: false, reason: CANNOT_TELL }
    }
  }

  async function usersIn(tickets: Ticket[], repo: string, path: string): Promise<Refused | undefined> {
    const users = await usersFolderAt(tickets, repo, path)
    if (!users) return undefined
    return { ok: false, reason: users.how === 'is' ? `is your own folder, in which you had begun ${users.key}; the app never removes it` : `your own folder is inside it (${users.key}), and the app never removes that` }
  }
  async function ownersAt(tickets: Ticket[], target: string): Promise<Ticket[]> {
    const owners: Ticket[] = []
    for (const t of tickets) if (t.worktreePath && (await realPathOf(t.worktreePath)) === target) owners.push(t)
    return owners
  }

  async function remove(repo: string, path: string, { said, withoutCleanup }: RemoveOptions = {}, unseen?: Unseen): Promise<DoneRemoval> {
    // The folder may be gone: its ticket is found all the same.
    const target = await realPathOf(path)
    const { tickets, unread } = await d.store.listWithUnread()
    // First of all, and also when that ticket works elsewhere by now.
    const users = await usersIn(tickets, repo, path)
    if (users) return users
    const owners = await ownersAt(tickets, target)
    if (owners.length === 0 && !target.startsWith(join(repo, '.claude', 'worktrees') + sep)) return { ok: false, reason: 'is not inside .claude/worktrees and no ticket owns it' }
    const why = owners.length === 0 ? mayBeUsers(unread) : undefined
    // Both keep it; a session that works in it says more, and he can stop it.
    if (why !== undefined) return (await busyIn(target, owners)) ?? { ok: false, reason: why }
    if (isGoing(target)) return { ok: false, reason: 'is being removed already' }
    const inTheWay = async (): Promise<Refused | undefined> => (await busyIn(target, owners)) ?? (await untoldIn(repo, path, said, unseen !== undefined))
    return whileGoing(target, async () => {
      // Never delete the folder a live session works in (I7), nor what is half done in it: the window's list may be old.
      const first = await inTheWay()
      if (first) return first
      return d.withoutSide(owners.map((t) => t.id), async () => {
        const settings = await findRepoSettings(await d.store.readSettings(), repo)
        const isLeftOut = withoutCleanup === true && failed.has(target)
        const isSetUpAgain = Boolean(settings?.setupCommand) && owners.length > 0
        /** What stays has been torn down, wholly or in part. */
        const stays = (r: Refused): Refused => ({ ...r, reason: `${r.reason}. The clean-up command has run already${isSetUpAgain ? ', so the next Resume runs the setup command again' : ''}` })

        const command = commandOf(settings)
        const before = unseen && command !== undefined ? await against(unseen, repo, path) : undefined
        if (before && 'ok' in before) return before
        if (unseen && command !== undefined && command !== unseen.told) return { ok: false, reason: NOT_TOLD, runs: command }
        const cleaned = isLeftOut ? undefined : await cleanUp(repo, path, owners, settings, unseen !== undefined)
        if (cleaned && !cleaned.ok) return cleaned
        if (cleaned && (await isGone(repo, path))) {
          failed.delete(target)
          await noteGone(owners, cleaned.was)
          return { ok: true, ...(before && without(before.goes, settings)) }
        }
        if (cleaned && !cleaned.run.ok) {
          failed.add(target)
          return { ok: false, reason: `${CLEANUP_FAILED}${isSetUpAgain ? '. The next Resume runs the setup command again' : ''}`, cleanup: plainParagraphs(cleaned.run.output).trim().slice(-OUTPUT_TAIL) }
        }
        const hasRun = isLeftOut || cleaned !== undefined
        // It can take minutes: a session or a rebase can have begun meanwhile. All else git looks at once more.
        let since = await inTheWay()
        let last: (() => Promise<string | undefined>) | undefined
        /** Before the command, which can have taken some of it away. */
        let goes = before?.goes
        // Programs only here: the clean-up command may have ended them.
        if (unseen) since ??= refused(await d.whoIsIn.programs(target))
        if (!since && unseen) {
          const said = await orStays(() => against(unseen, repo, path))
          if ('ok' in said) since = said
          else {
            last = () => lastLook(unseen, said)
            goes ??= said.goes
          }
        }
        if (since) return hasRun ? stays(since) : since
        const result = await removeWorktree(repo, path, last)
        if (!result.ok) {
          const refusal = inWords(result, unseen !== undefined, NOT_DELETED)
          return hasRun ? stays(refusal) : refusal
        }
        failed.delete(target)
        await noteGone(owners, result.was)
        return { ok: true, ...(goes && without(goes, settings)) }
      })
    })
  }

  return {
    remove: (repo, path, o) => remove(repo, path, o),

    mayGo: (ticketId) =>
      orStays(async () => {
        const its = await folderNow(ticketId)
        if (its === undefined || 'ok' in its) return its
        const { repo, path } = its
        const target = await realPathOf(path)
        const tickets = await d.store.listAll()
        // Not who works in it: its own session has only just been told to end.
        const first = (await usersIn(tickets, repo, path)) ?? (await busyIn(target, await ownersAt(tickets, target), ticketId)) ?? (await untoldIn(repo, path, undefined, true))
        if (first) return first
        const seen = await onlyHere(repo, path)
        if ('stays' in seen) return { ok: false, reason: seen.stays }
        const git = await whyItStays(repo, path)
        if (!git.ok) return inWords(git, true, CANNOT_TELL)
        const settings = await findRepoSettings(await d.store.readSettings(), repo)
        const runs = commandOf(settings)
        return { ok: true, ...(runs !== undefined && { runs }), ...without(seen.goes, settings) }
      }),

    removeOf: (ticketId, isStill, told) =>
      orStays(async () => {
        const its = await folderNow(ticketId)
        if (its === undefined || 'ok' in its) return its
        try {
          return await remove(its.repo, its.path, {}, { ticketId, isStill, told })
        } catch (e) {
          // It can be the note about it that failed. Resume finds out by itself that the folder is gone.
          if (await isGone(its.repo, its.path)) return { ok: true }
          throw e
        }
      }),

    folderOfDone: async (ticketId, tickets) => {
      const its = await folderOf(ticketId, tickets).catch(() => undefined)
      return its === undefined || 'ok' in its ? undefined : its.path
    }
  }
}
