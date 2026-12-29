import { sanitizePaste } from './sanitize'

/** What a shell reads as more than part of a name. Letters of any language are left as they are, as Terminal does. */
const SPECIAL = /[^\w\-./:@%+=,\u0080-\uffff]/g

/**
 * File paths as one text to paste: each backslash-escaped, one space between two. Undefined when any is not absolute or
 * has a control character: a path is pasted as it is or not at all, never as another one.
 */
export function pastePaths(paths: string[]): string | undefined {
  // Tabs and line breaks are part of an ordinary paste, and never of a path.
  const pasteable = (p: string): boolean => p.startsWith('/') && !/[\t\n]/.test(p) && sanitizePaste(p) === p
  if (paths.length === 0 || !paths.every(pasteable)) return undefined
  return paths.map((p) => p.replace(SPECIAL, '\\$&')).join(' ')
}
