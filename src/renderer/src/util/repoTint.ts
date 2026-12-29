import { REPO_TINTS } from '@shared/theme'

/**
 * Which of the theme's six repo tints a repo wears (Ruling P11): a hash of its path, so the colour is the same on every
 * launch and in every theme, and a trailing slash does not change it. FNV-1a, 32 bit.
 */
export function repoTintIndex(path: string): number {
  let h = 0x811c9dc5
  for (const ch of path.replace(/[\\/]+$/, '')) {
    h ^= ch.codePointAt(0) ?? 0
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % REPO_TINTS
}
