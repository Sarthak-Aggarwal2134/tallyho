// The plugins that are on in the user's Claude Code, for "What a ticket session loads". The files are only read. A marketplace plugin is
// on only with an entry that says so (settings-reference docs, `enabledPlugins`). Those that only a repository or a claude.ai account
// brings have no entry here and are not known to the app.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isPluginId, type SessionPluginsView } from '@shared/sessionLoads'
import { isJson, readClaudeSettings, type Json } from '../memory/limit'
import { readCappedText } from '../untrustedFile'

const MAX_BYTES = 1024 * 1024

/** An organisation's file that is not there or cannot be read says nothing: Claude Code goes by its own reading of it. */
async function managed(path: string): Promise<Json> {
  const read = await readCappedText(path, MAX_BYTES, 'Too large.')
  if (!read.ok) return {}
  try {
    const all: unknown = JSON.parse(read.text)
    return isJson(all) && isJson(all['enabledPlugins']) ? all['enabledPlugins'] : {}
  } catch {
    return {}
  }
}

/** What an organisation says on this Mac, by its files (`managed-settings.json`, then those of `managed-settings.d` by name). */
async function organisationSays(folder: string): Promise<Json> {
  const parts = await readdir(join(folder, 'managed-settings.d')).catch(() => [])
  const files = [join(folder, 'managed-settings.json'), ...parts.filter((name) => name.endsWith('.json')).sort().map((name) => join(folder, 'managed-settings.d', name))]
  return Object.assign({}, ...(await Promise.all(files.map(managed)))) as Json
}

/** `claudeDir`: the user's Claude Code folder. `organisation`: the folder of managed settings. */
export async function readSessionPlugins(claudeDir: string, organisation: string): Promise<SessionPluginsView> {
  const own = await readClaudeSettings(claudeDir)
  const entries = own?.['enabledPlugins'] ?? {}
  if (own === undefined || !isJson(entries)) return { plugins: [], unreadable: true }
  const theirs = await organisationSays(organisation)
  const ids = [...new Set([...Object.keys(entries), ...Object.keys(theirs)])].filter(isPluginId).sort()
  const plugins = ids.flatMap((id) => (theirs[id] === true ? [{ id, ofOrganisation: true as const }] : theirs[id] !== false && entries[id] === true ? [{ id }] : []))
  return { plugins }
}
