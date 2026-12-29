import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { readSessionPlugins } from '../../src/main/claude/sessionPlugins'

describe('the plugins that are on in the user’s Claude Code', () => {
  let user: string
  let org: string
  const settings = (dir: string, name: string, all: unknown) => writeFile(join(dir, name), typeof all === 'string' ? all : JSON.stringify(all))
  beforeEach(async () => {
    const root = await mkdtemp(join(tmpdir(), 'td-plugins-'))
    user = join(root, 'claude')
    org = join(root, 'org')
    await mkdir(user)
    await mkdir(org)
  })

  it('are those that the user’s settings file turns on', async () => {
    await settings(user, 'settings.json', { enabledPlugins: { 'notes@team': true, 'off@team': false, 'lint@work': true, 'odd@team': 'yes', 'no-marketplace': true } })
    expect(await readSessionPlugins(user, org)).toEqual({ plugins: [{ id: 'lint@work' }, { id: 'notes@team' }] })
  })
  it('are none without a settings file, or without the key', async () => {
    expect(await readSessionPlugins(user, org)).toEqual({ plugins: [] })
    await settings(user, 'settings.json', { model: 'opus' })
    expect(await readSessionPlugins(user, org)).toEqual({ plugins: [] })
  })
  it.each(['{ not json', '[]', { enabledPlugins: 'all' }])('cannot be told from %j, and the file is left as it is', async (all) => {
    await settings(user, 'settings.json', all)
    const before = await readFile(join(user, 'settings.json'), 'utf8')
    expect(await readSessionPlugins(user, org)).toEqual({ plugins: [], unreadable: true })
    expect(await readFile(join(user, 'settings.json'), 'utf8')).toBe(before)
  })
  it('that an organisation turns on are marked, and those that it turns off are not there', async () => {
    await settings(user, 'settings.json', { enabledPlugins: { 'notes@team': true, 'guard@work': true, 'games@fun': true } })
    await settings(org, 'managed-settings.json', { enabledPlugins: { 'guard@work': true, 'games@fun': false } })
    await mkdir(join(org, 'managed-settings.d'))
    await settings(join(org, 'managed-settings.d'), '10-more.json', { enabledPlugins: { 'audit@work': true } })
    await settings(join(org, 'managed-settings.d'), 'broken.json', '{')
    expect(await readSessionPlugins(user, org)).toEqual({ plugins: [{ id: 'audit@work', ofOrganisation: true }, { id: 'guard@work', ofOrganisation: true }, { id: 'notes@team' }] })
  })
})
