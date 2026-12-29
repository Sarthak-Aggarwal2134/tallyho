// So many pieces of work at once and no more: each starts a git, and hundreds of them at the same time hold up the whole Mac.

/** `isUrgent`: somebody looks at it now, so it goes before all that wait. */
export function createTurns(most: number): <T>(work: () => Promise<T>, isUrgent?: boolean) => Promise<T> {
  const waiting: Record<'urgent' | 'later', Array<() => void>> = { urgent: [], later: [] }
  let running = 0
  return async (work, isUrgent = false) => {
    // Whoever ends hands its place on, so nobody can come in between.
    if (running >= most) await new Promise<void>((begin) => waiting[isUrgent ? 'urgent' : 'later'].push(begin))
    else running++
    try {
      return await work()
    } finally {
      const next = waiting.urgent.shift() ?? waiting.later.shift()
      if (next) next()
      else running--
    }
  }
}
