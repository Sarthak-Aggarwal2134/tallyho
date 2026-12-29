/**
 * How much processor time `work` takes, in milliseconds. What other programs do meanwhile does not count, as it would by the clock:
 * on a busy Mac a test can wait longer for its turn than its work takes.
 */
export function cpuMs(work: () => unknown): number {
  const before = process.cpuUsage()
  work()
  const { user, system } = process.cpuUsage(before)
  return (user + system) / 1000
}
