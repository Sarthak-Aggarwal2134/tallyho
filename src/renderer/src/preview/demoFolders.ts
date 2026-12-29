// What became of a folder that is gone, for `?folder=<name>` in the preview: every text that the panel can show.
import type { FolderLook, Restorable } from '@shared/restore'
import type { Ticket } from '@shared/ticket'

const DAY = 24 * 60 * 60 * 1000
const LAST = 'a1b2c3d'
const NEWER = 'd4e5f6a'

export const DEMO_FOLDERS = ['listed', 'rebase', 'forgotten', 'moved', 'origin', 'unpushed', 'deleted', 'detached', 'submodules', 'old', 'no-commit', 'open', 'open-gone', 'occupied', 'taken', 'no-repo', 'outside', 'half', 'half-files', 'half-work', 'half-path', 'half-gone', 'back', 'changed', 'setup'] as const
export type DemoFolder = (typeof DEMO_FOLDERS)[number]
export const isDemoFolder = (name: string | null): name is DemoFolder => (DEMO_FOLDERS as readonly string[]).includes(name ?? '')

export const DEMO_SETUP_FAILS = 'Setup command failed:\nnpm ci\nnpm error code ENOTFOUND\nnpm error network request to https://registry.example.com failed'

/** `isSecond`: after a click on "Restore and resume". */
export function demoFolder(name: DemoFolder, t: Ticket, now: number, isSecond = false): FolderLook {
  const [path, repo, branch] = [t.worktreePath ?? '/work/app', t.repoPath ?? '/work/app', t.branch ?? 'main']
  const gone = (over: Partial<Restorable>): Restorable => ({
    is: 'gone',
    seal: '0'.repeat(64),
    way: 'branch',
    folder: `.claude/worktrees/${t.key}`,
    branch,
    commit: { id: LAST, at: now - 4 * DAY },
    staged: 0,
    setupCommand: 'npm ci',
    ...over
  })
  switch (name) {
    case 'listed':
    case 'setup':
      return gone({ way: 'listed', staged: 2 })
    case 'rebase':
      return gone({ way: 'listed', branch: undefined, staged: 1, halfDone: 'rebase' })
    case 'forgotten':
      return gone({ setupCommand: undefined })
    case 'moved':
      return gone({ commit: { id: NEWER, at: now - DAY }, lastSeen: { id: LAST, isIn: false } })
    case 'origin':
      return gone({ way: 'origin' })
    case 'unpushed':
      return gone({ way: 'commit', onOrigin: { id: '7c8d9e0', at: now - 6 * DAY } })
    case 'deleted':
      return gone({ way: 'commit' })
    case 'detached':
      return gone({ way: 'commit', branch: undefined })
    case 'submodules':
      return gone({ hasSubmodules: true })
    case 'old':
      return gone({ commit: { id: LAST, at: now - 40 * DAY }, isOld: true })
    case 'changed':
      return isSecond ? gone({ commit: { id: NEWER, at: now - DAY }, lastSeen: { id: LAST, isIn: true } }) : gone({})
    case 'no-commit':
      return { is: 'blocked', why: 'no-commit', branch }
    case 'open':
      return { is: 'blocked', why: 'open-elsewhere', branch, folder: `${repo}/.claude/worktrees/SHOP-9`, key: 'SHOP-9' }
    case 'open-gone':
      return { is: 'blocked', why: 'open-elsewhere', branch, folder: '/Volumes/Spare/checkout-fix', isMissing: true }
    case 'occupied':
      return { is: 'blocked', why: 'occupied', path }
    case 'taken':
      return { is: 'blocked', why: 'occupied', path, key: 'SHOP-9' }
    case 'no-repo':
      return { is: 'blocked', why: 'no-repo', path: repo }
    case 'outside':
      return {
        is: 'blocked',
        why: 'outside',
        said: `${branch} has a worktree, but its folder is gone: /Volumes/Spare/checkout-fix. If it is on a drive, connect it. If you deleted it, run “git worktree remove '/Volumes/Spare/checkout-fix'” in the repo. Then start again.`
      }
    case 'half': {
      // As long as real ones are.
      const long = '/Users/robin/Projects/customers/web-shop'
      const its = `${long}/.claude/worktrees/${t.key}`
      return { is: 'blocked', why: 'half-made', path: its, commands: [`ls -la '${its}'`, `rm -r '${its}'`, `git -C '${long}' worktree unlock '${its}'`, `git -C '${long}' worktree remove '${its}'`] }
    }
    case 'half-files':
      return { is: 'blocked', why: 'half-made', path, keeps: 'files' }
    case 'half-work':
      return { is: 'blocked', why: 'half-made', path, keeps: 'work' }
    case 'half-path':
      return { is: 'blocked', why: 'half-made', path, keeps: 'path' }
    case 'half-gone':
      return { is: 'blocked', why: 'half-made', path, isGone: true, commands: [`git -C '${repo}' worktree remove '${path}'`] }
    case 'back':
      return { is: 'there' }
  }
}
