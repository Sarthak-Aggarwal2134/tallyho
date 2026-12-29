// The tiles that say where a ticket is from, in themes that the app has no warning about: each reads on every ground that a row can have, also where a
// theme lets one of them show what is under it, and no two look alike.
import { describe, expect, it } from 'vitest'
import { colorDistance, contrastRatio, deriveCssVars, mix, themeSchema, themeWarnings, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'

const TILES = ['slack', 'jira', 'teams', 'manual'] as const
const over = (ground: string, ink: string): string => mix(ground, ink.slice(0, 7), ink.length === 9 ? parseInt(ink.slice(7), 16) / 255 : 1)
/** The sidebar itself, the row that is chosen, and the one under the pointer. */
function grounds(v: Record<string, string>, base: string): Record<string, string> {
  const back = over(base, v['--backdrop']!)
  const raised = over(back, v['--bg-raised']!)
  return { backdrop: back, chosen: raised, hover: mix(mix(back, raised, 0.5), v['--text']!, 0.06) }
}
/** What does not read, and what looks like another. */
function faults(theme: Theme): string[] {
  const v = deriveCssVars(theme)
  const low = Object.entries(grounds(v, theme.type === 'dark' ? '#000000' : '#ffffff')).flatMap(([name, g]) =>
    TILES.flatMap((s) => {
      const c = contrastRatio(v[`--source-${s}`]!, over(g, v[`--source-${s}-bg`]!))
      return c < 3 ? [`${theme.id}: ${s} on ${name} ${c.toFixed(2)}`] : []
    })
  )
  const same = TILES.flatMap((a) => TILES.flatMap((b) => (a < b && colorDistance(v[`--source-${a}`]!, v[`--source-${b}`]!) < 12 ? [`${theme.id}: ${a} looks like ${b}`] : [])))
  return [...low, ...same]
}
const isGood = (t: Theme): boolean => !themeWarnings(t).includes('Low contrast')

let seed = 7
const r = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const hex = (n: number): string => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0')
const grey = (n: number): string => `#${hex(n)}${hex(n)}${hex(n)}`
const any = (lo: number, hi: number): string => `#${[0, 0, 0].map(() => hex(lo + r() * (hi - lo))).join('')}`
function random(i: number, isGrey: boolean): Theme {
  const dark = r() < 0.5
  const c = (lo: number, hi: number): string => (isGrey ? grey(lo + r() * (hi - lo)) : any(lo, hi))
  const ground = (): string => (dark ? c(0, 60) : c(200, 255))
  const ink = (): string => (dark ? c(150, 255) : c(0, 120))
  // Half of them let something show through the raised ground.
  const raised = r() < 0.5 ? {} : { bgRaised: `${dark ? '#ffffff' : '#000000'}${hex(4 + r() * 24)}` }
  return { format: 1, id: `r${i}`, name: 'R', type: dark ? 'dark' : 'light', colors: { background: ground(), backdrop: ground(), surface: ground(), surfaceAlt: ground(), border: c(60, 200), text: dark ? c(220, 255) : c(0, 40), textMuted: ink(), accent: ink(), accentText: dark ? '#111111' : '#ffffff', danger: ink(), warning: ink(), success: ink(), info: ink(), ...raised } }
}

describe('the tiles read, and are told apart', () => {
  it('in the themes of the app', () => {
    expect(BUILTIN_THEMES.flatMap(faults)).toEqual([])
  })

  it.each(['bgRaised', 'surface', 'backdrop'] as const)('in each of them with a %s that lets something show through', (field) => {
    const themes = BUILTIN_THEMES.map((t) => ({ ...t, colors: { ...t.colors, [field]: t.type === 'dark' ? '#ffffff14' : '#00000014' } })).filter(isGood)
    expect(themes.length).toBeGreaterThan(2)
    expect(themes.flatMap(faults)).toEqual([])
  })

  it.each([['colours', false], ['greys alone', true]])('in any theme of the user without a warning, of %s', (_name, isGrey) => {
    const good: Theme[] = []
    for (let i = 0; good.length < 400 && i < 20_000; i++) {
      const t = random(i, isGrey)
      if (isGood(t)) good.push(t)
    }
    expect(good.length).toBeGreaterThan(300)
    expect(good.every((t) => themeSchema.safeParse(t).success)).toBe(true)
    expect(good.flatMap(faults)).toEqual([])
  })
})
