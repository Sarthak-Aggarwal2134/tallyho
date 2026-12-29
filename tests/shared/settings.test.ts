import { describe, expect, it } from 'vitest'
import { defaultSettings, isGroupId, settingsSchema } from '@shared/settings'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'

describe('watcher settings (R17)', () => {
  it.each([
    [0, 15],
    [-5, 15],
    [14.6, 15],
    [22, 22],
    [999, 30]
  ])('clamps watcherIntervalMin %s to %s', (n, want) => {
    expect(settingsSchema.parse({ ...defaultSettings, watcherIntervalMin: n }).watcherIntervalMin).toBe(want)
  })

  it.each([
    [0, 5],
    [-1, 5],
    [30, 30],
    [100000, 240]
  ])('clamps idleThresholdMin %s to %s', (n, want) => {
    expect(settingsSchema.parse({ ...defaultSettings, idleThresholdMin: n }).idleThresholdMin).toBe(want)
  })

  it('watcherEnabled defaults to true and older files still load', () => {
    expect(settingsSchema.parse({}).watcherEnabled).toBe(true)
    expect(settingsSchema.parse({ watcherEnabled: false }).watcherEnabled).toBe(false)
  })

  it('watcherModel is optional (the user default), and a value that could pass as a flag is dropped (R21)', () => {
    expect(settingsSchema.parse({}).watcherModel).toBeUndefined()
    expect(settingsSchema.parse({ watcherModel: 'haiku' }).watcherModel).toBe('haiku')
    expect(settingsSchema.parse({ watcherModel: 'claude-sonnet-5-5[1m]' }).watcherModel).toBe('claude-sonnet-5-5[1m]')
    expect(settingsSchema.parse({ watcherModel: '--dangerously-skip-permissions' }).watcherModel).toBeUndefined()
    expect(settingsSchema.parse({ watcherModel: '' }).watcherModel).toBeUndefined()
    expect(settingsSchema.parse({ watcherModel: 'haiku', teamHandles: ['@a'] }).teamHandles).toEqual(['@a'])
  })

  it.each(['Bash', '--allowedTools', 'mcp__a', 'mcp__a__', '-mcp__a__b', 'mcp__a__b c', 'mcp____b'])('rejects the watcher tool %j', (name) => {
    expect(settingsSchema.safeParse({ watcherTools: [name] }).success).toBe(false)
  })

  it('accepts MCP tool names, including the defaults', () => {
    expect(settingsSchema.parse({ watcherTools: ['mcp__claude_ai_Slack__slack_read_thread', 'mcp__my.server-1__do_it'] }).watcherTools).toHaveLength(2)
    expect(settingsSchema.parse({ watcherTools: defaultSettings.watcherTools }).watcherTools).toEqual(defaultSettings.watcherTools)
  })

  it('jiraJql must be one non-empty line of at most 1000 characters', () => {
    expect(settingsSchema.parse({}).jiraJql).toBe(defaultSettings.jiraJql)
    expect(settingsSchema.safeParse({ jiraJql: 'project = X' }).success).toBe(true)
    expect(settingsSchema.safeParse({ jiraJql: 'x'.repeat(1000) }).success).toBe(true)
    for (const bad of ['', 'x'.repeat(1001), 'a\nb', 'a\rb']) expect(settingsSchema.safeParse({ jiraJql: bad }).success).toBe(false)
  })
})

describe('appearance settings (§5.1)', () => {
  const defaults = {
    layout: 'dashboard-first',
    agentsView: 'flow',
    graphPage: 'board',
    graphView: 'folders',
    whyView: 'cards',
    diffView: 'two',
    themeMode: 'system',
    themeLight: 'light',
    themeDark: 'dark',
    codeFont: 'JetBrains Mono',
    textFont: 'System',
    terminalFontSize: 13
  }

  it('an older settings file without appearance gets the defaults, and the terminal follows the theme', () => {
    const s = settingsSchema.parse({ repos: [], watcherEnabled: false })
    expect(s.appearance).toEqual(defaults)
    expect(s.terminalKeepDark).toBe(false)
    expect(defaultSettings.appearance).toEqual(defaults)
    expect(defaultSettings.terminalKeepDark).toBe(false)
  })

  it('keeps valid choices', () => {
    const appearance = { layout: 'flip', agentsView: 'timeline', graphPage: 'functions', graphView: 'rings', whyView: 'by-change', diffView: 'one', themeMode: 'dark', themeLight: 'light', themeDark: 'thread' }
    expect(settingsSchema.parse({ appearance, terminalKeepDark: true })).toMatchObject({ appearance, terminalKeepDark: true })
  })

  it('a file from before the board opens on it, whatever the graph showed there, and keeps that for the older version', () => {
    const appearance = { layout: 'flip', graphShows: 'code', graphView: 'rings', themeDark: 'thread', density: 'of a newer version' }
    const s = settingsSchema.parse({ teamHandles: ['@a'], appearance, later: 1 })
    expect(s.appearance).toEqual({ ...defaults, ...appearance, graphPage: 'board' })
    expect(s).toMatchObject({ teamHandles: ['@a'], later: 1 })
    expect(applySettingsPatch(s, settingsPatchSchema.parse({ appearance: { graphPage: 'story' } })).appearance).toMatchObject({ graphPage: 'story', graphShows: 'code', graphView: 'rings', density: 'of a newer version' })
    expect(settingsPatchSchema.safeParse({ appearance: { graphPage: 'both' } }).success).toBe(false)
  })

  it('a bad value falls back to its default without losing the rest of the file', () => {
    const s = settingsSchema.parse({
      teamHandles: ['@a'],
      appearance: { layout: 'sideways', agentsView: 'tree', themeMode: 7, themeDark: '../evil' },
      terminalKeepDark: 'yes'
    })
    expect(s.teamHandles).toEqual(['@a'])
    expect(s.appearance).toEqual({ ...defaults, agentsView: 'tree' })
    expect(s.terminalKeepDark).toBe(false)
    expect(settingsSchema.parse({ appearance: 'dark' }).appearance).toEqual(defaults)
  })
})

