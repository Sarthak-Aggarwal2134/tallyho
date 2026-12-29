// Which files the window of a ticket's graph may have opened: those of its own ticket.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { createIsOwnFile } from '../../src/main/openFile'

let root: string
let tickets: Ticket[]
const isOwn = (id: string, path: unknown): Promise<boolean> => createIsOwnFile(async () => tickets)(id, path)
const at = (...parts: string[]): string => join(root, 'shop', ...parts)
const make = (id: string, over: Partial<Ticket>): Ticket => ({ id, source: 'manual', key: id, title: id, createdAt: 1, updatedAt: 1, done: false, repoPath: at(), ...over })

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-own-')))
  tickets = [make('T1', { worktreePath: at('.claude', 'worktrees', 'T1') }), make('T12', { worktreePath: at('.claude', 'worktrees', 'T12') }), make('N', { worktreePath: at(), startMode: 'no-copy' }), make('F', {}), make('X', { repoPath: join(root, 'other') })]
  for (const dir of [at('src'), ...['T1', 'T12', 'mine'].map((k) => at('.claude', 'worktrees', k)), join(root, 'other')]) {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'a.ts'), 'x')
  }
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

it.each(['T1', 'N', 'F'])('%s: a file of its folder or its repo, and none of the folder of another ticket, though that lies inside the repo', async (id) => {
  expect(await isOwn(id, at('src', 'a.ts'))).toBe(true)
  expect(await isOwn(id, at('.claude', 'worktrees', 'T1', 'a.ts'))).toBe(id === 'T1')
  for (const path of [at('.claude', 'worktrees', 'T12', 'a.ts'), at('.claude', 'worktrees', 'mine', 'a.ts'), join(root, 'other', 'a.ts'), at('..', 'other', 'a.ts'), 'src/a.ts', undefined]) expect(await isOwn(id, path), String(path)).toBe(false)
})

it('a link counts as the file that it leads to', async () => {
  await symlink(at('.claude', 'worktrees', 'T12', 'a.ts'), at('.claude', 'worktrees', 'T1', 'b.ts'))
  expect(await isOwn('T1', at('.claude', 'worktrees', 'T1', 'b.ts'))).toBe(false)
})

it('a file that is gone is of the ticket all the same, so that this is what is said; a folder that is gone has its files in the repo', async () => {
  expect(await isOwn('T1', at('.claude', 'worktrees', 'T1', 'old.ts'))).toBe(true)
  await rm(at('.claude', 'worktrees', 'T1'), { recursive: true })
  await rm(at('.claude', 'worktrees', 'T12'), { recursive: true })
  expect(await isOwn('T1', at('.claude', 'worktrees', 'T1', 'src', 'a.ts'))).toBe(true)
  expect(await isOwn('T1', at('.claude', 'worktrees', 'T12', 'src', 'a.ts'))).toBe(false)
})

it('two tickets with one folder have the same files, and a ticket that is not there has none', async () => {
  tickets.push(make('T2', { worktreePath: at('.claude', 'worktrees', 'T1') }))
  for (const id of ['T1', 'T2']) expect(await isOwn(id, at('.claude', 'worktrees', 'T1', 'a.ts'))).toBe(true)
  expect(await isOwn('gone', at('src', 'a.ts'))).toBe(false)
})
