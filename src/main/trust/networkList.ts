// Settings → About's network list (spec §5.10): every place the app itself connects to with the current settings.
// Claude Code's own traffic (to Anthropic, and the watcher's connectors) is noted beside the list, never in it: the app
// does not make those connections. There is no telemetry, crash reporting or update check to list.
import { basename } from 'node:path'
import type { NetworkEntry } from '@shared/ipc'
import type { JiraStatus } from '@shared/jira'
import { WHY_GITHUB } from '@shared/pulls'
import type { Settings } from '@shared/settings'
import { CODEX_CONNECTION } from '@shared/usage'

const hostOf = (site: string): string | null => {
  try {
    return new URL(site).hostname
  } catch {
    return null
  }
}

/** GitHub, which is asked only in the Changes tab. The Jira host once an API token is saved; each repo's setup and clean-up command, which the app runs itself; Codex, when it is on this Mac, as the app starts it without a click. */
export function networkList(s: Settings, jira: JiraStatus, hasCodex = false): NetworkEntry[] {
  const out: NetworkEntry[] = []
  const host = jira.configured && jira.site !== undefined ? hostOf(jira.site) : null
  if (host) {
    const why =
      'Direct Jira sync with your API token: reads your tickets and their descriptions. To ask when each was assigned to you, it sends their keys to this site, your own Jira. It changes the status of an issue there only when you pick one, and creates an issue only when you press "Create in Jira". When you search all of Jira, it sends the words of that search. When you ask for all tasks under an epic, it sends the key of that epic.'
    out.push({ host, why })
  }
  out.push({ host: 'github.com', why: WHY_GITHUB })
  for (const r of s.repos) {
    const [setup, cleanup] = [r.setupCommand?.trim(), r.cleanupCommand?.trim()]
    const name = basename(r.path.replace(/\/+$/, '')) || r.path
    if (setup) out.push({ host: setup, why: `Your setup command for ${name}. The app runs it in each new ticket worktree; it connects wherever that command does.` })
    if (cleanup) out.push({ host: cleanup, why: `Your clean-up command for ${name}. The app runs it in a worktree before that is removed, each time only after a press of yours; it connects wherever that command does.` })
  }
  if (hasCodex) out.push(CODEX_CONNECTION)
  return out
}
