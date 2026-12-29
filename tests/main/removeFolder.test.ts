// "Remove" in Worktrees, with the clean-up command of the repo before it: what runs, when nothing does, and what stands in the way meanwhile.
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { endCommands } from '../../src/main/command'
import { git } from '../../src/main/git/git'
import { createRemover, type RemoverDeps } from '../../src/main/git/removeFolder'
import { ASKS_NOBODY } from '../../src/main/sessions/whoIsIn'
import { ID, sessionWorld, type World } from './sessionWorld'

let w: World
let wt: string
let log: string
const changed = vi.fn<(t: Ticket) => void>()
beforeEach(async () => {
  changed.mockClear()
  w = await sessionWorld()
  wt = join(w.repo, '.claude', 'worktrees', 'A')
  log = join(w.root, 'cleaned')
  await git(w.repo, ['worktree', 'add', '-b', 'a', wt])
  await w.ticket('a', { worktreePath: wt, branch: 'a', startMode: 'new-branch', sessionId: '11111111-1111-4111-8111-111111111111', port: 41020 })
})
afterEach(() => w.end())

const remover = (over: Partial<RemoverDeps> = {}) =>
  createRemover({ store: w.store, sessions: { isRunning: () => false, folders: () => [] }, withoutSide: (_ids, work) => work(), whoIsIn: ASKS_NOBODY, changed, now: () => 5, ...over })
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
const cleaned = (): Promise<string> => readFile(log, 'utf8').catch(() => '')

