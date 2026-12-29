import { describe, expect, it } from 'vitest'
import { defaultSettings, type RepoSettings, type Settings } from '@shared/settings'
import { formPatch, toForm, validate, type SettingsForm } from '../../src/renderer/src/settings/settingsForm'
import { editsOf, errorAt, lay, namesOf, placeId, SAVES, waits } from '../../src/renderer/src/settings/whatWaits'

const repo = (path: string, over: Partial<RepoSettings> = {}): RepoSettings => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}', ...over })
const settings = (over: Partial<Settings> = {}): Settings => ({ ...defaultSettings, repos: [repo('/work/shop'), repo('/work/api')], ...over })
const saved = toForm(settings())
const withRepo = (form: SettingsForm, path: string, over: Partial<SettingsForm['repos'][number]>): SettingsForm => ({ ...form, repos: form.repos.map((r) => (r.path === path ? { ...r, ...over } : r)) })

describe('the list of what waits for Save', () => {
  it('has every field of the form and of a repo on one of the two sides', () => {
    const { repos: ofRepo, ...rest } = SAVES
    expect(Object.keys(rest).toSorted()).toEqual(Object.keys(saved).filter((k) => k !== 'repos').toSorted())
    expect(Object.keys(ofRepo).toSorted()).toEqual(Object.keys(saved.repos[0]!).filter((k) => k !== 'path').toSorted())
  })

  it('lets wait what changes how Claude works or what runs on the Mac, and nothing else', () => {
    const { repos: ofRepo, ...rest } = SAVES
    const waiting = (list: Record<string, string>): string[] => Object.keys(list).filter((k) => list[k] === 'on save').toSorted()
    expect(waiting(ofRepo)).toEqual(['cleanupCommand', 'setupCommand'])
    expect(waiting(rest)).toEqual(['claudeBinary', 'claudeNotes', 'codeTool', 'jql', 'promptAdditions', 'promptPackHash', 'promptPackId', 'readableStyle', 'tools'])
  })
})

describe('the edits of a form, place by place', () => {
  const edited: SettingsForm = {
    ...withRepo(saved, '/work/shop', { keys: 'SHOP', setupCommand: 'npm ci' }),
    interval: '25',
    jql: 'project = SHOP',
    notifications: { ...saved.notifications, sound: true },
    promptAdditions: { ...saved.promptAdditions, slack: 'Be short.' },
    promptPackHash: 'a'.repeat(64)
  }

  it('are all found, a pack as one of them, and split into the two sides', () => {
    expect(editsOf(saved, edited).map((p) => [placeId(p), waits(p)])).toEqual([
      ['repos keys /work/shop', false],
      ['repos setupCommand /work/shop', true],
      ['interval', false],
      ['jql', true],
      ['notifications sound', false],
      ['promptAdditions slack', true],
      ['promptPackId', true]
    ])
    expect(editsOf(saved, saved)).toEqual([])
  })

  it('one laid on what is saved takes nothing else along, not of the same repo either', () => {
    const sent = (at: Parameters<typeof lay>[2]) => formPatch(settings(), lay(saved, edited, at))
    expect(sent({ field: 'repos', repo: '/work/shop', part: 'keys' })).toEqual({ repos: [repo('/work/shop', { jiraProjectKeys: ['SHOP'] }), repo('/work/api')] })
    expect(sent({ field: 'notifications', part: 'sound' })).toEqual({ notifications: { sound: true } })
    expect(sent({ field: 'interval' })).toEqual({ watcherIntervalMin: 25 })
    const all = editsOf(saved, edited).filter(waits).reduce((f, p) => lay(f, edited, p), saved)
    expect(all).toEqual({ ...edited, interval: saved.interval, notifications: saved.notifications, repos: withRepo(saved, '/work/shop', { setupCommand: 'npm ci' }).repos })
  })

  it('of a repo that was removed are none, and no field of it brings it back', () => {
    const without = toForm(settings({ repos: [repo('/work/api')] }))
    expect(lay(without, edited, { field: 'repos', repo: '/work/shop', part: 'keys' })).toEqual(without)
    expect(editsOf(without, edited).filter((p) => p.field === 'repos')).toEqual([])
  })
})

describe('what is wrong at a place', () => {
  it('belongs to that place alone', () => {
    const bad: SettingsForm = { ...withRepo(saved, '/work/api', { portVariable: 'PATH' }), interval: '3', tools: ['Bash'], promptAdditions: { ...saved.promptAdditions, jira: 'x'.repeat(2001) } }
    const errors = validate(bad)
    const wrong = editsOf(saved, { ...bad, idle: '40' }).filter((p) => errorAt(errors, bad, p) !== undefined).map(placeId)
    expect(wrong.toSorted()).toEqual(['interval', 'promptAdditions jira', 'repos portVariable /work/api', 'tools'])
    expect(errorAt(errors, bad, { field: 'repos', repo: '/work/shop', part: 'portVariable' })).toBeUndefined()
    expect(errorAt(errors, bad, { field: 'promptAdditions', part: 'slack' })).toBeUndefined()
  })
})

describe('the names in the bar', () => {
  it('are those of the page, once each, in its order', () => {
    const f: SettingsForm = { ...withRepo(saved, '/work/shop', { setupCommand: 'npm ci', cleanupCommand: 'make clean' }), readableStyle: false, promptAdditions: { ...saved.promptAdditions, jira: 'x' }, claudeNotes: false, tools: [], jql: 'a', claudeBinary: '/b' }
    expect(namesOf(editsOf(saved, f).filter(waits), f).map((n) => n.name)).toEqual([
      'test plan and findings', 'setup command of shop', 'clean-up command of shop', 'watcher tools', 'Jira search', 'binary override', 'Prompts'
    ])
  })

  it('tell two repos of one name apart by their whole path', () => {
    const two = toForm(settings({ repos: [repo('/a/web'), repo('/b/web'), repo('/b/api')] }))
    const f = withRepo(withRepo(two, '/b/web', { setupCommand: 'x' }), '/b/api', { setupCommand: 'x' })
    expect(namesOf(editsOf(two, f), f).map((n) => n.name)).toEqual(['setup command of /b/web', 'setup command of api'])
  })
})
