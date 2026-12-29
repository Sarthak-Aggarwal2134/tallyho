import { spawnSync } from 'node:child_process'

/** Whether the process runs. One that is dead has a number still until its parent has asked how it ended. */
export function isAlive(pid: number): boolean {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()
  return state !== '' && !state.startsWith('Z')
}

/** The same as text, so that a test which finds one says what it was: a process that is on its way out has an `E` in its state. */
export const describeProcess = (pid: number): string => spawnSync('ps', ['-o', 'pid=,ppid=,pgid=,stat=,etime=,command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim().slice(0, 160)
