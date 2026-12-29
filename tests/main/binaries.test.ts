import { describe, expect, it } from 'vitest'
import { extendedPath, extraBinDirs, findBinary, programEnv } from '../../src/main/binaries'

describe('one binary finder for claude and other programs (M6)', () => {
  it('knows the folders a GUI-launched app may not have on PATH', () => {
    expect(extraBinDirs('/h')).toEqual(['/h/.local/bin', '/opt/homebrew/bin', '/usr/local/bin'])
  })

  it('looks in the given first places, then PATH (absolute entries only), then those folders, then any last ones', async () => {
    const order: string[] = []
    await findBinary('tool', { pathVar: '/a:rel:/b', home: '/h', first: ['/o/tool'], last: ['/l/tool'], exists: async (p) => (order.push(p), false) })
    expect(order).toEqual(['/o/tool', '/a/tool', '/b/tool', '/h/.local/bin/tool', '/opt/homebrew/bin/tool', '/usr/local/bin/tool', '/l/tool'])
  })

  it('returns the first that exists, or null', async () => {
    expect(await findBinary('tool', { pathVar: '/a', home: '/h', exists: async (p) => p === '/opt/homebrew/bin/tool' })).toBe('/opt/homebrew/bin/tool')
    expect(await findBinary('tool', { pathVar: undefined, home: '/h', exists: async () => false })).toBeNull()
  })

  it('extends a PATH with the missing folders, once each, keeping its own order first', () => {
    expect(extendedPath('/usr/bin:/usr/local/bin', '/h')).toBe('/usr/bin:/usr/local/bin:/h/.local/bin:/opt/homebrew/bin')
    expect(extendedPath(undefined, '/h')).toBe('/h/.local/bin:/opt/homebrew/bin:/usr/local/bin')
  })
})

describe('the environment of the programs that the app runs', () => {
  it('has no port of a session that the app was started from: git, gh and the editor would hand it on', () => {
    process.env['TD_PORT'] = '41070'
    try {
      expect('TD_PORT' in programEnv()).toBe(false)
      expect(programEnv()['PATH']).toContain('/usr/local/bin')
    } finally {
      delete process.env['TD_PORT']
    }
  })
})
