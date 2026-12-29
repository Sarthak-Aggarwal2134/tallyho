import { describe, expect, it } from 'vitest'
import { getClaudeVersion } from '../../src/main/claude/binary'

describe('getClaudeVersion', () => {
  it('version probe runs with the extended PATH (M6)', async () => {
    let env: NodeJS.ProcessEnv | undefined
    const version = await getClaudeVersion(
      '/x/claude',
      async (_file, _args, e) => ((env = e), '2.1.352 (Claude Code)\n'),
      { PATH: '/usr/bin:/bin', HOME: '/h' },
      '/h'
    )
    expect(version).toBe('2.1.352')
    const dirs = (env?.PATH ?? '').split(':')
    expect(dirs).toEqual(expect.arrayContaining(['/h/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']))
    expect(env?.HOME).toBe('/h')
  })

  it('returns null when the probe fails', async () => {
    expect(await getClaudeVersion('/x', async () => { throw new Error('nope') })).toBeNull()
  })
})
