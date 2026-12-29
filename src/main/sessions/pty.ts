export interface PtyLike {
  onData(cb: (d: string) => void): void
  onExit(cb: (e: { exitCode: number }) => void): void
  write(d: string): void
  resize(c: number, r: number): void
  kill(): void
  pid: number
}

export type PtyFactory = (
  file: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; cols: number; rows: number }
) => PtyLike

type NodePty = typeof import('node-pty')
type RealPty = ReturnType<NodePty['spawn']>

/**
 * Wraps node-pty. The native module loads on first spawn (dynamic import), so tests and
 * code paths that never spawn do not load it. Calls made before it has loaded are queued.
 */
export const nodePtyFactory: PtyFactory = (file, args, opts) => {
  const dataCbs: Array<(d: string) => void> = []
  const exitCbs: Array<(e: { exitCode: number }) => void> = []
  let real: RealPty | undefined
  let killed = false
  const queued: Array<(p: RealPty) => void> = []
  const whenReady = (fn: (p: RealPty) => void): void => {
    if (real) fn(real)
    else queued.push(fn)
  }
  const fail = (message: string): void => {
    for (const cb of dataCbs) cb(`\r\n${message}\r\n`)
    for (const cb of exitCbs) cb({ exitCode: 1 })
  }

  void import('node-pty')
    .then((nodePty) => {
      if (killed) return fail('Terminal closed before it started.')
      const p = nodePty.spawn(file, args, { name: 'xterm-256color', cols: opts.cols, rows: opts.rows, cwd: opts.cwd, env: opts.env })
      real = p
      p.onData((d) => {
        for (const cb of dataCbs) cb(d)
      })
      p.onExit((e) => {
        // A killed process has code 0 and a signal: told apart from a clean exit as a shell does, 128 + the signal.
        const exitCode = e.exitCode === 0 && e.signal ? 128 + e.signal : e.exitCode
        for (const cb of exitCbs) cb({ exitCode })
      })
      for (const fn of queued.splice(0)) fn(p)
    })
    .catch((e: unknown) => fail(`Could not start the terminal: ${e instanceof Error ? e.message : String(e)}`))

  return {
    get pid() {
      return real?.pid ?? 0
    },
    onData: (cb) => void dataCbs.push(cb),
    onExit: (cb) => void exitCbs.push(cb),
    write: (d) => whenReady((p) => p.write(d)),
    resize: (c, r) => whenReady((p) => p.resize(c, r)),
    kill: () => {
      killed = true
      whenReady((p) => p.kill())
    }
  }
}
