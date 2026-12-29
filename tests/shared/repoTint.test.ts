import { describe, expect, it } from 'vitest'
import { colorDistance, contrastRatio, deriveCssVars, REPO_TINTS } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { repoTintIndex } from '../../src/renderer/src/util/repoTint'

describe('repoTintIndex (Ruling P11)', () => {
  it('is stable: the same path always picks the same tint, trailing slashes aside', () => {
    expect(repoTintIndex('/work/payments-api')).toBe(repoTintIndex('/work/payments-api'))
    expect(repoTintIndex('/work/payments-api/')).toBe(repoTintIndex('/work/payments-api'))
  })

  it('stays inside the six tints and spreads a realistic set of repos over several of them', () => {
    const paths = ['/work/payments-api', '/work/web-app', '/work/docs', '/work/infra', '/work/mobile', '/work/data', '/work/auth', '/work/search']
    const picks = paths.map(repoTintIndex)
    for (const p of picks) expect(p).toBeGreaterThanOrEqual(0)
    for (const p of picks) expect(p).toBeLessThan(REPO_TINTS)
    expect(new Set(picks).size).toBeGreaterThanOrEqual(4)
  })
})

describe.each(BUILTIN_THEMES.map((t) => [t.id, t] as const))('repo tints in theme %s', (_id, theme) => {
  const vars = deriveCssVars(theme)
  const idx = [...Array(REPO_TINTS).keys()]

  it('has six tints, each with its own ink, defined by the engine', () => {
    for (const i of idx) {
      expect(vars[`--repo-tint-${i}`], `tint ${i}`).toMatch(/^#[0-9a-f]{6}/i)
      expect(vars[`--repo-tint-ink-${i}`], `ink ${i}`).toMatch(/^#[0-9a-f]{6}/i)
    }
    expect(vars[`--repo-tint-${REPO_TINTS}`]).toBeUndefined()
  })

  it('the tile text passes 4.5:1 on every tint', () => {
    for (const i of idx) expect(contrastRatio(vars[`--repo-tint-ink-${i}`]!, vars[`--repo-tint-${i}`]!), `ink ${i} on tint ${i}`).toBeGreaterThanOrEqual(4.5)
  })

  it('the tints are told apart from each other', () => {
    for (const i of idx) for (const j of idx) if (i < j) expect(colorDistance(vars[`--repo-tint-ink-${i}`]!, vars[`--repo-tint-ink-${j}`]!), `${i} vs ${j}`).toBeGreaterThan(10)
  })
})
