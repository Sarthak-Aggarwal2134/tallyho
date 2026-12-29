// How the branches of each repo are named, as main knows it. It comes after the first drawing, so nothing waits for it.
import { useEffect, useState } from 'react'
import type { BranchFound } from '@shared/branchForm'
import { getApi } from '../api'

/** `use`: the repos that are shown, so that main looks at them again when their look is old. */
export function useBranchForms(use: readonly string[]): Record<string, BranchFound> {
  const [found, setFound] = useState<Record<string, BranchFound>>({})
  const asked = use.join('\n')
  useEffect(() => {
    let live = true
    // A window over an API without it, as in a test, has the names as before.
    const branches = getApi().branches as ReturnType<typeof getApi>['branches'] | undefined
    const off = branches?.onChanged(setFound)
    // Without it the names are as before, and nothing is said.
    branches
      ?.forms(asked === '' ? [] : asked.split('\n'))
      .then((all) => live && setFound((cur) => ({ ...all, ...cur })))
      .catch(() => undefined)
    return () => {
      live = false
      off?.()
    }
  }, [asked])
  return found
}
