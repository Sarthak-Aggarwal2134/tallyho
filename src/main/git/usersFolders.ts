// Whose a folder is that no ticket of the app has: one in which the user had begun a session himself, which was taken over. Remove, Adopt and a Start
// ask here, before they touch one. In `.claude/worktrees` stand those of Claude Code too, so the place alone says nothing.
import { sep } from 'node:path'
import { usersFolder, type Ticket } from '@shared/ticket'
import { entryOf, isOwnFolder, realPathOf, samePath } from './worktrees'

/** `is`: the folder itself. `holds`: his is somewhere in it, and would go along. `key`: of the ticket with which it came. */
export interface UsersFolder {
  key: string
  how: 'is' | 'holds'
}

export async function usersFolderAt(tickets: readonly Ticket[], repo: string, path: string): Promise<UsersFolder | undefined> {
  const target = await realPathOf(path)
  for (const t of tickets) {
    const folder = usersFolder(t)
    const its = folder === undefined ? undefined : await realPathOf(folder)
    if (its === target) return { key: t.key, how: 'is' }
    if (its?.startsWith(target + sep)) return { key: t.key, how: 'holds' }
  }
  // Git's own folder for a worktree keeps its name when that is moved.
  const marked = tickets.filter((t) => typeof t.takenOver?.entry === 'string')
  const entry = marked.length === 0 ? undefined : await entryOf(repo, path)
  if (entry === undefined) return undefined
  // Once his is removed git gives the name again. Where a start puts a ticket, and that one has it, it is the app's.
  for (const t of tickets) if (t.worktreePath !== undefined && t.takenOver === undefined && (await samePath(t.worktreePath, target)) && (await isOwnFolder(target, repo, t.key))) return undefined
  for (const t of marked) if (await samePath(t.takenOver!.entry!, entry)) return { key: t.key, how: 'is' }
  return undefined
}

/**
 * Why a folder without a ticket is left alone while a ticket cannot be read: that one may say that it is the user's own. `unread`: the files of such
 * tickets. Undefined when all can be read.
 */
export function mayBeUsers(unread: readonly string[]): string | undefined {
  const [first, ...more] = unread
  if (first === undefined) return undefined
  const files = more.length === 0 ? first : `${first} and ${more.length} more`
  return `has no ticket that the app can read, and ${files} cannot be read now. It may say that this folder is your own, so the app leaves it alone until ${more.length === 0 ? 'that file is' : 'those files are'} right`
}
