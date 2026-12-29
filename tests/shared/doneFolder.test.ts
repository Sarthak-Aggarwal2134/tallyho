// What is said of the folder of a ticket that was marked done.
import { describe, expect, it } from 'vitest'
import { doneFoldersWords, doneFolderWords, staysWords } from '@shared/doneFolder'

describe('one line about one ticket', () => {
  it.each([
    [{ is: 'waits' }, 'Done. Its folder is removed in 10 seconds, the branch stays.'],
    [{ is: 'asks' }, 'Done. Remove its folder too? The branch stays.'],
    [{ is: 'asks', runs: 'docker compose down -v' }, 'Done. Remove its folder too? Your clean-up command “docker compose down -v” runs there first. The branch stays.'],
    [{ is: 'gone' }, 'Done. Its folder is removed, the branch stays.'],
    [{ is: 'stays', why: '2 files are not committed' }, 'Done. Its folder stays: 2 files are not committed.'],
    [{ is: 'stays', why: 'has 2 unpushed commits' }, 'Done. Its folder stays: it has 2 unpushed commits.'],
    [{ is: 'not-back', why: 'Something else is at /x. Move it away, then try again.' }, 'Open again. Its folder is not back: Something else is at /x. Move it away, then try again.']
  ] as const)('%j', (state, words) => expect(doneFolderWords(state)).toBe(words))
  it.each([
    [['node_modules'], 'without node_modules.'],
    [['.env', 'node_modules'], 'without .env and node_modules.'],
    [['.env', 'data', 'node_modules', 'dist'], 'without .env, data and 2 more.']
  ])('says before the folder goes, and as long as Undo is there, what that does not bring back: %j', (without, words) => {
    expect(doneFolderWords({ is: 'waits', without })).toBe(`Done. Its folder is removed in 10 seconds, the branch stays. Undo brings it back ${words}`)
    expect(doneFolderWords({ is: 'asks', without, runs: 'make clean' })).toBe(`Done. Remove its folder too? Your clean-up command “make clean” runs there first. The branch stays. Undo brings it back ${words}`)
    for (const is of ['going', 'gone'] as const) expect(doneFolderWords({ is, without }, 'A-1')).toMatch(new RegExp(`the branch stays\\. Undo brings it back ${words.replaceAll('.', '\\.')}$`))
  })
  it('names the ticket where it is not on screen', () => {
    expect(doneFolderWords({ is: 'gone' }, 'SHOP-198')).toBe('SHOP-198 is done. Its folder is removed, the branch stays.')
  })
  it('leaves a reason with a subject of its own as it is', () => {
    expect(staysWords('your clean-up command failed')).toBe('your clean-up command failed')
    expect(staysWords('only this folder has local.env, which git ignores')).toBe('only this folder has local.env, which git ignores')
  })
})

it('one line for all', () => {
  expect(doneFoldersWords([{ is: 'waits' }, { is: 'going' }, { is: 'gone' }, { is: 'stays', why: 'x' }])).toBe('4 tickets are done. 2 folders go in a moment, 1 folder is removed, 1 folder stays. The branches stay.')
  expect(doneFoldersWords([{ is: 'waits', without: ['node_modules'] }, { is: 'gone', without: ['.env', 'node_modules'] }, { is: 'stays', why: 'x' }])).toBe('3 tickets are done. 1 folder goes in a moment, 1 folder is removed, 1 folder stays. The branches stay. Undo brings them back without node_modules and .env.')
  expect(doneFoldersWords([{ is: 'gone' }, { is: 'comes-back' }])).toBe('1 ticket is done. 1 folder is removed, 1 folder is being put back. The branches stay.')
  expect(doneFoldersWords([{ is: 'asks' }, { is: 'asks' }])).toBe('2 tickets are done. 2 folders could be removed too. The branches stay.')
  expect(doneFoldersWords([{ is: 'asks', runs: 'make clean' }, { is: 'asks', runs: 'make clean' }, { is: 'gone' }])).toBe('3 tickets are done. 1 folder is removed, 2 folders could be removed too. Your clean-up command “make clean” runs there first. The branches stay.')
  expect(doneFoldersWords([{ is: 'asks', runs: 'make clean' }, { is: 'asks', runs: 'docker compose down' }])).toBe('2 tickets are done. 2 folders could be removed too. Your clean-up commands “make clean” and “docker compose down” run there first. The branches stay.')
})
