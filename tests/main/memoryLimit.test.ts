// Where the user's Claude Code shortens a conversation: only what stands in the environment or in the user's settings for certain.
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { limitIn, readClaudeSettings, sameModel, type OwnLimit } from '../../src/main/memory/limit'
import { othersMaySet } from '../../src/main/memory/otherSettings'

const OPUS = 'claude-opus-5-6'
const own = (tokens: number): OwnLimit => ({ is: 'own', tokens })
const UNKNOWN: OwnLimit = { is: 'unknown' }
/** The user has set nothing: Claude Code goes by its own choice. */
const CHOICE: OwnLimit = { is: 'claude' }
const VAR = 'CLAUDE_CODE_AUTO_COMPACT_WINDOW'

describe('where the user has Claude Code shorten', () => {
  it("is Claude Code's own choice when nothing is set for certain, and not known when the settings cannot be read", () => {
    for (const settings of [{}, { model: 'opus' }, { modelSettings: {} }, { modelSettings: { [OPUS]: { effortLevel: 'high' } } }, { modelSettings: { 'claude-sonnet-5-5': { autoCompactWindow: 500_000 } } }, { autoCompactEnabled: true }]) {
      expect(limitIn(OPUS, {}, settings), JSON.stringify(settings)).toEqual(CHOICE)
    }
    // Of an answer whose model has no plain name too, as long as no entry could be meant for it.
    expect(limitIn('my-gateway/opus', {}, {})).toEqual(CHOICE)
    expect(limitIn(OPUS, {}, undefined)).toEqual(UNKNOWN)
    expect(limitIn(OPUS, { [VAR]: '300000' }, undefined)).toEqual(UNKNOWN)
  })

  it('the variable goes first, then the setting of the model, then the one for all', () => {
    const settings = { autoCompactWindow: 400_000, modelSettings: { [OPUS]: { autoCompactWindow: 500_000 } } }
    expect(limitIn(OPUS, { [VAR]: '300000' }, settings)).toEqual(own(300_000))
    expect(limitIn(OPUS, { [VAR]: '' }, settings)).toEqual(own(500_000))
    expect(limitIn('claude-sonnet-5-5', {}, settings)).toEqual(own(400_000))
  })

  it("the variable in the settings goes before the shell's, as Claude Code writes it over that one", () => {
    expect(limitIn(OPUS, { [VAR]: '300000' }, { env: { [VAR]: '200000' } })).toEqual(own(200_000))
    expect(limitIn(OPUS, { [VAR]: '300000' }, { env: { [VAR]: '' }, autoCompactWindow: 400_000 })).toEqual(own(400_000))
  })

  it.each([['200k', 200_000], ['200K', 200_000], ['1M', 1_000_000], ['200000', 200_000], [' 200000 ', 200_000]])('reads %s', (said, tokens) => {
    expect(limitIn(OPUS, { [VAR]: said }, {})).toEqual(own(tokens))
  })

  it.each(['0', '-5', 'many', '2e5', '64_000', '1.5m'])('a variable that cannot be read for certain (%s) is not known, and nothing else is taken in its place', (said) => {
    expect(limitIn(OPUS, { [VAR]: said }, { autoCompactWindow: 400_000 })).toEqual(UNKNOWN)
  })

  it.each(['200', '99999', '50k'])('takes 100,000 for %s, as Claude Code does with a number below that', (said) => {
    expect(limitIn(OPUS, { [VAR]: said }, { autoCompactWindow: 400_000 })).toEqual(own(100_000))
  })

  it.each([`${OPUS}-20261101`, `${OPUS}[1m]`, `${OPUS}-20261101[1m]`])('knows the model as the record names it: %s', (model) => {
    expect(limitIn(model, {}, { modelSettings: { [OPUS]: { autoCompactWindow: 500_000 } } })).toEqual(own(500_000))
  })

  it('"auto" is a choice too: Claude Code decides then, and the setting for all does not count', () => {
    expect(limitIn(OPUS, {}, { autoCompactWindow: 400_000, modelSettings: { [OPUS]: { autoCompactWindow: 'auto' } } })).toEqual(CHOICE)
    expect(limitIn(OPUS, {}, { autoCompactWindow: 'auto' })).toEqual(CHOICE)
  })

  it('an entry without a size says nothing', () => {
    expect(limitIn(OPUS, {}, { autoCompactWindow: 400_000, modelSettings: { [OPUS]: { effortLevel: 'high' }, opus: { effortLevel: 'low' } } })).toEqual(own(400_000))
  })

  it.each<[string, string | undefined, Record<string, unknown>]>([
    ['a short name stands there, which may be this model', OPUS, { opus: { autoCompactWindow: 500_000 } }],
    ['the name is that of another service', 'eu.anthropic.claude-opus-5-6-v1:0', { [OPUS]: { autoCompactWindow: 500_000 } }],
    ['the record names no model', undefined, { [OPUS]: { autoCompactWindow: 500_000 } }],
    ['two entries are the same model', OPUS, { [`${OPUS}[1m]`]: { autoCompactWindow: 500_000 }, [`${OPUS}-20261101`]: { autoCompactWindow: 300_000 } }],
    ['the size is no number', OPUS, { [OPUS]: { autoCompactWindow: '500k' } }],
    ['the size is below what Claude Code takes', OPUS, { [OPUS]: { autoCompactWindow: 5 } }]
  ])('is not known when %s', (_why, model, modelSettings) => {
    expect(limitIn(model, {}, { autoCompactWindow: 400_000, modelSettings })).toEqual(UNKNOWN)
  })

  it('a model that is not among the entries has the setting for all', () => {
    expect(limitIn('eu.anthropic.claude-opus-5-6-v1:0', {}, { autoCompactWindow: 400_000 })).toEqual(own(400_000))
  })

  it.each<[string, NodeJS.ProcessEnv, Record<string, unknown>]>([
    ['a share of the size is set at which it shortens', { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60' }, {}],
    ['that share stands in the settings, beside a size', {}, { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: 60 }, autoCompactWindow: 400_000 }],
    ['a switch has a word that nobody knows', { DISABLE_AUTO_COMPACT: 'maybe' }, {}],
    ['the switch in the settings is no yes and no no', {}, { autoCompactEnabled: 'no' }],
    ['the entries of the models are in another form', {}, { modelSettings: [] }],
    ['one of these entries is', {}, { modelSettings: { [OPUS]: 500_000 } }],
    ['the variables are', {}, { env: 'x' }]
  ])('is not known when %s', (_why, env, settings) => {
    expect(limitIn(OPUS, env, settings)).toEqual(UNKNOWN)
  })

  it('says when the user has turned it off', () => {
    const off: OwnLimit = { is: 'off' }
    expect(limitIn(OPUS, {}, { autoCompactEnabled: false, autoCompactWindow: 400_000 })).toEqual(off)
    for (const name of ['DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT']) expect(limitIn(OPUS, { [name]: '1' }, {})).toEqual(off)
    expect(limitIn(OPUS, { DISABLE_AUTO_COMPACT: '0' }, { autoCompactWindow: 400_000 })).toEqual(own(400_000))
  })
})

describe("the user's settings of Claude Code", () => {
  it('are read and never written, and one that is damaged is not known', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-claude-'))
    expect(await readClaudeSettings(dir)).toEqual({})
    const file = join(dir, 'settings.json')
    await writeFile(file, '{ "autoCompactWindow": 200000 }')
    expect(await readClaudeSettings(dir)).toEqual({ autoCompactWindow: 200_000 })
    for (const bad of ['{ "auto', '[1]', '7']) {
      await writeFile(file, bad)
      expect(await readClaudeSettings(dir)).toBeUndefined()
      expect(await readFile(file, 'utf8')).toBe(bad)
    }
  })
})

