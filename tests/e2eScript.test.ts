import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const scriptPath = join(__dirname, '../scripts/e2e-smoke.mjs')

describe('scripts/e2e-smoke.mjs (M14)', () => {
  it('writes its screenshots to out/e2e, never over the tracked docs/screenshots', () => {
    const script = readFileSync(scriptPath, 'utf8')
    expect(script).not.toContain('docs/screenshots')
    expect(script).toContain("join(root, 'out', 'e2e')")
  })
})

describe('scripts/e2e-smoke.mjs --matrix (Task 17)', () => {
  const list = (): string[] => {
    const r = spawnSync('node', [scriptPath, '--matrix', '--list'], { encoding: 'utf8' })
    expect(r.status).toBe(0)
    return r.stdout.split('\n').filter(Boolean)
  }

  it('lists 16 shots with the expected names, in out/e2e/v1.1', () => {
    const names = list()
    const themes = ['light', 'dark', 'thread', 'dracula']
    const layouts = ['dashboard-first', 'side-by-side', 'flip']
    expect(names).toEqual([
      ...themes.flatMap((t) => layouts.map((l) => `${t}-${l}.png`)),
      'phone-light.png',
      'phone-dark.png',
      'tour-1.png',
      'tour-6.png'
    ])
    expect(names).toHaveLength(16)
  })

  it('never writes under docs/', () => {
    expect(readFileSync(scriptPath, 'utf8')).toContain("join(root, 'out', 'e2e', 'v1.1')")
  })
})
