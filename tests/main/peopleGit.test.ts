// With a real git: the words that came with a change, whether quoted words are in the code, and whether a file is still the one that was read.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { git } from '../../src/main/git/git'
import { createWordLook, messagesOf, printOf } from '../../src/main/people/peopleGit'

let folder: string
let since: string
const commit = (message: string): Promise<string> => git(folder, ['-c', 'user.name=Robin', '-c', 'user.email=robin@shop.example', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', message])
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'td-peoplegit-'))
  await git(folder, ['init', '-q', '-b', 'main'])
  await writeFile(join(folder, 'refund.ts'), "refuse('card not found')\nif (a.b === 1) pay()\n")
  await writeFile(join(folder, '.gitignore'), 'ignored.ts\n')
  await writeFile(join(folder, 'ignored.ts'), 'never committed\n')
  await git(folder, ['add', '.'])
  await commit('The shop')
  since = (await git(folder, ['rev-parse', 'HEAD'])).trim()
  await writeFile(join(folder, 'new.ts'), "say('-- more than was paid')\n")
})
afterAll(() => rm(folder, { recursive: true, force: true }))

describe('the message of a change', () => {
  it('is that of the ticket\'s own commits, without who worked on them, and empty before the first', async () => {
    expect(await messagesOf(folder, since)).toBe('')
    await commit('Refund printed cards\n\nThey have another number.\n\nCo-authored-by: Robin <robin@shop.example>')
    await commit('Test it')
    expect(await messagesOf(folder, since)).toBe('Test it\n\nRefund printed cards\n\nThey have another number.')
  })
})

describe('quoted words', () => {
  it('are in a file that git knows or that is new, as they are, and never a pattern or a flag', async () => {
    const look = createWordLook(folder)
    expect(await Promise.all(['card not found', '-- more than was paid', '-- more', 'card.*found', 'a.b', 'aXb', 'never committed', 'Card not found', '--help'].map(look))).toEqual([true, true, true, false, true, false, false, false, false])
  })
  it('are not known where there is no git', async () => {
    expect(await createWordLook(join(folder, 'none'))('x')).toBeUndefined()
  })
})

describe('the print of a file', () => {
  it('is the same for the same text alone, and none for a file that is gone or was written since', async () => {
    const [a, now] = [await printOf(folder, 'refund.ts'), Date.now()]
    expect(await printOf(folder, 'refund.ts', now + 60_000)).toBe(a)
    expect(await printOf(folder, 'refund.ts', now - 60_000)).toBeUndefined()
    await writeFile(join(folder, 'refund.ts'), 'another\n')
    expect(await printOf(folder, 'refund.ts')).not.toBe(a)
    expect([await printOf(folder, 'none.ts'), await printOf(folder, '.')]).toEqual([undefined, undefined])
  })
})
