import { beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings, type RepoSettings, type Settings } from '@shared/settings'
import { applySettingsPatch } from '@shared/settingsPatch'
import { formPatch, rebaseForm, toForm, type RepoForm, type SettingsForm } from '../../src/renderer/src/settings/settingsForm'
import { lay, placeId, type Place, type Way } from '../../src/renderer/src/settings/whatWaits'
import { selectOpenEdits, useUi } from '../../src/renderer/src/store'

const repo = (path: string, setupCommand?: string): RepoSettings => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}', ...(setupCommand !== undefined && { setupCommand }) })
const row = (path: string, setupCommand = ''): RepoForm => ({ path, keys: '', setupCommand, cleanupCommand: '', portVariable: 'TD_PORT', branchTemplate: '{key}-{title}', ownTemplate: false })
const settings = (over: Partial<Settings> = {}): Settings => ({ ...defaultSettings, repos: [repo('/a'), repo('/b')], ...over })

describe('formPatch beside what a newer version has saved', () => {
  const newer = settings({ repos: [{ ...repo('/a', 'npm ci'), baseBranch: 'develop' } as RepoSettings], notifications: { ...defaultSettings.notifications, plan: true } as Settings['notifications'] })

  it('sends nothing when nothing was changed, and a change takes none of it away', () => {
    const form = toForm(newer)
    expect(formPatch(newer, form)).toEqual({})
    const saved = applySettingsPatch(newer, formPatch(newer, { ...form, repos: [{ ...form.repos[0]!, setupCommand: '' }] }))
    expect(saved.repos).toEqual([{ ...repo('/a'), baseBranch: 'develop' }])
    expect(saved.notifications).toEqual(newer.notifications)
  })
})

describe('rebaseForm: unsaved edits on top of settings that changed meanwhile', () => {
  const from = toForm(settings())
  const rebased = (edit: Partial<SettingsForm>, onto: Partial<Settings>): SettingsForm => rebaseForm(from, { ...from, ...edit }, toForm(settings(onto)))

  it('keeps each edited field, and takes every other one from the new settings', () => {
    const f = rebased({ interval: '25', editorCommand: '@me' }, { watcherIntervalMin: 30, idleThresholdMin: 60, editorCommand: 'code' })
    expect(f).toEqual({ ...from, interval: '25', editorCommand: '@me', idle: '60' })
  })

  it('goes switch by switch in Notifications, and type by type in Prompts', () => {
    const f = rebased(
      { notifications: { ...from.notifications, sound: true }, promptAdditions: { ...from.promptAdditions, manual: 'mine' } },
      { notifications: { ...defaultSettings.notifications, dockBadge: false }, promptAdditions: { manual: 'theirs', jira: 'theirs', slack: '' } }
    )
    expect(f.notifications).toEqual({ ...defaultSettings.notifications, sound: true, dockBadge: false })
    expect(f.promptAdditions).toEqual({ manual: 'mine', jira: 'theirs', slack: '' })
  })

  it('a prompt pack is its id and the text that was read, never half of each', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64)) as [string, string, string]
    const base = toForm(settings({ promptPackId: 'team', promptPackHash: a }))
    // Read again and chosen again, while main turned to another pack.
    const f = rebaseForm(base, { ...base, promptPackHash: b }, toForm(settings({ promptPackId: 'other', promptPackHash: c })))
    expect([f.promptPackId, f.promptPackHash]).toEqual(['team', b])
  })

  it('goes field by field inside a repo, and one that is gone elsewhere goes, also when it was edited here', () => {
    const f = rebased(
      { repos: [row('/a', 'npm ci'), row('/b', 'make')] },
      { repos: [{ path: '/a', jiraProjectKeys: ['SHOP'], branchTemplate: 'x/{key}' }] }
    )
    expect(f.repos).toEqual([{ path: '/a', keys: 'SHOP', setupCommand: 'npm ci', cleanupCommand: '', portVariable: 'TD_PORT', branchTemplate: 'x/{key}', ownTemplate: false }])
  })

  it('a repo added elsewhere is there too, in its place, beside an edited one', () => {
    expect(rebased({ repos: [row('/a', 'npm ci'), row('/b')] }, { repos: [repo('/c'), repo('/a'), repo('/b')] }).repos).toEqual([row('/c'), row('/a', 'npm ci'), row('/b')])
  })
})

