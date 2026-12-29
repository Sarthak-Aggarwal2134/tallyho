import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildClaudeArgs, sessionSettings, type LaunchSpec } from '../../src/main/claude/args'
import { detectCapabilities, type Capabilities } from '../../src/main/claude/capabilities'
import { READABLE_STYLE_ID, READABLE_STYLE_MD } from '../../src/main/claude/outputStyle'
import { writePlugin, writeWatcherPlugin } from '../../src/main/claude/plugin'

const base: LaunchSpec = {
  sessionId: '123e4567-e89b-42d3-a456-426614174000',
  mode: 'new',
  pluginDir: '/p',
  systemPromptFile: '/s.md',
  allowedTools: []
}
const withStyle: Capabilities = { ...detectCapabilities('2.1.352'), outputStyleSetting: true }
const withoutStyle: Capabilities = { ...detectCapabilities('2.1.352'), outputStyleSetting: false }

describe('readable output style (spec §5.9 item 1)', () => {
  it('readable style includes the long-turn digest rule', () => {
    const [, front, body] = READABLE_STYLE_MD.split('---\n')
    expect(READABLE_STYLE_MD.startsWith('---\n')).toBe(true)
    expect(front).toBe('name: readable\ndescription: Readable output for Tallyho sessions\nkeep-coding-instructions: true\n')
    // The six rules, then the status line.
    for (const rule of [/lead with the answer/i, /Doing.*Found.*Next/, /numbered/i, /table/i, /file:line/, /at most about 3 lines/i, /status line/i]) {
      expect(body).toMatch(rule)
    }
    for (const status of ['Done', 'Needs you: …', 'Next: …']) expect(body).toContain(status)
    // The long-turn digest: over about 25 lines, three lines, just before the status line.
    expect(body).toMatch(/longer than about 25 lines/)
    expect(body).toMatch(/3-line digest/)
    expect(body).toMatch(/what happened.*what changed.*what's next/i)
    expect(body).toMatch(/digest[^.]*before the status line/i)
  })

  it('is selected as tallyho:readable: the plugin name, then the style name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'plug-'))
    await writePlugin(dir, { port: 1 })
    const manifest = JSON.parse(await readFile(join(dir, '.claude-plugin/plugin.json'), 'utf8')) as { name: string }
    expect(READABLE_STYLE_ID).toBe(`${manifest.name}:readable`)
  })

  it('plugin writes output-styles/readable.md atomically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'plug-'))
    await writePlugin(dir, { port: 1111 })
    const file = join(dir, 'output-styles', 'readable.md')
    expect(await readFile(file, 'utf8')).toBe(READABLE_STYLE_MD)
    const before = (await stat(file)).ino
    await writePlugin(dir, { port: 2222 })
    // Replaced whole through a rename: an in-place write keeps the inode, and a starting session could read half a file.
    expect((await stat(file)).ino).not.toBe(before)
    expect(await readFile(file, 'utf8')).toBe(READABLE_STYLE_MD)
    expect((await readdir(dir, { recursive: true })).filter((f) => f.includes('.tmp'))).toEqual([])
  })

  it("the watcher's plugin has no output style (its checks are headless)", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wplug-'))
    await writeWatcherPlugin(dir, { port: 1 })
    expect(await readdir(dir)).not.toContain('output-styles')
  })
})

describe('sessionSettings and --settings (one object per session)', () => {
  it('sessionSettings returns null when nothing applies, so no --settings flag is passed', () => {
    expect(sessionSettings({}, withStyle)).toBeNull()
    expect(sessionSettings({ outputStyle: READABLE_STYLE_ID }, withoutStyle)).toBeNull()
    expect(buildClaudeArgs(base, withStyle)).not.toContain('--settings')
    expect(buildClaudeArgs({ ...base, sessionSettings: {} }, withStyle)).not.toContain('--settings')
    expect(buildClaudeArgs({ ...base, sessionSettings: { outputStyle: READABLE_STYLE_ID } }, withoutStyle)).not.toContain('--settings')
  })

  it('args add --settings outputStyle only when capability and setting are on', () => {
    expect(sessionSettings({ outputStyle: READABLE_STYLE_ID }, withStyle)).toEqual({ outputStyle: 'tallyho:readable' })
    const args = buildClaudeArgs({ ...base, sessionSettings: { outputStyle: READABLE_STYLE_ID } }, withStyle)
    const i = args.indexOf('--settings')
    expect(i).toBeGreaterThan(-1)
    expect(args[i + 1]).toBe('{"outputStyle":"tallyho:readable"}')
    // Exactly one --settings, whatever else is passed.
    expect(args.filter((a) => a === '--settings')).toHaveLength(1)
    // Resume gets it too: the style is per process, not saved in the conversation.
    expect(buildClaudeArgs({ ...base, mode: 'resume', sessionSettings: { outputStyle: READABLE_STYLE_ID } }, withStyle)).toContain('--settings')
  })

  it('attribution off adds the verified setting to the one --settings object; follow adds nothing', () => {
    const caps = detectCapabilities('2.1.353')
    // Claude Code settings docs, `attribution`: empty commit and pr texts hide them, sessionUrl false drops the session
    // link. The object form, not `false` (which Claude Code before 2.1.281 rejects) or the deprecated includeCoAuthoredBy.
    const off = { attribution: { commit: '', pr: '', sessionUrl: false } }
    expect(sessionSettings({ attributionOff: true }, caps)).toEqual(off)
    expect(sessionSettings({ attributionOff: false }, caps)).toBeNull()
    expect(sessionSettings({}, caps)).toBeNull()
    // With the readable style it is still one object behind one flag.
    const args = buildClaudeArgs({ ...base, sessionSettings: { outputStyle: READABLE_STYLE_ID, attributionOff: true } }, caps)
    expect(args.filter((a) => a === '--settings')).toHaveLength(1)
    expect(JSON.parse(args[args.indexOf('--settings') + 1] ?? '')).toEqual({ outputStyle: 'tallyho:readable', ...off })
    expect(args.join(' ')).not.toContain('includeCoAuthoredBy')
    // Without the capability nothing is passed: Settings → About explains the manual route.
    expect(sessionSettings({ attributionOff: true }, { ...caps, attributionSetting: false })).toBeNull()
    expect(buildClaudeArgs({ ...base, sessionSettings: { attributionOff: true } }, { ...caps, attributionSetting: false })).not.toContain('--settings')
  })

  it('attributionSetting is on from 2.1.353, where the per-session --settings path was proven, and off below it', () => {
    expect(detectCapabilities('2.1.259').attributionSetting).toBe(false)
    expect(detectCapabilities('2.1.281').attributionSetting).toBe(false)
    expect(detectCapabilities('2.1.352').attributionSetting).toBe(false)
    expect(detectCapabilities('2.1.353').attributionSetting).toBe(true)
    expect(detectCapabilities('2.2.0').attributionSetting).toBe(true)
  })

  it('outputStyleSetting is on from 2.1.353, the version the verification run proved, and off below it', () => {
    expect(detectCapabilities('2.1.100').outputStyleSetting).toBe(false)
    expect(detectCapabilities('2.1.259').outputStyleSetting).toBe(false)
    expect(detectCapabilities('2.1.352').outputStyleSetting).toBe(false)
    expect(detectCapabilities('2.1.353')).toMatchObject({ outputStyleSetting: true, verified: true, extendedHookEvents: true, noSessionPersistence: true })
    expect(detectCapabilities('2.2.0').outputStyleSetting).toBe(true)
  })
})