describe('the clean-up command', () => {
  it('runs in the worktree, with the port of its ticket, before the folder goes', async () => {
    await w.settings({ portVariable: 'WEB_PORT', cleanupCommand: `echo "$(pwd) $WEB_PORT $(ls)" >> '${log}'` })
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    expect((await cleaned()).trim()).toBe(`${wt} 41020 a.txt`)
    expect(await isThere(wt)).toBe(false)
    expect(await w.store.get('a')).toMatchObject({ folderRemoved: true, port: 41020, updatedAt: 5 })
  })

  it('is not there without a setting, and the folder goes as before', async () => {
    await w.settings()
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    expect(await isThere(wt)).toBe(false)
  })

  it.each([
    ['has uncommitted changes', async () => writeFile(join(wt, 'wip.txt'), 'x')],
    [
      'has 1 unpushed commits',
      async () => {
        await writeFile(join(wt, 'b.txt'), 'b')
        await git(wt, ['add', '.'])
        await git(wt, [...ID, 'commit', '-m', 'work'])
      }
    ]
  ])('does not run where the folder would stay all the same: it %s', async (reason, make) => {
    await make()
    await w.settings({ cleanupCommand: `echo x >> '${log}'` })
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: false, reason })
    expect(await cleaned()).toBe('')
    expect(await isThere(wt)).toBe(true)
  })

  it('does not run where the folder is gone already: it could only run somewhere else', async () => {
    await w.settings({ cleanupCommand: `echo x >> '${log}'` })
    await rm(wt, { recursive: true })
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    expect(await cleaned()).toBe('')
  })

  it('that fails leaves the folder, and says so with what it printed; only then can it go without it', async () => {
    await w.settings({ cleanupCommand: `echo run >> '${log}'; echo "no such database"; exit 3` })
    const r = remover()
    expect(await r.remove(w.repo, wt)).toEqual({ ok: false, reason: 'your clean-up command failed', cleanup: 'no such database' })
    expect(await isThere(wt)).toBe(true)
    expect((await w.store.get('a'))!.folderRemoved).toBeUndefined()
    expect(await r.remove(w.repo, wt, { withoutCleanup: true })).toEqual({ ok: true })
    expect((await cleaned()).trim()).toBe('run')
    expect(await isThere(wt)).toBe(false)
  })

  it('is never left out only because the window says so', async () => {
    await w.settings({ cleanupCommand: `echo run >> '${log}'` })
    expect(await remover().remove(w.repo, wt, { withoutCleanup: true })).toEqual({ ok: true })
    expect((await cleaned()).trim()).toBe('run')
  })

  it('runs again at the next Remove, when it failed and he pressed Cancel', async () => {
    await w.settings({ cleanupCommand: `echo run >> '${log}'; exit 1` })
    const r = remover()
    await r.remove(w.repo, wt)
    await r.remove(w.repo, wt)
    expect((await cleaned()).trim().split('\n')).toHaveLength(2)
    expect(await isThere(wt)).toBe(true)
  })

  it('that leaves changes behind keeps the folder, as Remove always does, also "anyway"', async () => {
    await w.settings({ cleanupCommand: 'echo x > left.txt' })
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: false, reason: 'has uncommitted changes. The clean-up command has run already' })
    await w.settings({ cleanupCommand: 'echo x > left.txt; exit 1' })
    await rm(join(wt, 'left.txt'))
    const r = remover()
    await r.remove(w.repo, wt)
    expect(await r.remove(w.repo, wt, { withoutCleanup: true })).toEqual({ ok: false, reason: 'has uncommitted changes. The clean-up command has run already' })
    expect(await isThere(wt)).toBe(true)
  })

  describe('of a folder that stays all the same', () => {
    const setup = `echo setup >> "$LOG"`
    const ran = async (): Promise<string[]> => (await cleaned()).trim().split('\n').filter(Boolean)
    const both = (cleanup: string): Promise<void> => w.settings({ setupCommand: setup.replace('$LOG', log), cleanupCommand: `echo clean >> '${log}'; ${cleanup}` })

    it.each([
      ['it leaves a file', 'echo x > left.txt', 'has uncommitted changes. The clean-up command has run already, so the next Resume runs the setup command again'],
      ['it fails, and he keeps the folder', 'exit 1', 'your clean-up command failed. The next Resume runs the setup command again']
    ])('the next Resume sets it up again, and that is said: %s', async (_when, how, reason) => {
      await both(how)
      expect(await remover().remove(w.repo, wt)).toMatchObject({ ok: false, reason })
      expect(await w.store.get('a')).toMatchObject({ setupPendingFor: wt, updatedAt: 1 })
      await w.manager().resume('a')
      expect(await ran()).toEqual(['clean', 'setup'])
      expect((await w.store.get('a'))!.setupPendingFor).toBeUndefined()
    })

    it('that is noted before the command begins, for a quit or a crash in the middle of it', async () => {
      await both('sleep 20')
      const going = remover().remove(w.repo, wt)
      await vi.waitFor(async () => expect(await ran()).toEqual(['clean']), 10_000)
      expect((await w.store.get('a'))!.setupPendingFor).toBe(wt)
      await endCommands()
      await going
    })

    it('and not where the command did not begin, nor once the folder is gone', async () => {
      await writeFile(join(wt, 'wip.txt'), 'x')
      await both('true')
      await remover().remove(w.repo, wt)
      expect((await w.store.get('a'))!.setupPendingFor).toBeUndefined()
      await rm(join(wt, 'wip.txt'))
      expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
      expect((await w.store.get('a'))!.setupPendingFor).toBeUndefined()
      expect(await ran()).toEqual(['clean'])
    })
  })

  it('in which a rebase stops leaves the folder: that goes only when the user was told', async () => {
    await writeFile(join(wt, 'b.txt'), 'b')
    await git(wt, ['add', '.'])
    await git(wt, [...ID, 'commit', '-m', 'work'])
    await git(w.repo, ['branch', 'keep', 'a'])
    const todo = join(w.root, 'todo.sh')
    await writeFile(todo, '#!/bin/sh\n{ echo break; cat "$1"; } > "$1.n" && mv "$1.n" "$1"\n', { mode: 0o755 })
    await w.settings({ cleanupCommand: `GIT_SEQUENCE_EDITOR='${todo}' git -c user.name=t -c user.email=t@example.com rebase -i main` })
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: false, reason: 'has a rebase that is half done, which would not come back. Press Refresh, then Remove again. The clean-up command has run already' })
    expect(await isThere(wt)).toBe(true)
  })

  it.each([
    ['ends well', ''],
    ['fails after that', '; exit 1']
  ])('that removes the worktree itself has done what was asked for, also when it %s', async (_how, end) => {
    await w.settings({ setupCommand: 'true', cleanupCommand: `cd '${w.repo}' && git worktree remove '${wt}'${end}` })
    const commit = (await git(wt, ['rev-parse', 'HEAD'])).trim()
    expect(await remover().remove(w.repo, wt)).toEqual({ ok: true })
    const its = (await w.store.get('a'))!
    expect(its).toMatchObject({ folderRemoved: true, lastSeen: { commit, branch: 'a' } })
    expect(its.setupPendingFor).toBeUndefined()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('gets no port of somebody else where the ticket has none', async () => {
    await w.ticket('a', { ...(await w.store.get('a')), port: undefined })
    await w.settings({ portVariable: 'PORT', cleanupCommand: `echo "[$PORT]" >> '${log}'` })
    process.env['PORT'] = '3000'
    try {
      await remover().remove(w.repo, wt)
    } finally {
      delete process.env['PORT']
    }
    expect((await cleaned()).trim()).toBe('[]')
  })

  it('that a quit ends removes nothing', async () => {
    await w.settings({ cleanupCommand: `echo run >> '${log}'; sleep 20` })
    const going = remover().remove(w.repo, wt)
    await vi.waitFor(async () => expect(await cleaned()).not.toBe(''), 10_000)
    await endCommands()
    expect(await going).toMatchObject({ ok: false, cleanup: expect.any(String) })
    expect(await isThere(wt)).toBe(true)
  })
})

