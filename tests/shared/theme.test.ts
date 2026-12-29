import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultAppearance, type Appearance } from '@shared/settings'
import {
  ACCENT_MIN_DISTANCE,
  ANSI_COLORS,
  alpha,
  bestTextOn,
  colorDistance,
  contrastRatio,
  deriveCssVars,
  mix,
  parseThemeFile,
  pickActiveTheme,
  themeSchema,
  themeWarnings,
  toXtermTheme,
  type Theme
} from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { THREAD_STEPS } from '../../src/renderer/src/diagram/threadPoints'

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i

function builtin(id: string): Theme {
  const t = BUILTIN_THEMES.find((x) => x.id === id)
  if (!t) throw new Error(`no builtin ${id}`)
  return t
}
/** The object without one key. */
const without = (o: object, key: string): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

function terminalOf(t: Theme): NonNullable<Theme['terminal']> {
  if (!t.terminal) throw new Error(`${t.id} has no terminal block`)
  return t.terminal
}

const dark = builtin('dark')
const light = builtin('light')
const thread = builtin('thread')

/** A valid theme with only the required core colours (no optional colours, terminal or diagram block). */
function minimal(colors: Partial<Theme['colors']> = {}, over: Partial<Theme> = {}): Theme {
  return {
    format: 1,
    id: 'mini',
    name: 'Mini',
    type: 'dark',
    colors: {
      background: '#101010',
      backdrop: '#000000',
      surface: '#181818',
      surfaceAlt: '#202020',
      border: '#333333',
      text: '#eeeeee',
      textMuted: '#aaaaaa',
      accent: '#ff8800',
      accentText: '#000000',
      danger: '#ff5555',
      warning: '#ffcc00',
      success: '#33cc66',
      info: '#aa88ff',
      ...colors
    },
    ...over
  }
}

const reasonFor = (value: unknown): string => {
  const r = parseThemeFile(JSON.stringify(value))
  if (r.ok) throw new Error('expected the file to be refused')
  return r.reason
}

describe('themeSchema', () => {
  it('accepts every builtin', () => {
    for (const t of BUILTIN_THEMES) expect(themeSchema.safeParse(t).success, t.id).toBe(true)
  })

  it('15 builtins (Light, Dark, Thread + 12 named), ids unique, High Contrast has a light and a dark variant', () => {
    expect(BUILTIN_THEMES.map((t) => [t.id, t.type])).toEqual([
      ['light', 'light'],
      ['dark', 'dark'],
      ['thread', 'dark'],
      ['catppuccin-latte', 'light'],
      ['catppuccin-mocha', 'dark'],
      ['dracula', 'dark'],
      ['github-dark', 'dark'],
      ['github-light', 'light'],
      ['gruvbox-dark', 'dark'],
      ['high-contrast-dark', 'dark'],
      ['high-contrast-light', 'light'],
      ['nord', 'dark'],
      ['solarized-dark', 'dark'],
      ['solarized-light', 'light'],
      ['tokyo-night', 'dark']
    ])
    expect(new Set(BUILTIN_THEMES.map((t) => t.id)).size).toBe(15)
    expect(new Set(BUILTIN_THEMES.map((t) => t.name)).size).toBe(15)
  })

  it('every named builtin records its source and an SPDX licence, and brings its own terminal palette', () => {
    expect(BUILTIN_THEMES.slice(3)).toHaveLength(12)
    for (const t of BUILTIN_THEMES.slice(3)) {
      expect(t.source, t.id).toBeTruthy()
      expect(t.license, t.id).toBe('MIT')
      expect(t.terminal, t.id).toBeDefined()
    }
  })

  it('notices list every builtin palette with its licence', () => {
    const notices = readFileSync(resolve(import.meta.dirname, '../../THIRD_PARTY_NOTICES.md'), 'utf8')
    const thirdParty = BUILTIN_THEMES.filter((t) => t.source?.startsWith('https://'))
    expect(thirdParty.length).toBeGreaterThanOrEqual(10)
    for (const t of thirdParty) {
      expect(notices, `${t.id} source`).toContain(t.source)
      expect(notices, `${t.id} name`).toContain(t.name)
    }
    expect(notices).toContain('SPDX-License-Identifier: MIT')
  })
})

