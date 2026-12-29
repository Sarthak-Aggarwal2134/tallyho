import { useState } from 'react'

/** What went wrong with one thing (`about`). It is never said of the next one that stands in its place, also when the answer comes late. */
export function useProblemOf(about: string | undefined): [string | null, (problem: string | null) => void] {
  const [said, setSaid] = useState<{ about: string | undefined; problem: string } | undefined>(undefined)
  return [said?.about === about ? (said?.problem ?? null) : null, (problem) => setSaid(problem === null ? undefined : { about, problem })]
}