describe('notifications settings (spec §5.8)', () => {
  it('older files without them get the defaults, and a bad field falls back on its own', async () => {
    const { defaultNotifications } = await import('@shared/settings')
    expect(settingsSchema.parse({}).notifications).toEqual(defaultNotifications)
    expect(settingsSchema.parse({ notifications: { sound: true, needsYou: 'x' } }).notifications).toEqual({ ...defaultNotifications, sound: true })
  })
})

describe('keepAwake', () => {
  it('is off by default, in an older file too, and a bad value falls back by itself', () => {
    expect(defaultSettings.keepAwake).toBe(false)
    expect(settingsSchema.parse({}).keepAwake).toBe(false)
    expect(settingsSchema.parse({ keepAwake: true }).keepAwake).toBe(true)
    expect(settingsSchema.parse({ keepAwake: 'yes', teamHandles: ['@a'] })).toMatchObject({ keepAwake: false, teamHandles: ['@a'] })
  })
})

describe('the folder of a done ticket', () => {
  it('goes by default, also with an older file, and stays for a word that nobody knows', () => {
    expect(defaultSettings.doneFolder).toBe('remove')
    expect(settingsSchema.parse({}).doneFolder).toBe('remove')
    for (const choice of ['ask', 'leave'] as const) expect(settingsSchema.parse({ doneFolder: choice }).doneFolder).toBe(choice)
    for (const odd of ['Leave', true, null, 7, {}]) expect(settingsSchema.parse({ doneFolder: odd, teamHandles: ['@a'] }), String(odd)).toMatchObject({ doneFolder: 'leave', teamHandles: ['@a'] })
  })
})

describe('Microsoft Teams', () => {
  it('is off until the user turns it on: a missing or damaged value, and an answer for Slack, are no yes', () => {
    expect(defaultSettings.teamsEnabled).toBe(false)
    expect(settingsSchema.parse({}).teamsEnabled).toBe(false)
    expect(settingsSchema.parse({ slackScope: 'all' }).teamsEnabled).toBe(false)
    for (const bad of ['true', 1, null, {}]) expect(settingsSchema.parse({ teamsEnabled: bad, teamHandles: ['@a'] })).toMatchObject({ teamsEnabled: false, teamHandles: ['@a'] })
    expect(settingsSchema.parse({ teamsEnabled: true }).teamsEnabled).toBe(true)
  })

  it('where the meetings come from is only what the user has said; anything else is no answer', () => {
    expect(settingsSchema.parse({}).meetingsFrom).toBeUndefined()
    for (const from of ['mac', 'claude', 'off'] as const) expect(settingsSchema.parse({ meetingsFrom: from }).meetingsFrom).toBe(from)
    for (const bad of [true, 'yes', 'MAC', null, ['mac']]) expect(settingsSchema.parse({ meetingsFrom: bad, teamHandles: ['@a'] })).toMatchObject({ teamHandles: ['@a'] })
    for (const bad of [true, 'yes', 'MAC', null, ['mac']]) expect(settingsSchema.parse({ meetingsFrom: bad }).meetingsFrom).toBeUndefined()
    expect(settingsSchema.parse({ meetingsRemind: 1, meetingCalendarsOff: ['a', 5, ''] })).toMatchObject({ meetingsRemind: false, meetingCalendarsOff: ['a'] })
    expect(settingsSchema.parse({ leftOutChats: [{ channelId: 'D0EXAMPLE1', name: 'x' }, { channelId: 'C0EXAMPLE1', name: 'x' }, 'x'] }).leftOutChats).toEqual([{ channelId: 'D0EXAMPLE1', name: 'x' }])
    expect(settingsSchema.parse({ leftOutChats: 'x' }).leftOutChats).toEqual([])
  })

  it.each([
    [1, 30],
    [45.4, 45],
    [9000, 240]
  ])('an interval of %d minutes is %d', (n, want) => {
    expect(settingsSchema.parse({ teamsIntervalMin: n }).teamsIntervalMin).toBe(want)
  })

  it('looks once an hour, and a damaged interval is no reason to look more often', () => {
    expect(settingsSchema.parse({}).teamsIntervalMin).toBe(60)
    expect(settingsSchema.parse({ teamsIntervalMin: 'often' }).teamsIntervalMin).toBe(60)
  })
})

describe('isGroupId: what of the team handles can be looked for in Slack', () => {
  it.each([
    ['S0123ABCD', true],
    ['SAZ94GDB8', true],
    ['S0123ABCDEF', true],
    ['SUPPORT', false],
    ['SUPPORTTEAM', false],
    ['S01', false],
    [`S0${'A'.repeat(30)}`, false],
    ['@S0123ABCD', false],
    ['s0123abcd', false],
    ['U0123ABCD', false],
    ['S0123ABCD ', false]
  ])('%s: %s', (handle, is) => {
    expect(isGroupId(handle)).toBe(is)
  })
})