describe('parseThemeFile', () => {
  it('accepts a file with only the required colours', () => {
    const r = parseThemeFile(JSON.stringify(minimal()))
    expect(r).toEqual({ ok: true, theme: minimal() })
  })

  it('refuses a file over 64 KB', () => {
    const r = parseThemeFile(JSON.stringify(minimal()) + ' '.repeat(64 * 1024))
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason).toMatch(/64 KB/)
  })

  it.each(['red', 'rgb(1,2,3)', '#12345', '#ggg', ''])('refuses the colour %j, naming the path', (value) => {
    expect(reasonFor(minimal({ accent: value }))).toBe('colors.accent: expected a hex colour')
  })

  it('refuses a url-like string in a colour slot', () => {
    expect(reasonFor(minimal({ backdrop: 'url(https://example.com/x.png)' }))).toBe('colors.backdrop: expected a hex colour')
    expect(reasonFor({ ...minimal(), diagram: { edge: 'https://example.com/' } })).toBe('diagram.edge: expected a hex colour')
  })

  it('refuses extra keys at every level, naming the path', () => {
    expect(reasonFor({ ...minimal(), css: 'body{}' })).toBe('css: unknown key')
    expect(reasonFor({ ...minimal(), colors: { ...minimal().colors, glitter: '#ffffff' } })).toBe('colors.glitter: unknown key')
    expect(reasonFor({ ...minimal(), diagram: { sparkle: '#ffffff' } })).toBe('diagram.sparkle: unknown key')
  })

  it('refuses a missing colors.accent', () => {
    expect(reasonFor({ ...minimal(), colors: without(minimal().colors, 'accent') })).toBe('colors.accent: missing')
  })

  it('refuses a bad id', () => {
    expect(reasonFor(minimal({}, { id: '../x' }))).toMatch(/^id: /)
    expect(reasonFor(minimal({}, { id: 'A' }))).toMatch(/^id: /)
    expect(reasonFor(minimal({}, { id: 'x'.repeat(49) }))).toMatch(/^id: /)
  })

  it('refuses another format version and a type other than light or dark', () => {
    expect(reasonFor({ ...minimal(), format: 2 })).toMatch(/^format: /)
    expect(reasonFor({ ...minimal(), type: 'sepia' })).toMatch(/^type: /)
  })

  it('refuses text that is not JSON, or JSON that is not an object, without throwing', () => {
    expect(parseThemeFile('{ nope')).toEqual({ ok: false, reason: 'The theme file is not valid JSON.' })
    expect(parseThemeFile('[]').ok).toBe(false)
    expect(parseThemeFile('null').ok).toBe(false)
  })

  it('refuses a terminal block that misses an ANSI colour', () => {
    expect(reasonFor({ ...minimal(), terminal: without(terminalOf(dark), 'brightWhite') })).toBe('terminal.brightWhite: missing')
  })
})

describe('colour helpers', () => {
  it('mix interpolates in sRGB and alpha sets the alpha channel', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#102030', '#102030', 0.3)).toBe('#102030')
    expect(mix('#000', '#fff', 0)).toBe('#000000')
    expect(alpha('#ff0000', 0.5)).toBe('#ff000080')
    expect(alpha('#ff000080', 0.5)).toBe('#ff000040')
  })

  it('contrastRatio follows WCAG and composites a translucent foreground', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBe(1)
    // Fully transparent text is the background colour.
    expect(contrastRatio('#00000000', '#ffffff')).toBe(1)
  })

  it('an unreadable colour counts as no contrast and no distance, never NaN', () => {
    expect(contrastRatio('nope', '#ffffff')).toBe(1)
    expect(colorDistance('nope', '#ffffff')).toBe(0)
  })
})

