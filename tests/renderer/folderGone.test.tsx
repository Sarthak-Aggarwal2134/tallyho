// Each text about a folder that is gone, as it is read: from what main finds to the words and the buttons.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Blocked, FolderLook, Restorable } from '@shared/restore'
import type { Ticket } from '@shared/ticket'
import { DEMO_FOLDERS, demoFolder } from '../../src/renderer/src/preview/demoFolders'
import { startAgainWith } from '../../src/renderer/src/terminal/FolderGone'
import { StartProblemView } from '../../src/renderer/src/terminal/StartProblemView'

afterEach(cleanup)

const ticket: Ticket = { id: 'A', source: 'manual', key: 'ABC-12', title: 'Search', createdAt: 1, updatedAt: 1, done: false, sessionId: 's' }
const year = new Date().getFullYear()
const at = new Date(year, 0, 2, 12).getTime()
const gone = (over: Partial<Restorable> = {}): Restorable => ({ is: 'gone', seal: 'x', way: 'branch', folder: '.claude/worktrees/ABC-12', branch: 'abc-12-search', commit: { id: 'a1b2c3d', at }, staged: 0, ...over })

/** The title, what is said, and the buttons. */
function read(folder: FolderLook): { title: string; said: string[]; buttons: string[] } {
  cleanup()
  const { container } = render(<StartProblemView ticket={ticket} problem={{ message: 'The working folder is gone', folder }} />)
  return {
    title: container.querySelector('.term-problem-title')?.textContent ?? '',
    said: [...container.querySelectorAll('.term-problem-reason li, .term-problem-reason p, .term-problem-reason pre')].map((el) => el.textContent ?? ''),
    buttons: screen.getAllByRole('button').map((b) => b.textContent ?? '')
  }
}
const LOST = 'Does not come back: changes that were never committed, and files that git ignores, such as .env. The app cannot tell whether there were any.'
const TOLD = 'Claude is told with your next message that the folder was made again.'

describe('a folder that can be made again', () => {
  it('that git still lists: with what was staged, and what a new start would give up', () => {
    expect(read(gone({ way: 'listed', staged: 2, halfDone: 'rebase', setupCommand: 'npm ci' }))).toEqual({
      title: "This ticket's folder is gone: .claude/worktrees/ABC-12",
      said: [
        'Comes back: the branch abc-12-search with its last commit (a1b2c3d, 2 Jan), 2 staged files, the rebase that is half done, and this conversation.',
        'Does not come back: changes that were never committed or staged, and files that git ignores, such as .env. The app cannot tell whether there were any.',
        'If the folder is in the Trash, put it back instead: then nothing is lost.',
        'Start again would give up 2 staged files and the rebase that is half done.',
        `The setup command runs again: npm ci. ${TOLD}`
      ],
      buttons: ['Restore and resume', 'Start again', 'Dismiss']
    })
    expect(read(gone({ way: 'listed', staged: 1 })).said[0]).toContain(', 1 staged file, and this conversation.')
  })

  it('that git has forgotten: no word of staged files or the Trash, which cannot help then', () => {
    const { said } = read(gone())
    expect(said).toEqual(['Comes back: the branch abc-12-search with its last commit (a1b2c3d, 2 Jan) and this conversation.', LOST, TOLD])
  })

  it.each<[string, Partial<Restorable>, string]>([
    ['a branch that has moved', { commit: { id: 'd4e5f6a', at }, lastSeen: { id: 'a1b2c3d', isIn: true } }, 'The app last saw it at a1b2c3d. It is now at d4e5f6a.'],
    ['one that has lost that commit', { commit: { id: 'd4e5f6a', at }, lastSeen: { id: 'a1b2c3d', isIn: false } }, 'The app last saw it at a1b2c3d. It is now at d4e5f6a, and a1b2c3d is not in it.'],
    ['one on origin', { way: 'origin' }, 'The branch is only on origin. It comes back as it was at your last fetch.'],
    ['one that was deleted', { way: 'commit' }, 'The branch was deleted. It is made again at the last commit the app saw (a1b2c3d, 2 Jan). Later commits are not in it.'],
    ['one of which origin lacks the last commit', { way: 'commit', onOrigin: { id: 'e5f6a7b', at: new Date(year, 0, 1, 12).getTime() } }, 'The branch was deleted here. It is made again at the last commit the app saw (a1b2c3d, 2 Jan), which the branch on origin does not have. That one is at e5f6a7b, 1 Jan, as of your last fetch, and stays as it is. Commits that only origin has are not in yours.'],
    ['submodules', { hasSubmodules: true }, 'Submodules come back empty: run git submodule update --init in the folder.'],
    ['a conversation that is old', { isOld: true }, 'Claude Code may have deleted this conversation: it keeps them for 30 days unless you changed that.']
  ])('says so for %s', (_n, over, words) => {
    expect(read(gone(over)).said).toContain(words)
  })

  it('a commit without a branch, of another year', () => {
    const { said } = read(gone({ way: 'commit', branch: undefined, commit: { id: 'a1b2c3d', at: new Date(year - 1, 0, 2, 12).getTime() } }))
    expect(said).toEqual([`Comes back: the last commit (a1b2c3d, 2 Jan ${year - 1}), on no branch as before, and this conversation.`, LOST, TOLD])
  })
})

