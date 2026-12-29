// What the session of a ticket loads at its start, and the user's choice to leave parts out to save tokens. All is on unless the user
// has turned it off. Claude Code takes it per session in `--settings` (main/claude/args.ts).

/** `name@marketplace`, as Claude Code's settings write it: one word on each side. */
export const PLUGIN_ID_PATTERN = /^[^\s@\p{C}]{1,100}@[^\s@\p{C}]{1,100}$/u
export const MAX_PLUGINS_OFF = 200
export const isPluginId = (id: unknown): id is string => typeof id === 'string' && PLUGIN_ID_PATTERN.test(id)

export interface LoadablePlugin {
  id: string
  /** The organisation turns it on: the app cannot turn it off. */
  ofOrganisation?: true
}

/** The plugins that are on in the user's Claude Code, and why there may be no choice. */
export interface SessionPluginsView {
  plugins: LoadablePlugin[]
  /** The user's settings file of Claude Code cannot be read. */
  unreadable?: true
  /** Claude Code is too old to take this for one session, or there is none. */
  tooOld?: true
}

export interface SessionLoads {
  sessionConnectorsOff: boolean
  /** Ids of plugins. One that is gone from the user's Claude Code stays here, for when it is back. */
  sessionPluginsOff: string[]
}

/** A plugin by its name alone, or with its marketplace where two have one name. */
export function pluginLabel(id: string, all: readonly string[]): string {
  const [name, marketplace] = id.split('@') as [string, string]
  return all.some((other) => other !== id && other.startsWith(`${name}@`)) ? `${name} (${marketplace})` : name
}

/** What a new session goes without, as the Start window says it; null when nothing. */
export function startsWithout({ sessionConnectorsOff, sessionPluginsOff }: SessionLoads, { plugins, unreadable, tooOld }: SessionPluginsView): string | null {
  if (tooOld) return null
  // With the file unreadable nobody knows which are still there.
  const count = unreadable ? sessionPluginsOff.length : plugins.filter((p) => !p.ofOrganisation && sessionPluginsOff.includes(p.id)).length
  const parts = [...(sessionConnectorsOff ? ['the connectors'] : []), ...(count > 0 ? [`${count} ${count === 1 ? 'plugin' : 'plugins'}`] : [])]
  return parts.length > 0 ? `Starts without ${parts.join(' and ')}.` : null
}
