import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { usersFolder, type Ticket } from '@shared/ticket'
import { programEnv } from './binaries'
import type { TicketStore } from './store/ticketStore'

export interface OpenFileDeps {
  store: TicketStore
  /** Never run through a shell. */
  execFile(file: string, args: string[]): Promise<void>
  openPath(path: string): Promise<string>
  platform: NodeJS.Platform
  /** True when the file has any execute bit; `shell.openPath` would run it. */
  isExecutable(path: string): Promise<boolean>
  /** Defaults to the user's own. */
  home?: string
}

const real = (p: string): Promise<string> => realpath(p).catch(() => p)

/**
 * What Linux may open by file type without an editor command (M11): text and code only (no html, htm or xml: a browser would render and run them). The desktop picks the program by
 * MIME type, so a .desktop or .jar file could launch something; those need the user's own editor command.
 */
const TEXT_EXTENSIONS = new Set(
  (
    'txt md markdown rst adoc json jsonc json5 yaml yml toml ini cfg conf env csv tsv log css scss sass less ' +
    'js mjs cjs jsx ts mts cts tsx vue svelte py pyi rb go rs java kt kts scala swift m mm c h cc cpp cxx hpp hh cs fs ' +
    'php pl lua r dart ex exs erl hs clj sql graphql gql proto tf hcl gradle properties diff patch'
  ).split(' ')
)
export const NEEDS_EDITOR = 'Set an editor command in Settings to open this file'
const exists = (p: string): Promise<string | null> => realpath(p).then((r) => r, () => null)

function inside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
}

/** For a file in a ticket's folder that is gone: the same file in the main checkout, as for a ticket without a folder. */
async function inRepo(path: string, tickets: Ticket[]): Promise<string | null> {
  for (const t of tickets) {
    if (!t.worktreePath || !t.repoPath || !inside(t.worktreePath, path) || (await exists(t.worktreePath)) !== null) continue
    const target = await exists(join(t.repoPath, relative(t.worktreePath, path)))
    if (target !== null) return target
  }
  return null
}

/**
 * Whether a file is of this ticket: in its folder or in its repo, and there not in the folder of another ticket. Those lie inside the repo, so the
 * innermost folder around the file says whose it is, and one of `.claude/worktrees` that no ticket has is nobody's. Where the file really
 * lies counts, as when it is opened.
 */
export function createIsOwnFile(list: () => Promise<Ticket[]>): (ticketId: string, path: unknown) => Promise<boolean> {
  return async (ticketId, path) => {
    if (typeof path !== 'string' || !isAbsolute(path)) return false
    const tickets = await list()
    const own = tickets.find((t) => t.id === ticketId)
    if (!own) return false
    const target = (await exists(path)) ?? (await inRepo(path, [own])) ?? resolve(path)
    const around = async (root: string | undefined): Promise<number> => {
      if (root === undefined) return 0
      for (const r of [await real(root), resolve(root)]) if (inside(r, target)) return relative(r, target).length + 1
      return 0
    }
    // The fewer characters are left behind a folder, the nearer it is.
    const its = (await Promise.all([own.worktreePath, own.repoPath].map(around))).filter((n) => n > 0)
    if (its.length === 0) return false
    const nearest = Math.min(...its)
    const others = await Promise.all(tickets.filter((t) => t.id !== ticketId).map((t) => around(t.worktreePath)))
    if (others.some((n) => n > 0 && n < nearest)) return false
    const inIts = await around(own.worktreePath)
    if (inIts > 0 && own.worktreePath !== own.repoPath) return true
    return own.repoPath === undefined || (await around(join(own.repoPath, '.claude', 'worktrees'))) === 0
  }
}

const execFileAsync = promisify(execFile)

/** The real `execFile`: with the PATH Claude Code gets, so an editor command like `code` is found from a Finder launch too (M6). */
export async function runEditor(file: string, args: string[]): Promise<void> {
  await execFileAsync(file, args, { env: programEnv() })
}

/** Opens a file in the user's editor, only if it lives in a configured repo or a ticket worktree. */
export function createOpenFile(deps: OpenFileDeps): (path: string, line?: number) => Promise<void> {
  return async (path, line) => {
    if (!isAbsolute(path)) throw new Error('Not allowed')
    const tickets = await deps.store.list()
    const target = (await exists(path)) ?? (await inRepo(path, tickets))
    if (target === null) throw new Error('File not found')
    const settings = await deps.store.readSettings()
    // A session can have been begun in the home folder: that one opens nothing, or a ticket would open keys and mail.
    const home = await real(deps.home ?? homedir())
    const roots = settings.repos.map((r) => r.path)
    for (const t of tickets) {
      const isWide = usersFolder(t) !== undefined && t.worktreePath !== undefined && inside(await real(t.worktreePath), home)
      if (t.worktreePath && !isWide) roots.push(t.worktreePath)
    }
    let allowed = false
    for (const r of roots) {
      if (isAbsolute(r) && inside(await real(r), target)) allowed = true
    }
    if (!allowed) throw new Error('Not allowed')

    if (settings.editorCommand) {
      await deps.execFile(settings.editorCommand, ['-g', line ? `${target}:${line}` : target])
    } else if (deps.platform === 'darwin') {
      // -t opens in the default text editor and never launches the file as an app.
      await deps.execFile('open', ['-t', target])
    } else if (deps.platform === 'linux') {
      if (await deps.isExecutable(target)) throw new Error('Not allowed')
      if (!TEXT_EXTENSIONS.has(extname(target).slice(1).toLowerCase())) throw new Error(NEEDS_EDITOR)
      const failure = await deps.openPath(target)
      if (failure) throw new Error(failure)
    } else {
      throw new Error('Not allowed')
    }
  }
}
