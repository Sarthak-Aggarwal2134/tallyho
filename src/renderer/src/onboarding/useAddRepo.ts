import { useCallback } from 'react'
import type { RepoSettings } from '@shared/settings'
import { DEFAULT_TEMPLATE } from '../settings/settingsForm'
import { errorMessage, getApi } from '../api'
import { inTurn, saveSettings } from '../settings/saveSettings'
import { sameRepo } from '../util/repoPath'

/**
 * Pick a folder, add it to the saved repos and update the store. Resolves with the saved repo, also when Settings had it already;
 * undefined for a cancelled pick, which does nothing, for one that `isDealtWith` has taken, and for a failure, which goes to `onError`.
 */
export function useAddRepo(onError?: (message: string) => void, isDealtWith?: (picked: string) => boolean): () => Promise<RepoSettings | undefined> {
  return useCallback(async () => {
    try {
      const api = getApi()
      const picked = await api.settings.pickRepo()
      if (!picked || isDealtWith?.(picked)) return undefined
      return await inTurn(async () => {
        const current = await api.settings.read()
        const known = current.repos.find((r) => sameRepo(r.path, picked))
        if (known) return known
        // The repo list only, shown once main has saved it with its real path.
        const saved = await saveSettings({ repos: [...current.repos, { path: picked, jiraProjectKeys: [], branchTemplate: DEFAULT_TEMPLATE }] }, { optimistic: false })
        // Main may have it already under another name for the folder: then the new one is not the last.
        return saved.repos.find((r) => sameRepo(r.path, picked)) ?? saved.repos.at(-1)
      })
    } catch (err) {
      onError?.(errorMessage(err))
      return undefined
    }
  }, [onError, isDealtWith])
}
