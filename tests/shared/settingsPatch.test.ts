import { describe, expect, it } from 'vitest'
import { defaultAppearance, defaultSettings, type Settings } from '@shared/settings'
import { applySettingsPatch, changesIn, isEmptyPatch, revertSettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'

const HASH = 'b'.repeat(64)

describe('applySettingsPatch', () => {
  it('sets only the named fields; groups merge one level deep; null clears; a pack choice sets id and hash together', () => {
    const base: Settings = { ...defaultSettings, claudeBinary: '/x/claude', promptPackId: 'old', promptPackHash: 'c'.repeat(64) }
    const next = applySettingsPatch(base, { appearance: { layout: 'flip' }, notifications: { sound: true }, claudeBinary: null, promptPack: { id: 'team', hash: HASH } })
    expect(next.appearance).toEqual({ ...defaultAppearance, layout: 'flip' })
    expect(next.notifications).toEqual({ ...defaultSettings.notifications, sound: true })
    expect(next.claudeBinary).toBeUndefined()
    expect([next.promptPackId, next.promptPackHash]).toEqual(['team', HASH])
    expect(next.teamHandles).toBe(base.teamHandles)
    const off = applySettingsPatch(next, { promptPack: null })
    expect('promptPackId' in off || 'promptPackHash' in off).toBe(false)
    // An explicit undefined inside a group is no change.
    expect(applySettingsPatch(base, { appearance: { layout: undefined } }).appearance).toEqual(defaultAppearance)
  })
})

describe('changesIn', () => {
  it('keeps only what would change, field by field inside groups', () => {
    expect(changesIn(defaultSettings, { appearance: { layout: 'dashboard-first', themeDark: 'nord' }, watcherModel: null, teamHandles: [] })).toEqual({
      appearance: { themeDark: 'nord' }
    })
    expect(isEmptyPatch(changesIn(defaultSettings, { attribution: 'follow' }))).toBe(true)
  })
})

describe('revertSettingsPatch', () => {
  it('puts back only the fields the patch set, and only where nothing newer replaced them', () => {
    const before: Settings = { ...defaultSettings, watcherModel: 'opus' }
    const patch = { appearance: { themeMode: 'dark' as const, themeDark: 'nord' }, watcherModel: null, readableStyle: false }
    // After the patch, a later change replaced themeMode and touched another field.
    const current = applySettingsPatch(applySettingsPatch(before, patch), { appearance: { themeMode: 'light', layout: 'flip' } })
    const reverted = revertSettingsPatch(current, before, patch)
    expect(reverted.appearance).toEqual({ ...defaultAppearance, themeMode: 'light', layout: 'flip' })
    expect(reverted.watcherModel).toBe('opus')
    expect(reverted.readableStyle).toBe(true)
  })
})

describe('settingsPatchSchema', () => {
  it('refuses the watcher switch, a bare pack id, unknown and bad values', () => {
    for (const bad of [{ watcherEnabled: true }, { promptPackId: 'team' }, { promptPack: { id: 'team', hash: 'x' } }, { appearance: { layout: 'wide' } }, { onboarding: { tourSeen: -1 } }]) {
      expect(settingsPatchSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false)
    }
    expect(settingsPatchSchema.safeParse({ promptPack: { id: 'team', hash: HASH }, watcherModel: null }).success).toBe(true)
  })
})

describe('keepAwake', () => {
  it('is a field of its own, on or off and nothing else', () => {
    expect(settingsPatchSchema.safeParse({ keepAwake: true }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ keepAwake: 'yes' }).success).toBe(false)
    const on = applySettingsPatch(defaultSettings, { keepAwake: true })
    expect(on).toEqual({ ...defaultSettings, keepAwake: true })
    expect(changesIn(on, { keepAwake: false })).toEqual({ keepAwake: false })
    expect(revertSettingsPatch(on, defaultSettings, { keepAwake: true })).toEqual(defaultSettings)
  })
})

describe('Microsoft Teams', () => {
  it('is turned on by its own field, on or off and nothing else', () => {
    expect(settingsPatchSchema.safeParse({ teamsEnabled: true, teamsIntervalMin: 90 }).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ teamsEnabled: 'yes' }).success).toBe(false)
    expect(applySettingsPatch(defaultSettings, { slackScope: 'all' }).teamsEnabled).toBe(false)
    expect(applySettingsPatch(defaultSettings, { teamsEnabled: true })).toEqual({ ...defaultSettings, teamsEnabled: true })
  })

  it('no patch says where the meetings are read from: only a press on one of the ways does', () => {
    expect(settingsPatchSchema.safeParse({ meetingsFrom: 'claude' }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ meetingsRemind: true, meetingCalendarsOff: ['a'] }).success).toBe(true)
  })
})
