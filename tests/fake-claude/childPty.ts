import { spawn } from 'node:child_process'
import type { PtyFactory } from '../../src/main/sessions/pty'

/** Test adapter: runs the file with `node` over plain pipes, no native pty. */
export const childPtyFactory: PtyFactory = (file, args, opts) => {
  const child = spawn(process.execPath, [file, ...args], { cwd: opts.cwd, env: opts.env, stdio: 'pipe' })
  // As the real one: a write to a process that has just ended is lost and only logged (node-pty 1.1.0, tried).
  child.stdin.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE' && e.code !== 'ERR_STREAM_DESTROYED') throw e
  })
  return {
    pid: child.pid ?? 0,
    onData(cb) {
      child.stdout.on('data', (d: Buffer) => cb(d.toString('utf8')))
      child.stderr.on('data', (d: Buffer) => cb(d.toString('utf8')))
    },
    onExit(cb) {
      child.on('close', (code) => cb({ exitCode: code ?? 1 }))
    },
    write: (d) => void child.stdin.write(d),
    resize: () => undefined,
    kill: () => void child.kill()
  }
}