it('Start again begins with a new branch where the old one is nowhere, and not where origin has it', () => {
  expect(startAgainWith(ticket, gone({ way: 'commit' }))?.mode).toBe('new-branch')
  expect(startAgainWith(ticket, gone({ way: 'commit', onOrigin: { id: 'e5f6a7b', at } }))).toBeUndefined()
})

describe('a folder that cannot', () => {
  const branch = 'abc-12-search'
  it.each<[Blocked, string, string[]]>([
    [{ is: 'blocked', why: 'no-commit', branch }, 'The branch abc-12-search is gone, and the app knows no commit of it that is still in this repo. If it is on a server, fetch it, then try again.', ['Try again', 'Start again']],
    [{ is: 'blocked', why: 'no-commit' }, 'The folder was on no branch, and the app knows no commit of it that is still in this repo.', ['Try again', 'Start again']],
    [{ is: 'blocked', why: 'open-elsewhere', branch, folder: '/r/x', key: 'ABC-9' }, 'The branch abc-12-search is open in /r/x (ABC-9). Switch that folder to another branch, then try again.', ['Try again']],
    [{ is: 'blocked', why: 'open-elsewhere', branch, folder: '/r/x', isMissing: true }, 'The branch abc-12-search is open in /r/x, and that folder is gone too. Bring it back, or remove it in Worktrees, then try again.', ['Try again']],
    [{ is: 'blocked', why: 'occupied', path: '/r/x' }, "Something else is at /r/x. It is not this ticket's worktree, so nothing was changed. Move it away, then try again.", ['Try again']],
    [{ is: 'blocked', why: 'occupied', path: '/r/x', key: 'ABC-9' }, '/r/x is the folder of ABC-9 now, so nothing was changed. You can give this ticket another worktree in Worktrees, with Adopt.', ['Try again']],
    [{ is: 'blocked', why: 'no-repo', path: '/r' }, 'The repo is not at /r. If you moved it, move it back. If it is on a drive, connect it. Then try again.', ['Try again']],
    [{ is: 'blocked', why: 'outside', said: 'Connect the drive.' }, 'Connect the drive.', ['Try again', 'Start again']]
  ])('%o', (folder, words, buttons) => {
    expect(read(folder)).toEqual({ title: "Couldn't resume", said: [words], buttons: [...buttons, 'Dismiss'] })
  })
})

describe('a folder that git was stopped in', () => {
  const FIRST = ['Git was stopped while it made the folder, so it is only half made: /r/x. Nothing was changed now, and Claude Code was not started in it.', 'If git may still be at work there, wait a minute, then try again.']
  const half = { is: 'blocked', why: 'half-made', path: '/r/x' } as const

  it('has the way out to copy, a line each, and no new start, which would go there too', () => {
    expect(read({ ...half, commands: ["ls -la '/r/x'", "rm -r '/r/x'"] })).toEqual({
      title: "Couldn't resume",
      said: [...FIRST, 'If not, run these lines in a terminal, one after the other, then try again. The first shows what is in the folder, and the second deletes it.', "ls -la '/r/x'\nrm -r '/r/x'"],
      buttons: ['Try again', 'Dismiss']
    })
  })

  it('its lines are reached by keyboard, and have a name', () => {
    read({ ...half, commands: ["rm -r '/r/x'"] })
    const lines = screen.getByRole('region', { name: 'Lines to run' })
    expect([lines.textContent, lines.tabIndex]).toEqual(["rm -r '/r/x'", 0])
  })

  it.each([
    ['files', 'There are files in it that git does not know'],
    ['work', 'Git still has a half done rebase or merge for it'],
    ['path', 'Its path has characters that cannot be shown']
  ] as const)('has none, and says why, when %s stands against it', (keeps, words) => {
    const { said } = read({ ...half, keeps })
    expect(said).toEqual([...FIRST, expect.stringContaining(words)])
    expect(said[2]).toContain('the app gives no command')
  })

  it('says of one that is gone that it would come back empty, and what is lost already', () => {
    const { said, buttons } = read({ ...half, isGone: true, commands: ["git -C '/r' worktree remove '/r/x'"] })
    expect(said).toEqual([
      'Git still lists the folder, but no longer has the list of the files in it, so it would come back empty: /r/x. Nothing was changed.',
      'Run these lines in a terminal, one after the other, then try again. Git then forgets the folder, and it can be made anew from its branch. What was staged in it cannot be brought back.',
      "git -C '/r' worktree remove '/r/x'"
    ])
    expect(buttons).toEqual(['Try again', 'Dismiss'])
  })
})

describe('the preview', () => {
  it('has every case, with words for each', () => {
    const seen = new Set(DEMO_FOLDERS.map((name) => JSON.stringify(read(demoFolder(name, ticket, Date.now())).said)))
    // `setup` begins as `listed` does, and `changed` as one of the others with a setup command.
    expect(seen.size).toBe(DEMO_FOLDERS.length - 1)
    expect(read(demoFolder('changed', ticket, Date.now(), true)).said.join()).toContain('It is now at')
  })
})
