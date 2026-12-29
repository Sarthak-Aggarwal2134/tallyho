import { describe, expect, it } from 'vitest'
import { defaultSettings, settingsSchema } from '@shared/settings'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'
import { pluginLabel, startsWithout, type SessionPluginsView } from '@shared/sessionLoads'

const view: SessionPluginsView = { plugins: [{ id: 'notes@team' }, { id: 'lint@team' }, { id: 'guard@work', ofOrganisation: true }] }

describe('what a ticket session loads', () => {
  it('is everything at first', () => {
    expect(defaultSettings).toMatchObject({ sessionConnectorsOff: false, sessionPluginsOff: [] })
  })
  it('keeps what is off, and leaves out what is no id of a plugin', () => {
    const read = settingsSchema.parse({ ...defaultSettings, sessionConnectorsOff: true, sessionPluginsOff: ['notes@team', '--x', 7, 'a b@c', 'gone@team'] })
    expect(read.sessionConnectorsOff).toBe(true)
    expect(read.sessionPluginsOff).toEqual(['notes@team', 'gone@team'])
    expect(settingsSchema.parse({ ...defaultSettings, sessionConnectorsOff: 'yes', sessionPluginsOff: 'all' })).toMatchObject({ sessionConnectorsOff: false, sessionPluginsOff: [] })
  })
  it('takes both from the window, and refuses what is no id', () => {
    const patch = settingsPatchSchema.parse({ sessionConnectorsOff: true, sessionPluginsOff: ['notes@team'] })
    expect(applySettingsPatch(defaultSettings, patch)).toMatchObject({ sessionConnectorsOff: true, sessionPluginsOff: ['notes@team'] })
    expect(settingsPatchSchema.safeParse({ sessionPluginsOff: ['notes'] }).success).toBe(false)
  })
  it('names a plugin without its marketplace, unless two have one name', () => {
    expect(pluginLabel('notes@team', ['notes@team', 'lint@team'])).toBe('notes')
    expect(pluginLabel('notes@team', ['notes@team', 'notes@work'])).toBe('notes (team)')
  })
  it('says what a start goes without, and counts no plugin that is gone or that the organisation turns on', () => {
    const off = (sessionConnectorsOff: boolean, sessionPluginsOff: string[]) => startsWithout({ sessionConnectorsOff, sessionPluginsOff }, view)
    expect(off(false, [])).toBeNull()
    expect(off(false, ['gone@team', 'guard@work'])).toBeNull()
    expect(off(true, [])).toBe('Starts without the connectors.')
    expect(off(false, ['notes@team'])).toBe('Starts without 1 plugin.')
    expect(off(true, ['notes@team', 'lint@team', 'gone@team'])).toBe('Starts without the connectors and 2 plugins.')
  })
  it('says nothing for a Claude Code that cannot do it, and counts all that is off where the plugins cannot be read', () => {
    const settings = { sessionConnectorsOff: true, sessionPluginsOff: ['a@b', 'c@d'] }
    expect(startsWithout(settings, { plugins: [], tooOld: true })).toBeNull()
    expect(startsWithout(settings, { plugins: [], unreadable: true })).toBe('Starts without the connectors and 2 plugins.')
  })
})