describe('while a folder goes', () => {
  /** A clean-up that waits for a file. */
  const slow = async (): Promise<() => Promise<void>> => {
    const go = join(w.root, 'go')
    await w.settings({ cleanupCommand: `echo run >> '${log}'; while [ ! -f '${go}' ]; do sleep 0.05; done` })
    return () => writeFile(go, '')
  }
  const begun = (): Promise<unknown> => vi.waitFor(async () => expect(await cleaned()).not.toBe(''), 10_000)

  it('nothing starts in it: no Resume, no Start on its branch, and no second Remove', async () => {
    const go = await slow()
    await w.ticket('b')
    const manager = w.manager()
    const r = remover({ sessions: manager })
    const going = r.remove(w.repo, wt)
    await begun()
    await expect(manager.resume('a')).rejects.toThrow(`${wt} is being removed. Wait until that is over, then try again.`)
    await expect(manager.start('a', { mode: 'existing-branch', branch: 'a' })).rejects.toThrow('is being removed')
    await expect(manager.start('b', { mode: 'existing-branch', branch: 'a' })).rejects.toThrow('is being removed')
    expect(await r.remove(w.repo, wt)).toEqual({ ok: false, reason: 'is being removed already' })
    expect(w.spawned).toEqual([])
    await go()
    expect(await going).toEqual({ ok: true })
    // Free again.
    await manager.start('b', { mode: 'new-branch', branch: 'b2' })
    expect(w.spawned).toHaveLength(1)
  })

  it('a session that has begun in it all the same keeps it', async () => {
    const go = await slow()
    let isIn = false
    const going = remover({ sessions: { isRunning: () => false, folders: () => (isIn ? [{ ticketId: 'x', key: 'X-1', path: join(wt, 'sub') }] : []) } }).remove(w.repo, wt)
    await begun()
    isIn = true
    await mkdir(join(wt, 'sub'))
    await go()
    expect(await going).toEqual({ ok: false, reason: 'Claude Code is running in it for X-1; stop that session first. The clean-up command has run already' })
    expect(await isThere(wt)).toBe(true)
  })
})
