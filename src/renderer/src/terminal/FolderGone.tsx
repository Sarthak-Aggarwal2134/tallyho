import type { ReactNode } from 'react'
import type { StartOptions } from '@shared/ipc'
import { halfMadeWords, somethingElseAt, type Blocked, type FolderLook, type HalfMade, type Restorable, type ShownCommit } from '@shared/restore'
import type { Ticket } from '@shared/ticket'
import { dateLabel } from '../util/time'

/** "a1b2c3d, 21 Dec": the day alone, also for today. */
const commitWords = (c: ShownCommit): string => `${c.id}, ${dateLabel(c.at, Date.now()).replace(/, [^,]*$/, '')}`

const files = (n: number): string => `${n} staged ${n === 1 ? 'file' : 'files'}`

/** What only git's own entry for the folder has: a new folder would be without it. */
function heldParts(f: Restorable): string[] {
  return [...(f.staged > 0 ? [files(f.staged)] : []), ...(f.halfDone ? [`the ${f.halfDone} that is half done`] : [])]
}

function comesBack(f: Restorable): ReactNode {
  const what =
    f.branch === undefined ? (
      <>the last commit ({commitWords(f.commit)}), on no branch as before</>
    ) : (
      <>
        the branch <code>{f.branch}</code> with its last commit ({commitWords(f.commit)})
      </>
    )
  const held = heldParts(f)
  return (
    <>
      {what}
      {held.map((part) => `, ${part}`)}
      {held.length > 0 || f.branch === undefined ? ',' : ''} and this conversation.
    </>
  )
}

/** What is special about where it comes from. */
function caseWords(f: Restorable): ReactNode[] {
  const said: ReactNode[] = []
  if (f.way === 'origin') said.push('The branch is only on origin. It comes back as it was at your last fetch.')
  if (f.way === 'commit' && f.branch !== undefined) {
    said.push(
      f.onOrigin
        ? `The branch was deleted here. It is made again at the last commit the app saw (${commitWords(f.commit)}), which the branch on origin does not have. That one is at ${commitWords(f.onOrigin)}, as of your last fetch, and stays as it is. Commits that only origin has are not in yours.`
        : `The branch was deleted. It is made again at the last commit the app saw (${commitWords(f.commit)}). Later commits are not in it.`
    )
  }
  if (f.lastSeen) said.push(`The app last saw it at ${f.lastSeen.id}. It is now at ${f.commit.id}${f.lastSeen.isIn ? '' : `, and ${f.lastSeen.id} is not in it`}.`)
  return said
}

function GoneWords({ f }: { f: Restorable }) {
  const isListed = f.way === 'listed'
  const held = heldParts(f)
  return (
    <ul>
      <li>
        <strong>Comes back:</strong> {comesBack(f)}
      </li>
      {caseWords(f).map((words, i) => (
        <li key={i}>{words}</li>
      ))}
      <li>
        <strong>Does not come back:</strong> changes that were never committed{isListed ? ' or staged' : ''}, and files that git ignores, such as .env. The app cannot tell whether there were any.
      </li>
      {f.hasSubmodules && (
        <li>
          Submodules come back empty: run <code>git submodule update --init</code> in the folder.
        </li>
      )}
      {/* Only while git lists the folder does one that is put back work again. */}
      {isListed && <li>If the folder is in the Trash, put it back instead: then nothing is lost.</li>}
      {held.length > 0 && <li>Start again would give up {held.join(' and ')}.</li>}
      <li>
        {f.setupCommand !== undefined && (
          <>
            The setup command runs again: <code>{f.setupCommand}</code>.{' '}
          </>
        )}
        Claude is told with your next message that the folder was made again.
      </li>
      {f.isOld && <li>Claude Code may have deleted this conversation: it keeps them for 30 days unless you changed that.</li>}
    </ul>
  )
}

function blockedWords(b: Exclude<Blocked, HalfMade>): ReactNode {
  switch (b.why) {
    case 'no-commit':
      return b.branch === undefined ? (
        'The folder was on no branch, and the app knows no commit of it that is still in this repo.'
      ) : (
        <>
          The branch <code>{b.branch}</code> is gone, and the app knows no commit of it that is still in this repo. If it is on a server, fetch it, then try again.
        </>
      )
    case 'open-elsewhere':
      return (
        <>
          The branch <code>{b.branch}</code> is open in <code>{b.folder}</code>
          {b.key !== undefined && ` (${b.key})`}
          {b.isMissing ? ', and that folder is gone too. Bring it back, or remove it in Worktrees, then try again.' : '. Switch that folder to another branch, then try again.'}
        </>
      )
    case 'occupied':
      return b.key === undefined ? (
        somethingElseAt(b.path)
      ) : (
        <>
          <code>{b.path}</code> is the folder of {b.key} now, so nothing was changed. You can give this ticket another worktree in Worktrees, with Adopt.
        </>
      )
    case 'no-repo':
      return (
        <>
          The repo is not at <code>{b.path}</code>. If you moved it, move it back. If it is on a drive, connect it. Then try again.
        </>
      )
    case 'outside':
      return b.said
  }
}

/** Words, and the lines to copy as they are. */
function HalfMadeSaid({ f }: { f: HalfMade }) {
  const { before, commands } = halfMadeWords(f)
  return (
    <>
      {before.map((words) => (
        <p key={words}>{words}</p>
      ))}
      {/* Reached by keyboard, as a long line is scrolled. */}
      {commands.length > 0 && <pre tabIndex={0} role="region" aria-label="Lines to run">{commands.join('\n')}</pre>}
    </>
  )
}

/** What a Resume found of a folder that is gone: what comes back and what does not, or why it cannot be made again. */
export function FolderWords({ folder }: { folder: FolderLook }) {
  if (folder.is === 'gone') return <GoneWords f={folder} />
  if (folder.is === 'blocked' && folder.why === 'half-made') return <HalfMadeSaid f={folder} />
  return <p>{folder.is === 'there' ? 'The folder is there again, so nothing was made. Resume goes on in it.' : blockedWords(folder)}</p>
}

export function FolderTitle({ folder }: { folder: FolderLook }) {
  if (folder.is === 'there') return <>This ticket&apos;s folder is back</>
  if (folder.is === 'blocked') return <>Couldn&apos;t resume</>
  return (
    <>
      This ticket&apos;s folder is gone: <code>{folder.folder}</code>
    </>
  )
}

/** Whether a new start is of use: not while something stands in its way too. */
export const canStartAgain = (f: FolderLook): boolean => f.is === 'gone' || (f.is === 'blocked' && (f.why === 'no-commit' || f.why === 'outside'))

/** What the Start window begins with: where the ticket's branch is no more, also on origin, a new one. Otherwise what the ticket says. */
export function startAgainWith(t: Ticket, f: FolderLook): StartOptions | undefined {
  const isBranchGone = f.is === 'gone' ? f.way === 'commit' && f.onOrigin === undefined : f.is === 'blocked' && f.why === 'no-commit'
  return isBranchGone ? { mode: 'new-branch', repoPath: t.repoPath, model: t.model, effort: t.effort } : undefined
}