describe('settings that go before those of the user', () => {
  async function place() {
    const root = await mkdtemp(join(tmpdir(), 'td-others-'))
    const [cwd, repo, organisation, profile] = ['work', 'repo', 'organisation', 'profile.plist'].map((n) => join(root, n)) as [string, string, string, string]
    for (const dir of [join(cwd, '.claude'), join(repo, '.claude'), join(organisation, 'managed-settings.d')]) await mkdir(dir, { recursive: true })
    return { cwd, repo, organisation, profile, look: () => othersMaySet({ cwd, repo }, { folder: organisation, profiles: [profile] }) }
  }
  const SAYS = { autoCompactWindow: 200_000 }

  it('say nothing when there are none, or when they are about other things', async () => {
    const p = await place()
    expect(await p.look()).toBe(false)
    await writeFile(join(p.cwd, '.claude/settings.json'), JSON.stringify({ permissions: { allow: [] }, env: { FOO: '1' }, modelSettings: { x: { effortLevel: 'low' } } }))
    expect(await p.look()).toBe(false)
    expect(await othersMaySet({ cwd: join(p.cwd, 'nothing') }, { folder: join(p.cwd, 'nothing'), profiles: [] })).toBe(false)
  })

  it.each<[string, (p: Awaited<ReturnType<typeof place>>) => string]>([
    ['of the repo', (p) => join(p.cwd, '.claude/settings.json')],
    ["of the user for the repo, in the ticket's folder", (p) => join(p.cwd, '.claude/settings.local.json')],
    ['of the user for the repo, in the main checkout, where Claude Code reads them for a worktree', (p) => join(p.repo, '.claude/settings.local.json')],
    ['of the organisation', (p) => join(p.organisation, 'managed-settings.json')],
    ['of the organisation, in parts', (p) => join(p.organisation, 'managed-settings.d/10-memory.json')]
  ])('%s are seen, and so is a file that cannot be read', async (_whose, at) => {
    const p = await place()
    for (const text of [JSON.stringify(SAYS), '{ "auto', '[]', 'x'.repeat(2_000_000)]) {
      await writeFile(at(p), text)
      expect(await p.look(), text.slice(0, 40)).toBe(true)
    }
  })

  it.each([
    SAYS,
    { autoCompactEnabled: false },
    { modelSettings: { opus: { autoCompactWindow: 'auto' } } },
    { modelSettings: 7 },
    { env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000' } },
    { env: { DISABLE_AUTO_COMPACT: '1' } },
    { env: { DISABLE_COMPACT: '1' } },
    { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '50' } }
  ])('%j says something of it', async (settings) => {
    const p = await place()
    await writeFile(join(p.cwd, '.claude/settings.json'), JSON.stringify(settings))
    expect(await p.look()).toBe(true)
  })

  it('a profile of the organisation is only known to be there: what is in it nobody knows', async () => {
    const p = await place()
    await writeFile(p.profile, 'bplist00')
    expect(await p.look()).toBe(true)
  })

  it('a folder in the place of a file, or a link that leads nowhere, is nothing that is certain', async () => {
    const p = await place()
    await mkdir(join(p.cwd, '.claude/settings.json'))
    expect(await p.look()).toBe(true)
    const q = await place()
    await symlink(join(q.cwd, 'gone'), join(q.cwd, '.claude/settings.json'))
    expect(await q.look()).toBe(false)
  })
})

describe('sameModel', () => {
  it('sees through a date and [1m], and never takes one model for another', () => {
    expect(sameModel('claude-opus-5-6[1m]', 'claude-opus-5-6-20261101')).toBe(true)
    expect(sameModel('my-gateway/opus', 'my-gateway/opus')).toBe(true)
    expect(sameModel('claude-opus-5', 'claude-opus-5-6')).toBe(false)
    expect(sameModel('opus', 'claude-opus-5-6')).toBe(false)
    expect(sameModel(undefined, undefined)).toBe(false)
  })
})
