import { describe, expect, it } from 'vitest'
import { defaultSettings, type RepoSettings, type Settings } from '@shared/settings'
import { networkList } from '../../src/main/trust/networkList'

const repo = (path: string, setupCommand?: string): RepoSettings => ({
  path,
  jiraProjectKeys: [],
  branchTemplate: '{key}-{title}',
  ...(setupCommand !== undefined && { setupCommand })
})
const withRepos = (...repos: RepoSettings[]): Settings => ({ ...defaultSettings, repos })
const token = { configured: true, site: 'https://acme.atlassian.net', email: 'me@acme.test' }

const github = { host: 'github.com', why: expect.stringMatching(/^Only when you look at a pull request.*your own gh.*when you press "Send"/) as string }

describe('networkList: what the app itself connects to (spec §5.10)', () => {
  it('network list: GitHub only for a pull request, jira host with token, never telemetry', () => {
    expect(networkList(defaultSettings, { configured: false })).toEqual([github])
    // A repo without a setup command adds nothing; nor does a Jira site without a saved token.
    expect(networkList(withRepos(repo('/work/app')), { configured: false })).toEqual([github])
    expect(networkList(defaultSettings, { configured: false, site: 'https://acme.atlassian.net' })).toEqual([github])

    expect(networkList(defaultSettings, token)).toEqual([
      { host: 'acme.atlassian.net', why: 'Direct Jira sync with your API token: reads your tickets and their descriptions. To ask when each was assigned to you, it sends their keys to this site, your own Jira. It changes the status of an issue there only when you pick one, and creates an issue only when you press "Create in Jira". When you search all of Jira, it sends the words of that search. When you ask for all tasks under an epic, it sends the key of that epic.' },
      github
    ])

    // Claude Code's own traffic is noted beside the list, never in it; and nothing is ever telemetry or an update check.
    const all = networkList(withRepos(repo('/work/app', 'npm ci')), token)
    expect(all).toHaveLength(3)
    for (const e of all) expect(`${e.host} ${e.why}`).not.toMatch(/anthropic|claude\.ai|telemetry|analytics|crash|sentry|update/i)
  })

  it('names Codex once it is found on this Mac, as the app starts it by itself', () => {
    const codex = { host: 'Codex', why: 'Codex asks its own service for your limits, every ten minutes while the app is in front, and when you open the card.' }
    expect(networkList(defaultSettings, { configured: false }, true)).toEqual([github, codex])
    expect(networkList(withRepos(repo('/work/app', 'npm ci')), token, true).map((e) => e.host)).toEqual(['acme.atlassian.net', 'github.com', 'npm ci', 'Codex'])
    expect(networkList(defaultSettings, { configured: false }, false)).toEqual([github])
  })

  it('names each repo setup command: the app runs it in new worktrees, and it connects wherever it does', () => {
    expect(networkList(withRepos(repo('/work/app', 'npm ci'), repo('/work/api'), repo('/work/web/', ' pnpm i ')), { configured: false })).toEqual([
      github,
      { host: 'npm ci', why: 'Your setup command for app. The app runs it in each new ticket worktree; it connects wherever that command does.' },
      { host: 'pnpm i', why: 'Your setup command for web. The app runs it in each new ticket worktree; it connects wherever that command does.' }
    ])
  })

  it('names the clean-up command too', () => {
    expect(networkList(withRepos({ ...repo('/work/app', 'npm ci'), cleanupCommand: ' docker compose down ' }, { ...repo('/work/web'), cleanupCommand: ' ' }), { configured: false }).slice(1)).toEqual([
      { host: 'npm ci', why: expect.any(String) as string },
      { host: 'docker compose down', why: 'Your clean-up command for app. The app runs it in a worktree before that is removed, each time only after a press of yours; it connects wherever that command does.' }
    ])
  })
})