describe('the unsaved Settings edits in the store', () => {
  const ui = () => useUi.getState()
  beforeEach(() => {
    useUi.setState(useUi.getInitialState(), true)
    ui().setSettings(settings())
  })

  it('are there from the first edit until nothing differs any more', () => {
    expect(ui().settingsDraft).toBeNull()
    ui().editSettings({ interval: '25' })
    ui().editSettings({ editorCommand: '@me' })
    expect(ui().settingsDraft).toEqual({ ...toForm(settings()), interval: '25', editorCommand: '@me' })
    ui().editSettings({ interval: String(defaultSettings.watcherIntervalMin), editorCommand: '' })
    expect(ui().settingsDraft).toBeNull()
  })

  it('stay on top of a change that main made meanwhile, and are gone when it made the same one', () => {
    ui().editSettings({ interval: '25' })
    ui().setSettings(settings({ editorCommand: 'code' }))
    expect(ui().settingsDraft).toMatchObject({ interval: '25', editorCommand: 'code' })
    ui().setSettings(settings({ editorCommand: 'code', watcherIntervalMin: 25 }))
    expect(ui().settingsDraft).toBeNull()
  })

  /** Interval and editor command as they stand on the page now, on their way to main. */
  const underWay = (): Way => {
    const typed = ui().settingsDraft ?? toForm(ui().settings!)
    const places: Place[] = [{ field: 'interval' }, { field: 'editorCommand' }]
    const way: Way = { typed, places, apply: (saved) => places.reduce((f, p) => lay(f, typed, p), saved) }
    useUi.setState((s) => ({ settingsWays: [...s.settingsWays, way] }))
    return way
  }

  it('after a save, what was sent is as main saved it, and what was typed since is left', () => {
    ui().editSettings({ interval: ' 25', editorCommand: '@a,@b' })
    const way = underWay()
    ui().editSettings({ editorCommand: '@typed-later' })
    ui().setSettings(settings({ watcherIntervalMin: 25, editorCommand: '@a,@b' }))
    ui().settingsWayOver(way, true)
    expect([ui().settingsDraft?.interval, ui().settingsDraft?.editorCommand, ui().settingsWays]).toEqual(['25', '@typed-later', []])
    ui().setSettings(settings({ watcherIntervalMin: 25, editorCommand: '@typed-later' }))
    expect(ui().settingsDraft).toBeNull()
  })

  it('while it is on its way, what stands on the page stays, also when it is typed back to what was saved, and when it fails', () => {
    ui().editSettings({ interval: '25' })
    const way = underWay()
    ui().editSettings({ interval: String(defaultSettings.watcherIntervalMin) })
    expect([ui().settingsDraft, selectOpenEdits(ui()).map(placeId)]).toEqual([null, ['interval']])
    // Another part of the app has saved something, and then main has this one.
    ui().setSettings(settings({ idleThresholdMin: 45 }))
    expect(ui().settingsDraft).toBeNull()
    ui().setSettings(settings({ idleThresholdMin: 45, watcherIntervalMin: 25 }))
    ui().settingsWayOver(way, true)
    expect(ui().settingsDraft).toMatchObject({ interval: String(defaultSettings.watcherIntervalMin), idle: '45' })
    ui().editSettings({ interval: '28' })
    ui().settingsWayOver(underWay(), false)
    expect([ui().settingsDraft?.interval, ui().settingsWays]).toEqual(['28', []])
  })

  it('there are none before the settings are read', () => {
    useUi.setState(useUi.getInitialState(), true)
    ui().editSettings({ interval: '25' })
    expect(ui().settingsDraft).toBeNull()
  })
})
