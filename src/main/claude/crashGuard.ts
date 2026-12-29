// The end of a run of Claude Code that must not outlive the app: also when that is killed or crashes, and can end nothing itself.
import { spawn, type ChildProcess } from 'node:child_process'

/** `read` ends with the app: the system closes the app's side of the pipe then. A line on it says that there is nothing to end any more. */
const GUARD = 'read -r _ || kill -KILL -- "-$1"'

/** Ends the group of `child`, which is one of its own. False when nobody is left in it. */
export function killGroup(child: ChildProcess): boolean {
  if (child.pid === undefined) return false
  try {
    return process.kill(-child.pid, 'SIGKILL')
  } catch {
    return child.kill('SIGKILL')
  }
}

/** Stands beside the group of `pid`. Returns what calls it off. */
export function guardFor(pid: number | undefined): () => void {
  if (pid === undefined) return () => undefined
  const guard = spawn('/bin/sh', ['-c', GUARD, 'sh', String(pid)], { detached: true, env: {}, stdio: ['pipe', 'ignore', 'ignore'] })
  // Without it the app's own end of the process is still there.
  guard.on('error', (e) => console.error('The guard beside Claude Code', e))
  guard.stdin.on('error', () => undefined)
  return () => void guard.stdin.end('\n')
}
