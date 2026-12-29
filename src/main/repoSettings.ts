import { realpath } from 'node:fs/promises'
import type { RepoSettings, Settings } from '@shared/settings'
import { withUnknown } from '@shared/settingsPatch'

const realpathOr = (p: string): Promise<string> => realpath(p).catch(() => p)

/** The settings entry for a repo, comparing real paths on both sides (raw value when a path cannot be resolved). */
export async function findRepoSettings(settings: Settings, repoPath: string): Promise<RepoSettings | undefined> {
  const target = await realpathOr(repoPath)
  for (const r of settings.repos) {
    if ((await realpathOr(r.path)) === target) return r
  }
  return undefined
}

/**
 * The list of repos that the window sends, as it is saved. A new one gets the real path of its folder, so that it compares equal with the
 * tickets' own, and none that is there already gets a second row. One that is there keeps the path it has, also when its folder was
 * moved and a link left: under another path the window would have it twice, with what is not saved yet at the old one. So does one of
 * `removed`, which an Undo brings back, with what a newer version of the app had saved in it.
 */
export async function reposToSave(sent: readonly RepoSettings[], saved: readonly RepoSettings[], removed: readonly RepoSettings[], real: (path: string) => Promise<string> = realpathOr): Promise<RepoSettings[]> {
  const known = new Set([...saved, ...removed].map((r) => r.path))
  const rows = await Promise.all(withUnknown(removed, sent).map(async (r) => ({ r, folder: await real(r.path), isKnown: known.has(r.path) })))
  return rows
    .filter((row, i) => !rows.some((x, j) => (row.isKnown ? j < i && x.r.path === row.r.path : x.folder === row.folder && (x.isKnown || j < i))))
    .map(({ r, folder, isKnown }) => (isKnown ? r : { ...r, path: folder }))
}
