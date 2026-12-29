// Who still works in a folder that is to go: programs, asked of the system itself, and sessions of Claude Code, by its own list.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SessionList } from '../../src/main/claude/sessionList'
import { roomOf } from '../../src/main/git/roomOf'
import { createWhoIsIn } from '../../src/main/sessions/whoIsIn'

let root: string
let folder: string
const started: ChildProcess[] = []
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-who-')))
  folder = join(root, 'A')
  await mkdir(join(folder, 'sub é'), { recursive: true })
  await mkdir(join(root, 'A2'))
})
afterEach(async () => {
  for (const p of started.splice(0)) p.kill('SIGKILL')
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})
const none: SessionList = { ok: true, sessions: [], unnamed: [], isWhole: true }
const who = (list: SessionList = none, over: Partial<Parameters<typeof createWhoIsIn>[0]> = {}) => createWhoIsIn({ list: async () => list, againMs: 50, isThere: () => true, ...over })
async function run(cwd: string, seconds = '30'): Promise<ChildProcess> {
  const p = spawn('/bin/sleep', [seconds], { cwd, stdio: 'ignore' })
  started.push(p)
  await new Promise((r) => p.once('spawn', r))
  return p
}

it('the room that a folder takes is measured, and given up on after a while', async () => {
  await writeFile(join(folder, 'big'), Buffer.alloc(3 * 1024 * 1024, 7))
  const room = (await roomOf(folder))!
  expect(room).toBeGreaterThanOrEqual(3 * 1024 * 1024)
  expect(room).toBeLessThan(4 * 1024 * 1024)
  expect(await roomOf(join(root, 'nowhere'))).toBeUndefined()
  expect(await roomOf(folder, 0)).toBeUndefined()
})

describe('programs', () => {
  it('none in it, and one beside it does not count', async () => {
    await run(join(root, 'A2'))
    expect(await who().programs(folder)).toBeUndefined()
  })
  it('one in it, or below it, also by a link to it', async () => {
    await run(join(folder, 'sub é'))
    expect(await who().programs(folder)).toBe('sleep still runs in it')
    await symlink(folder, join(root, 'link'))
    expect(await who().programs(join(root, 'link'))).toBe('sleep still runs in it')
    await run(folder)
    expect(await who().programs(folder)).toBe('2 programs still run in it, such as sleep')
  })
  it('one that is there only for a moment, as git is, is no obstacle', async () => {
    await run(folder, '0.2')
    expect(await who(none, { againMs: 1500 }).programs(folder)).toBeUndefined()
  })
  it('when the system does not say, nobody can tell', async () => {
    const said = 'nobody can tell whether a program still runs in it'
    expect(await who(none, { lsof: join(root, 'no-such-program') }).programs(folder)).toBe(said)
    const silent = join(root, 'silent')
    await writeFile(silent, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    expect(await who(none, { lsof: silent }).programs(folder)).toBe(said)
    const odd = join(root, 'a\nb')
    await mkdir(odd)
    expect(await who().programs(odd)).toBe(said)
  })
})

describe('sessions of Claude Code', () => {
  const session = (over: object): SessionList => ({ ...none, sessions: [{ sessionId: 's', cwd: folder, kind: 'interactive', startedAt: 1, pid: 7, ...over }] }) as SessionList
  it.each([
    ['in a terminal', {}, 'Claude Code is open in it in a terminal'],
    ['in a terminal, further down', { cwd: '/below' }, 'Claude Code is open in it in a terminal'],
    ['in the background, also without a process', { kind: 'background', pid: undefined }, 'Claude Code works in it in the background'],
    ['in another folder', { cwd: '/elsewhere' }, undefined]
  ])('%s', async (_name, over, words) => {
    const cwd = 'cwd' in over ? (over.cwd === '/below' ? join(folder, 'sub é') : join(root, 'A2')) : folder
    expect(await who(session({ ...over, cwd })).claude(folder)).toBe(words)
  })
  it('one whose process is gone does not count', async () => {
    expect(await who(session({}), { isThere: () => false }).claude(folder)).toBeUndefined()
  })
  it('one that has only just begun counts', async () => {
    expect(await who({ ...none, unnamed: [{ cwd: folder, pid: 7 }] }).claude(folder)).toBe('Claude Code is open in it in a terminal')
  })
  it('without an answer, or with one that cannot be read whole, nobody can tell', async () => {
    const said = 'nobody can tell whether Claude Code is still open in it'
    expect(await who({ ok: false, reason: 'Late.' }).claude(folder)).toBe(said)
    expect(await who({ ...none, isWhole: false }).claude(folder)).toBe(said)
  })
  it('a Claude Code that has no such list has nothing that the programs do not show', async () => {
    expect(await who({ ok: false, reason: 'Old.', hasNoList: true }).claude(folder)).toBeUndefined()
  })
})
