// What is left of the limits, as main tells of it. In a store of its own: only the rings and their card read it.
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import type { ProviderUsage } from '@shared/usage'

const usageStore = create<{ all: ProviderUsage[] }>(() => ({ all: [] }))

export const useUsage = (): ProviderUsage[] => usageStore((s) => s.all)
/** For tests: as after a start of the app. */
export const setUsage = (all: ProviderUsage[]): void => usageStore.setState({ all })

export function listenForUsage(api: Pick<TdApi, 'usage'>): () => void {
  /** What was told while the list was on its way is newer than the list. */
  let isTold = false
  const off = api.usage.onChanged((all) => {
    isTold = true
    setUsage(all)
  })
  api.usage
    .read()
    .then((all) => isTold || setUsage(all))
    .catch(() => undefined)
  return off
}
