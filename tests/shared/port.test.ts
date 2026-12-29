import { describe, expect, it } from 'vitest'
import { DEFAULT_PORT_VARIABLE, FIRST_PORT, LAST_PORT, nextPort, portVariableOf, portVariableProblem } from '@shared/port'
import { settingsSchema, defaultSettings, type RepoSettings } from '@shared/settings'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'
import { ticketSchema } from '@shared/ticket'

const repo: RepoSettings = { path: '/r', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }

describe('the next port', () => {
  it('goes from 41000 on in steps of ten, and leaves out what somebody has', () => {
    expect(nextPort([])).toBe(41000)
    expect(nextPort([41000, 41010])).toBe(41020)
    expect(nextPort([41010])).toBe(41000)
  })
  it('counts a number between two steps, of another version, as that step', () => {
    expect(nextPort([41003])).toBe(41010)
  })
  it('is none when all are given', () => {
    const all = Array.from({ length: (LAST_PORT - FIRST_PORT) / 10 + 1 }, (_, i) => FIRST_PORT + i * 10)
    expect(nextPort(all)).toBeUndefined()
    expect(nextPort(all.slice(0, -1))).toBe(LAST_PORT)
    expect(LAST_PORT + 9).toBeLessThan(65536)
  })
})

describe('the name of the variable', () => {
  it.each(['TD_PORT', 'PORT', 'WEB_PORT_2', '_port', 'port'])('takes %s', (name) => expect(portVariableProblem(name)).toBeUndefined())
  it.each(['', ' ', '2PORT', 'MY-PORT', 'A B', 'A=1', 'A\nB', 'PÖRT', 'A'.repeat(65)])('refuses %j, which is no name', (name) => expect(portVariableProblem(name)).toMatch(/letters, digits and _/))
  it.each(['PATH', 'Path', 'HOME', 'SHELL', 'USER', 'TMPDIR', 'TD_TOKEN', 'CLAUDE_CONFIG_DIR', 'CLAUDECODE', 'ANTHROPIC_API_KEY', 'anthropic_base_url', 'NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES', 'LD_PRELOAD', 'GIT_DIR', 'SSH_AUTH_SOCK', 'BASH_ENV', 'ENV', 'IFS', 'LC_ALL', 'HTTPS_PROXY', 'npm_config_registry', 'ELECTRON_RUN_AS_NODE', 'MAX_THINKING_TOKENS', 'AWS_REGION', '_', 'FPATH', 'SECONDS', 'RANDOM', 'NO_COLOR', 'FORCE_COLOR', 'MAKEFLAGS', 'ENABLE_TOOL_SEARCH', 'HOST', 'TMUX', 'HISTFILE', 'PYTHONSTARTUP', 'IS_DEMO', 'SLASH_COMMAND_TOOL_CHAR_BUDGET'])(
    'refuses %s, which has a use of its own',
    (name) => expect(portVariableProblem(name)).toMatch(/already has a use/)
  )
  it('is TD_PORT for a repo that has none, or a bad one', () => {
    expect(DEFAULT_PORT_VARIABLE).toBe('TD_PORT')
    expect(portVariableOf(undefined)).toBe('TD_PORT')
    expect(portVariableOf(repo)).toBe('TD_PORT')
    expect(portVariableOf({ ...repo, portVariable: 'PORT' })).toBe('PORT')
    expect(portVariableOf({ ...repo, portVariable: 'PATH' })).toBe('TD_PORT')
  })
})

describe('in the files', () => {
  it('a bad name in settings.json is left out, and the rest stays', () => {
    const read = settingsSchema.parse({ repos: [{ ...repo, portVariable: 'PATH', cleanupCommand: 'make down' }] })
    expect(read.repos[0]).toMatchObject({ path: '/r', cleanupCommand: 'make down' })
    expect(read.repos[0]!.portVariable).toBeUndefined()
    expect(settingsSchema.parse({ repos: [{ ...repo, portVariable: 'PORT' }] }).repos[0]!.portVariable).toBe('PORT')
  })
  it('a bad name from the window is refused, and both fields are saved and taken away', () => {
    expect(settingsPatchSchema.safeParse({ repos: [{ ...repo, portVariable: 'HOME' }] }).success).toBe(false)
    const patch = settingsPatchSchema.parse({ repos: [{ ...repo, portVariable: 'PORT', cleanupCommand: 'make down' }] })
    const saved = applySettingsPatch(defaultSettings, patch)
    expect(saved.repos[0]).toEqual({ ...repo, portVariable: 'PORT', cleanupCommand: 'make down' })
    expect(applySettingsPatch(saved, { repos: [repo] }).repos[0]).toEqual(repo)
  })
  it('a ticket keeps its port, and one that is none is left out', () => {
    const t = { id: 'a', source: 'manual', key: 'TD-1', title: 't', createdAt: 1, updatedAt: 1, done: false }
    expect(ticketSchema.parse({ ...t, port: 41020, portWas: 41010 })).toMatchObject({ port: 41020, portWas: 41010 })
    for (const port of [80, 70000, 41020.5, '41020', null]) expect(ticketSchema.parse({ ...t, port }).port).toBeUndefined()
  })
})