/** Every `var(--x)` in the renderer's CSS, plus the vars TS code reads with getComputedStyle. */
function usedCssVars(): Set<string> {
  const root = resolve(import.meta.dirname, '../../src/renderer/src')
  const names = new Set<string>()
  for (const rel of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const text = (): string => readFileSync(join(root, rel), 'utf8')
    if (rel.endsWith('.css')) for (const m of text().matchAll(/var\(\s*(--[\w-]+)/g)) names.add(m[1] ?? '')
    if (/\.tsx?$/.test(rel)) for (const m of text().matchAll(/(?:cssVar|getPropertyValue)\(\s*['"](--[\w-]+)['"]/g)) names.add(m[1] ?? '')
  }
  return names
}

// Custom properties that component rules define for themselves, the one size and the edge of a story, the heights that SlackArea and WhyImpactTab measure, motion.css's springs and play
// state, the points of the thread's dot, and the fonts, which a theme cannot choose; they are not theme tokens.
const LOCAL_VARS = new Set([
  ...['--tone', '--diagram-edge', '--group-border', '--tl-name-w', '--tl-gap', '--note-w', '--tint', '--tint-ink'],
  ...['--test-size', '--test-line', '--test-tone'],
  ...['--scene-tone', '--scene-at', '--scene-columns', '--scene-shared-top', '--board-mark'],
  ...['--u', '--edge', '--ground'],
  ...['--glow-delay', '--slack-covered', '--usage-tone', '--memory-tone', '--digits'],
  ...['--way-at', '--way-road', '--why-height', '--chat-edge', '--settings-top'],
  ...['--font-code', '--font-text', '--font-text-title'],
  ...['--endless', '--spring-snappy', '--spring-snappy-ms', '--spring-soft', '--spring-soft-ms'],
  ...THREAD_STEPS.map((_, i) => `--thread-${i}`)
])

describe('deriveCssVars', () => {
  it('produces every CSS var the renderer uses', () => {
    const vars = deriveCssVars(dark)
    const used = usedCssVars()
    expect(used.size).toBeGreaterThan(20)
    expect([...used].filter((name) => !LOCAL_VARS.has(name) && !(name in vars))).toEqual([])
  })

  it('a theme says nothing of the fonts', () => {
    expect(Object.keys(deriveCssVars(dark)).filter((name) => name.includes('font'))).toEqual([])
  })

  it('returns the same keys for every theme, including one with only required colours', () => {
    const keys = Object.keys(deriveCssVars(dark)).sort()
    for (const t of [...BUILTIN_THEMES, minimal(), minimal({}, { type: 'light' })]) {
      expect(Object.keys(deriveCssVars(t)).sort(), t.id).toEqual(keys)
    }
  })

  it('includes the new shell tokens', () => {
    const vars = deriveCssVars(thread)
    for (const name of ['--backdrop', '--backdrop-glow', '--surface-alt', '--warning', '--success', '--info', '--accent-glow', '--dot-grid']) {
      expect(vars[name], name).toBeTruthy()
    }
  })

  it('the glow of a notice is the accent, or the colour a theme gives it, and its shine follows', () => {
    const plain = deriveCssVars(minimal())
    expect([plain['--glow'], plain['--glow-shine']]).toEqual([plain['--accent'], plain['--accent-glow']])
    const own = deriveCssVars(minimal({ glow: '#8844ff' }))
    expect(own['--glow']).toBe('#8844ff')
    expect(own['--glow-shine']).toMatch(/^#8844ff[0-9a-f]{2}$/)
    expect(own['--accent']).toBe(plain['--accent'])
    const light = BUILTIN_THEMES.find((t) => t.id === 'light') as Theme
    // Near black does not glow on a light page.
    expect(deriveCssVars(light)['--glow']).toBe(deriveCssVars(light)['--status-turn'])
  })

  it('uses explicit colours as given and derives the optional ones', () => {
    const t = minimal({ accentSoft: '#123456' })
    const vars = deriveCssVars(t)
    expect(vars['--bg']).toBe('#101010')
    expect(vars['--accent-soft']).toBe('#123456')
    expect(vars['--danger-soft']).toBe(mix('#101010', '#ff5555', 0.16))
    expect(vars['--status-working-bg']).toBe(mix('#101010', '#33cc66', 0.14))
    expect(vars['--status-idle']).toBe('#aaaaaa')
    expect(vars['--tone-running']).toBe('#33cc66')
    expect(vars['--tone-impacted']).toBe('#aa88ff')
  })

  it('status colours are semantic: working and helpers are success, needs you is warning, your turn is info', () => {
    for (const t of BUILTIN_THEMES) {
      const vars = deriveCssVars(t)
      expect(vars['--status-working']).toBe(t.colors.success)
      expect(vars['--status-helpers']).toBe(t.colors.success)
      expect(vars['--status-helpers-bg']).toBe(vars['--status-working-bg'])
      expect(vars['--status-needs']).toBe(t.colors.warning)
      expect(vars['--status-turn']).toBe(t.colors.info)
    }
  })

  it('turns backdropGlow into two radial tints, or none', () => {
    expect(deriveCssVars(minimal())['--backdrop-glow']).toBe('none')
    const glow = deriveCssVars(minimal({ backdropGlow: '#ff4020' }))['--backdrop-glow']
    expect(glow).toMatch(/^radial-gradient\(.+#ff40202b.+\), radial-gradient\(.+#ff402014.+\)$/)
  })

  it('--shadow stays a whole box-shadow value', () => {
    expect(deriveCssVars(minimal({ shadow: '#00000080' }))['--shadow']).toBe('0 8px 28px #00000080')
  })

  it('takes terminal and diagram colours from their blocks when given', () => {
    expect(deriveCssVars(dark)['--terminal-bg']).toBe(terminalOf(dark).background)
    expect(deriveCssVars(minimal({}, { diagram: { changed: '#ff00ff', edge: '#123456' } }))['--tone-changed']).toBe('#ff00ff')
    expect(deriveCssVars(minimal({}, { diagram: { edge: '#123456' } }))['--tone-edge']).toBe('#123456')
  })

  it('every value is built from hex colours only (no URLs or other CSS from theme data)', () => {
    for (const t of BUILTIN_THEMES) {
      for (const [name, value] of Object.entries(deriveCssVars(t))) expect(value, `${t.id} ${name}`).not.toMatch(/url\(|;|\}/)
    }
  })
})

describe('toXtermTheme', () => {
  it('maps 16 ANSI colours plus background, foreground, cursor and selection', () => {
    for (const t of [...BUILTIN_THEMES, minimal(), minimal({}, { type: 'light' })]) {
      const x = toXtermTheme(t)
      for (const k of ANSI_COLORS) expect(x[k], `${t.id} ${k}`).toMatch(HEX)
      for (const k of ['background', 'foreground', 'cursor', 'selectionBackground'] as const) expect(x[k], `${t.id} ${k}`).toMatch(HEX)
    }
    expect(ANSI_COLORS).toHaveLength(16)
    expect(toXtermTheme(dark).red).toBe(terminalOf(dark).red)
  })

  it('keepDark uses the paired dark terminal block under a light theme', () => {
    const kept = toXtermTheme(light, { keepDark: dark })
    expect(kept).toEqual(toXtermTheme(dark))
    // Off, a light theme gets its own light terminal.
    expect(toXtermTheme(light).background).toBe(terminalOf(light).background)
    expect(contrastRatio(toXtermTheme(light).background ?? '', '#ffffff')).toBeLessThan(1.2)
    // A dark theme already has a dark terminal; keepDark changes nothing.
    expect(toXtermTheme(thread, { keepDark: dark })).toEqual(toXtermTheme(thread))
  })
})

describe('bestTextOn', () => {
  it('dangerText picks the passing colour', () => {
    // A dark red takes white; a light red or a yellow takes near-black.
    expect(bestTextOn('#b42318')).toBe('#ffffff')
    expect(bestTextOn('#ff6b81')).not.toBe('#ffffff')
    expect(bestTextOn('#ffdd00')).not.toBe('#ffffff')
    for (const bg of ['#b42318', '#f97066', '#ff6b81', '#ffdd00', '#000000', '#ffffff']) {
      expect(contrastRatio(bestTextOn(bg), bg), bg).toBeGreaterThanOrEqual(4.5)
    }
    expect(deriveCssVars(minimal({ danger: '#ffdd00' }))['--danger-text']).toBe(bestTextOn('#ffdd00'))
    expect(deriveCssVars(minimal({ danger: '#8b0000' }))['--danger-text']).toBe('#ffffff')
  })
})

describe('themeWarnings', () => {
  it('is empty for a readable theme whose accent stands apart', () => {
    expect(themeWarnings(minimal())).toEqual([])
  })

  it('flags accent equal to success', () => {
    expect(themeWarnings(minimal({ accent: '#33cc66' }))).toContain('Accent matches a status colour')
    expect(themeWarnings(minimal({ accent: '#33CC66' }))).toContain('Accent matches a status colour')
  })

  it('flags an accent too close to a status colour', () => {
    const near = mix('#ffcc00', '#ffffff', 0.05)
    expect(colorDistance(near, '#ffcc00')).toBeLessThan(ACCENT_MIN_DISTANCE)
    expect(themeWarnings(minimal({ accent: near }))).toContain('Accent matches a status colour')
  })

  it('flags low accentText contrast in a user theme', () => {
    // White on orange is about 2.2:1: the theme still loads, with a warning.
    expect(themeWarnings(minimal({ accentText: '#ffffff' }))).toEqual(['Low contrast'])
  })

  it('flags low contrast', () => {
    expect(themeWarnings(minimal({ text: '#202020' }))).toContain('Low contrast')
    expect(themeWarnings(minimal({}, { terminal: { ...terminalOf(dark), foreground: '#0a0a0a' } }))).toContain('Low contrast')
  })
})

describe('pickActiveTheme', () => {
  const all = BUILTIN_THEMES
  const a = (over: Partial<Appearance>): Appearance => ({ ...defaultAppearance, ...over })

  it('follows osDark in system mode', () => {
    expect(pickActiveTheme(a({}), true, all).id).toBe('dark')
    expect(pickActiveTheme(a({}), false, all).id).toBe('light')
    expect(pickActiveTheme(a({ themeDark: 'thread' }), true, all).id).toBe('thread')
  })

  it('uses the slot in light and dark mode, whatever the OS says', () => {
    expect(pickActiveTheme(a({ themeMode: 'light' }), true, all).id).toBe('light')
    expect(pickActiveTheme(a({ themeMode: 'dark', themeDark: 'thread' }), false, all).id).toBe('thread')
  })

  it('falls back to the built-in for that mode when the slot names an unknown or wrong-type theme', () => {
    expect(pickActiveTheme(a({ themeMode: 'dark', themeDark: 'gone' }), false, all).id).toBe('dark')
    expect(pickActiveTheme(a({ themeMode: 'light', themeLight: 'thread' }), false, all).id).toBe('light')
  })
})
