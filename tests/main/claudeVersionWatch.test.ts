import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeInfo } from '@shared/ipc'
import type { ClaudeInfoSource } from '../../src/main/claude/info'
import { claudeVersionChange, createClaudeVersionWatch, withVersionChange } from '../../src/main/trust/claudeVersionWatch'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-state-'))
  file = join(dir, 'state.json')
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

const readState = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

describe('claudeVersionChange', () => {
  it('says what changed; nothing on first sight or when the version is the same', () => {
    expect(claudeVersionChange(null, '2.1.353')).toBeNull()
    expect(claudeVersionChange('2.1.353', '2.1.353')).toBeNull()
    expect(claudeVersionChange('2.1.352', '2.1.353')).toBe('Claude Code updated from 2.1.352 to 2.1.353')
    expect(claudeVersionChange('2.1.99', '2.1.100')).toBe('Claude Code updated from 2.1.99 to 2.1.100')
    // Going back is not an update.
    expect(claudeVersionChange('2.1.353', '2.1.352')).toBe('Claude Code changed from 2.1.353 to 2.1.352')
  })
})

describe('createClaudeVersionWatch: the last version seen is kept in <appData>/state.json', () => {
  it('version change message once per change', async () => {
    // The first launch ever has nothing to compare with, but remembers the version.
    let watch = createClaudeVersionWatch({ file })
    expect(await watch.seen('2.1.352')).toBeNull()
    expect(await readState()).toEqual({ claudeVersion: '2.1.352' })
    expect(watch.lastChange()).toBeNull()

    // The next launch finds an update: said once, and kept for the rest of this launch (Settings → About shows it).
    watch = createClaudeVersionWatch({ file })
    expect(await watch.seen('2.1.353')).toBe('Claude Code updated from 2.1.352 to 2.1.353')
    expect(await watch.seen('2.1.353')).toBeNull()
    expect(watch.lastChange()).toBe('Claude Code updated from 2.1.352 to 2.1.353')
    expect(await readState()).toEqual({ claudeVersion: '2.1.353' })

    // The launch after that has nothing new to say.
    watch = createClaudeVersionWatch({ file })
    expect(await watch.seen('2.1.353')).toBeNull()
    expect(watch.lastChange()).toBeNull()
  })

  it('keeps the other keys in state.json, and a broken or hand-edited file counts as a first sight', async () => {
    await writeFile(file, JSON.stringify({ other: 1, claudeVersion: '2.1.352' }))
    expect(await createClaudeVersionWatch({ file }).seen('2.1.353')).toBe('Claude Code updated from 2.1.352 to 2.1.353')
    expect(await readState()).toEqual({ other: 1, claudeVersion: '2.1.353' })

    await writeFile(file, '{not json')
    expect(await createClaudeVersionWatch({ file }).seen('2.1.354')).toBeNull()
    expect(await readState()).toEqual({ claudeVersion: '2.1.354' })

    await writeFile(file, JSON.stringify({ claudeVersion: '<b>x</b>' }))
    expect(await createClaudeVersionWatch({ file }).seen('2.1.354')).toBeNull()
  })

  it.skipIf(process.getuid?.() === 0)('a file that cannot be read right now is not written over, and is read again next time', async () => {
    await writeFile(file, JSON.stringify({ other: 1, claudeVersion: '2.1.352' }))
    const watch = createClaudeVersionWatch({ file })
    await chmod(file, 0o000)
    await expect(watch.seen('2.1.353')).rejects.toThrow('EACCES')
    await chmod(file, 0o644)
    expect(await readState()).toEqual({ other: 1, claudeVersion: '2.1.352' })
    expect(await watch.seen('2.1.353')).toBe('Claude Code updated from 2.1.352 to 2.1.353')
  })
})

describe('withVersionChange: the notice rides on Claude Code info, which the window pulls after it loads', () => {
  const info = (version: string | null): ClaudeInfo => ({ binary: version && '/bin/claude', version, caps: null })

  it('adds the change to every answer in this launch; a missing version is never recorded', async () => {
    await writeFile(file, JSON.stringify({ claudeVersion: '2.1.352' }))
    let current = info(null)
    const source: ClaudeInfoSource = { info: async () => current, invalidate: vi.fn() }
    const onChange = vi.fn()
    const claude = withVersionChange(source, createClaudeVersionWatch({ file }), onChange)

    expect(await claude.info()).toEqual(info(null))
    expect(await readState()).toEqual({ claudeVersion: '2.1.352' })

    current = info('2.1.353')
    expect(await claude.info()).toEqual({ ...info('2.1.353'), versionChange: 'Claude Code updated from 2.1.352 to 2.1.353' })
    expect(await claude.info()).toEqual({ ...info('2.1.353'), versionChange: 'Claude Code updated from 2.1.352 to 2.1.353' })
    // Pushed once, when it is first seen: an update while the app is open (a watcher check looks it up) is shown then.
    expect(onChange).toHaveBeenCalledOnce()
    expect(onChange).toHaveBeenCalledWith('Claude Code updated from 2.1.352 to 2.1.353')
    current = info('2.1.354')
    expect((await claude.info()).versionChange).toBe('Claude Code updated from 2.1.353 to 2.1.354')
    expect(onChange).toHaveBeenLastCalledWith('Claude Code updated from 2.1.353 to 2.1.354')
    expect(onChange).toHaveBeenCalledTimes(2)
    claude.invalidate()
    expect(source.invalidate).toHaveBeenCalledOnce()
  })
})
