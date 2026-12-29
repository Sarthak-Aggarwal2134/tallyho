// What Resume says and does when a ticket's folder is gone (docs/specs/2026-12-25-restore-folder-design.md). Main reads it from git,
// and the window shows it. Names, paths and commands are cleaned and one line long here: main works with its own.

export interface ShownCommit {
  /** Short, as people read it. */
  id: string
  /** When it was made. */
  at: number
}

export const HALF_DONE = ['rebase', 'merge', 'cherry-pick', 'revert'] as const
export type HalfDone = (typeof HALF_DONE)[number]

export interface Restorable {
  is: 'gone'
  /** Stands for all that is shown here. A click on anything else than what main finds then does nothing. */
  seal: string
  /**
   * `listed`: git still lists the folder, with what was staged in it. Otherwise git has forgotten it, and it is made anew: `branch`,
   * on the branch as it is now; `origin`, on a new local branch from the one on origin; `commit`, from the last commit the app saw,
   * also when origin has the branch without that commit.
   */
  way: 'listed' | 'branch' | 'origin' | 'commit'
  folder: string
  /** Absent: the commit alone, without a branch, as it was. */
  branch?: string
  commit: ShownCommit
  /** How many files are staged. Of `listed` alone. */
  staged: number
  halfDone?: HalfDone
  /** It has some, and git leaves their folders empty. */
  hasSubmodules?: true
  /** Where the app last saw the branch, when it is elsewhere now. `isIn`: what it has now has that commit too. */
  lastSeen?: { id: string; isIn: boolean }
  /** Where origin's branch is, when it is passed over as it lacks `commit`. */
  onOrigin?: ShownCommit
  setupCommand?: string
  /** The conversation was last used so long ago that Claude Code may have deleted it. */
  isOld?: true
}

/**
 * Git lists the folder as a worktree, but not the files in it: it was stopped while it made it, or is at it still. For git every file
 * would be a deleted one there, so nothing starts in it, and the app itself deletes nothing.
 */
export interface HalfMade {
  why: 'half-made'
  path: string
  /** The folder itself is gone, or empty. */
  isGone?: true
  /** The way out, a line each, for the user to run. Absent when `keeps` says what stands against it. */
  commands?: string[]
  /** `files`: there are some that git does not know, or that were edited. `work`: git has some that would go too. `path`: it cannot be shown. */
  keeps?: 'files' | 'work' | 'path'
}

export type Blocked = { is: 'blocked' } & (
  | { why: 'no-commit'; branch?: string }
  /** `isMissing`: that folder is gone too. */
  | { why: 'open-elsewhere'; branch: string; folder: string; key?: string; isMissing?: true }
  /** `key`: it is the folder of that ticket by now. */
  | { why: 'occupied'; path: string; key?: string }
  | { why: 'no-repo'; path: string }
  | HalfMade
  /** `said`: what to do, as it is shown. */
  | { why: 'outside'; said: string }
)

/** `there`: it is back, so an ordinary Resume goes on in it. */
export type FolderLook = Restorable | Blocked | { is: 'there' }

/** `folder`: nothing was made, as this is what main finds now. */
export type RestoreResult<T> = { ok: true; ticket: T } | { ok: false; folder: FolderLook }

/** Claude Code keeps a conversation for 30 days unless the user changed that (its settings page, `cleanupPeriodDays`). */
export const KEPT_MS = 30 * 24 * 60 * 60 * 1000

/** What a Resume says when something else stands at the folder's place. `path` as the reader is to see it. */
export const somethingElseAt = (path: string): string => `Something else is at ${path}. It is not this ticket's worktree, so nothing was changed. Move it away, then try again.`

const KEPT: Record<NonNullable<HalfMade['keeps']>, string> = {
  files: 'There are files in it that git does not know, or that differ from the last commit. So the app gives no command to delete it. Look at them, and keep what you need.',
  work: 'Git still has a half done rebase or merge for it, or commits that are on no branch, and they would go with it. So the app gives no command here.',
  path: 'Its path has characters that cannot be shown, so the app gives no command here.'
}

/** What is said of such a folder, by Start too. The commands stand between the two parts. */
export function halfMadeWords(f: HalfMade): { before: string[]; commands: string[] } {
  const commands = f.commands ?? []
  const why = f.commands === undefined ? KEPT[f.keeps ?? 'files'] : undefined
  const before = f.isGone
    ? [
        `Git still lists the folder, but no longer has the list of the files in it, so it would come back empty: ${f.path}. Nothing was changed.`,
        why ?? 'Run these lines in a terminal, one after the other, then try again. Git then forgets the folder, and it can be made anew from its branch. What was staged in it cannot be brought back.'
      ]
    : [
        `Git was stopped while it made the folder, so it is only half made: ${f.path}. Nothing was changed now, and Claude Code was not started in it.`,
        'If git may still be at work there, wait a minute, then try again.',
        why ?? 'If not, run these lines in a terminal, one after the other, then try again. The first shows what is in the folder, and the second deletes it.'
      ]
  return { before, commands }
}
