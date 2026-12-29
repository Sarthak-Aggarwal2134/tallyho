/**
 * One at a time, in call order, for whatever reads the whole list and then writes several tickets: a Slack report, a Jira sync, a
 * thread that gets its own ticket. Two at once could both see a thread or a key as absent, or move a thread that the other one
 * is writing. Not to be called from inside itself: it would wait for its own end.
 */
let chain: Promise<unknown> = Promise.resolve()

export function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(run)
  chain = next.catch(() => undefined)
  return next
}
