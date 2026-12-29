// How the set-up check runs its two programs, with stand-ins of this folder for both: neither the real Claude Code nor anything of Apple's.
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createSetupCheck, runProgram } from '../../src/main/setupCheck'

let dir: string
const file = (name: string): string => join(dir, name)
const program = async (name: string, script: string): Promise<string> => {
  await writeFile(file(name), `#!/bin/sh\n${script}\n`)
  await chmod(file(name), 0o755)
  return file(name)
}
beforeEach(async () => void (dir = await realpath(await mkdtemp(join(tmpdir(), 'td-setup-')))))
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

/** As on Linux, where git is only looked for: so nothing but the stand-in runs. */
const look = async (script: string) => {
  const binary = await program('claude', script)
  const claude = { info: async () => ({ binary, version: '2.1.358', caps: detectCapabilities('2.1.358') }), invalidate: () => undefined }
  return createSetupCheck({ claude, platform: 'linux', env: { PATH: '/usr/bin:/bin', HOME: dir }, home: dir, cwd: file('runs'), isFile: async () => false })()
}

describe('the sign-in, as a program answers', () => {
  it.each([
    ['yes', 0, true],
    ['no', 1, false]
  ])('%s: it is read whatever number the program ends with', async (signedIn, code, loggedIn) => {
    const check = await look(`echo "$@" > '${file('args')}'\npwd > '${file('cwd')}'\nprintf '{ "loggedIn": ${loggedIn}, "email": "jane.doe@example.com" }'\nexit ${code}`)
    expect(check.signedIn).toBe(signedIn)
    expect((await readFile(file('args'), 'utf8')).trim()).toBe('auth status')
    expect((await readFile(file('cwd'), 'utf8')).trim()).toBe(file('runs'))
    expect(JSON.stringify(check)).not.toContain('jane')
  })

  it('one that fails says nothing of its words, neither to the window nor into a log', async () => {
    const logs = (['log', 'warn', 'error'] as const).map((how) => vi.spyOn(console, how))
    expect((await look('echo "no such command for jane.doe@example.com" >&2\nexit 2')).signedIn).toBe('unknown')
    for (const log of logs) expect(log).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('one that wants to be told something gets nothing, and goes on', async () => {
    expect((await look(`cat > /dev/null\nprintf '{"loggedIn":true}'`)).signedIn).toBe('yes')
  })
})

describe('a program that does not end', () => {
  it('is ended after its time, and what it has said until then is no answer', async () => {
    const slow = await program('slow', `printf '{"loggedIn":true}'\nexec sleep 30`)
    const began = performance.now()
    expect(await runProgram(slow, [], { env: { PATH: '/usr/bin:/bin' }, timeoutMs: 500 })).toMatchObject({ code: null })
    expect(performance.now() - began).toBeLessThan(10_000)
  })

  it('and one that is not there is no answer either', async () => {
    expect(await runProgram(file('nowhere'), [], { env: {}, timeoutMs: 500 })).toEqual({ code: null, out: '' })
  })
})
