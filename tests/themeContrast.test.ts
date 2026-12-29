import { readdirSync, readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { colorDistance, contrastRatio, deriveCssVars, mix, themeWarnings, toXtermTheme, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'

// Global Constraints: text on its background at least 4.5:1, diagram tones (and other marks) at least 3:1,
// terminal foreground on terminal background at least 4.5:1. Checked on the CSS the engine really applies.
const SURFACES = ['--bg', '--surface', '--surface-alt', '--bg-raised']
/** The sidebar sits on the window backdrop, so text is checked there too. */
const TEXT_GROUNDS = [...SURFACES, '--backdrop']
const MARKS = [
  '--tone-changed',
  '--tone-impacted',
  '--tone-running',
  '--tone-done',
  '--tone-queued',
  '--tone-neutral',
  '--success',
  '--warning',
  '--info',
  '--accent'
]
/** Text drawn on a tinted chip or banner: [text, its background]. */
const CHIPS = [
  ['--status-working', '--status-working-bg'],
  ['--status-helpers', '--status-helpers-bg'],
  ['--status-needs', '--status-needs-bg'],
  // How many need the user, over the list in folders.
  ['--text', '--status-needs-bg'],
  ['--status-turn', '--status-turn-bg'],
  ['--status-idle', '--status-idle-bg'],
  // The words in a tone on the page of a change (styles/change.css): they stand on the page's own ground alone.
  ['--tone-impacted', '--bg'],
  ['--success', '--bg'],
  ['--accent-contrast', '--accent'],
  ['--danger', '--danger-soft'],
  ['--danger', '--bg']
] as const

/** Muted text sits at least this far below text (the ratio between them). The app themes are at 2.6; Latte, Nord, Mocha and Tokyo Night cannot reach 1.8 on their published text colours. */
const MIN_TEXT_GAP = 1.3

const read = (rel: string): string => readFileSync(resolve(import.meta.dirname, rel), 'utf8')

function vars(theme: Theme): (name: string) => string {
  const all = deriveCssVars(theme)
  return (name) => {
    const v = all[name]
    if (v === undefined) throw new Error(`${theme.id}: no ${name}`)
    return v
  }
}

describe.each(BUILTIN_THEMES.map((t) => [t.id, t] as const))('built-in theme %s', (_id, theme) => {
  const v = vars(theme)

  it('text and muted text pass 4.5:1 on every surface and on the backdrop', () => {
    for (const ground of TEXT_GROUNDS) {
      for (const text of ['--text', '--text-muted']) expect(contrastRatio(v(text), v(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('muted text passes 4.5:1 in the corner of the sidebar where the backdrop glows, and in the shadow that the panel throws on the status bar', () => {
    const tinted = (ground: string, hex: string, share: number): string => mix(ground, hex.slice(0, 7), (parseInt(hex.slice(7), 16) / 255) * share)
    const glow = /at 8% 115%, (#[0-9a-f]{8})/.exec(v('--backdrop-glow'))?.[1]
    if (glow) expect(contrastRatio(v('--text-muted'), tinted(v('--backdrop'), glow, 1)), 'glow').toBeGreaterThanOrEqual(4.5)
    // So much of it is left where the status bar's text stands (measured in Chrome).
    const shadow = /(#[0-9a-f]{8})$/.exec(v('--shadow'))?.[1] ?? ''
    expect(contrastRatio(v('--text-muted'), tinted(v('--backdrop'), shadow, 0.4)), 'shadow').toBeGreaterThanOrEqual(4.5)
  })

  it('every builtin keeps hierarchy: text has higher contrast on background than textMuted', () => {
    expect(contrastRatio(v('--text'), v('--bg'))).toBeGreaterThan(contrastRatio(v('--text-muted'), v('--bg')))
    expect(contrastRatio(v('--text'), v('--text-muted'))).toBeGreaterThanOrEqual(MIN_TEXT_GAP)
  })

  it('the lines of a change: text and the colours of a language pass 4.5:1 on an added and a removed line, and on the part that differs', () => {
    const grounds = ['--bg', '--diff-added', '--diff-added-part', '--diff-removed', '--diff-removed-part']
    const inks = ['--text', '--diff-number', '--code-keyword', '--code-string', '--code-value', '--code-name', '--code-type', '--code-note']
    for (const ground of grounds) for (const ink of inks) expect(contrastRatio(v(ink), v(ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    // They can be told from the page and from each other.
    expect(new Set(grounds.map(v)).size).toBe(5)
    for (const [a, b] of [['--bg', '--diff-added'], ['--bg', '--diff-removed'], ['--diff-added', '--diff-removed'], ['--diff-added', '--diff-added-part'], ['--diff-removed', '--diff-removed-part']] as const) expect(colorDistance(v(a), v(b)), `${a} and ${b}`).toBeGreaterThan(5)
  })

  it('chip and error text pass 4.5:1 on its own background', () => {
    for (const [text, ground] of CHIPS) expect(contrastRatio(v(text), v(ground)), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5)
  })

  it('diagram tones, status colours and the accent pass 3:1 on every surface', () => {
    for (const ground of SURFACES) {
      for (const mark of MARKS) expect(contrastRatio(v(mark), v(ground)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('the glow of a notice and its dot pass 3:1 on the sidebar and on every surface', () => {
    for (const ground of TEXT_GROUNDS) {
      for (const mark of ['--glow', '--status-needs']) expect(contrastRatio(v(mark), v(ground)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
    // The mark of a thread that waits, on a row that glows, chosen or not.
    const tint = Number(/background: color-mix\(in srgb, var\(--glow\) (\d+)%, transparent\)/.exec(read('../src/renderer/src/styles/notices.css'))?.[1]) / 100
    for (const ground of ['--backdrop', '--bg-raised']) {
      for (const glow of ['--glow', '--status-needs']) expect(contrastRatio(v('--status-needs'), mix(v(ground), v(glow), tint)), `the mark on ${ground} under ${glow}`).toBeGreaterThanOrEqual(3)
    }
    // Its line lets a little of the ground through.
    const share = Number(/inset 0 0 0 1px color-mix\(in srgb, var\(--glow\) (\d+)%, transparent\)/.exec(read('../src/renderer/src/styles/notices.css'))?.[1]) / 100
    for (const ground of ['--bg', '--backdrop']) {
      for (const mark of ['--glow', '--status-needs']) expect(contrastRatio(mix(v(ground), v(mark), share), v(ground)), `the line in ${mark} on ${ground}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('where a ticket is from: each tile reads on every row, and is told from the others and from what a status says', () => {
    const [from, all] = [['--source-jira', '--source-slack', '--source-teams'], ['--source-jira', '--source-slack', '--source-teams', '--source-manual']]
    for (const mark of all) for (const ground of ['--backdrop', '--bg-raised', '--surface']) expect(contrastRatio(v(mark), mix(v(ground), v(`${mark}-bg`).slice(0, 7), parseInt(v(`${mark}-bg`).slice(7), 16) / 255)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3.5)
    for (const a of from) for (const b of all) if (a !== b) expect(colorDistance(v(a), v(b)), `${a} and ${b}`).toBeGreaterThan(20)
    for (const a of from) for (const status of ['--status-needs', '--status-working', '--status-turn', '--danger']) expect(colorDistance(v(a), v(status)), `${a} and ${status}`).toBeGreaterThan(12)
  })

  it('the ring and the bar of a limit pass 3:1 in amber and in red, on the backdrop and in the card', () => {
    for (const mark of ['--warning', '--danger']) for (const ground of ['--backdrop', '--bg-raised', '--bg']) expect(contrastRatio(v(mark), v(ground)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3)
  })

  it('the rings, signs and words of the Testing tab: 3.5:1 on the page and in the header of a column, words 4.5:1', () => {
    for (const mark of ['--success', '--danger', '--warning', '--info', '--glow', '--text-muted']) {
      for (const ground of ['--bg', '--terminal-bg']) expect(contrastRatio(v(mark), v(ground)), `${mark} on ${ground}`).toBeGreaterThanOrEqual(3.5)
      // A node is filled with a little of its own colour.
      expect(contrastRatio(v(mark), mix(v('--bg'), v(mark), 0.09)), `${mark} on its fill`).toBeGreaterThanOrEqual(3.5)
    }
    for (const word of ['--success', '--danger']) expect(contrastRatio(v(word), v('--bg')), word).toBeGreaterThanOrEqual(4.5)
  })

  it('the card of a line on the board: what changed and what failed read at 4.5:1, and can be told from the ink and from each other', () => {
    for (const ink of ['--glow-ink', '--danger-ink']) {
      for (const ground of ['--bg', '--surface', '--bg-raised']) expect(contrastRatio(v(ink), v(ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5)
      expect(colorDistance(v(ink), v('--text')), `${ink} and the ink`).toBeGreaterThan(18)
    }
    expect(colorDistance(v('--glow-ink'), v('--danger-ink')), 'changed and failed').toBeGreaterThan(20)
  })

  it('the story of a board: every word reads at 4.5:1 on its box, and how it ends can be told from what changed', () => {
    // The last one is a part of the start, and the step of the path that is chosen.
    const grounds = ['--bg-raised', '--end-good', '--end-bad', '--end-new', '--surface-alt']
    // A step can have stopped where the change is, and one that is chosen can have.
    for (const ground of ['--end-new', '--surface-alt']) expect(contrastRatio(v('--bad-ink'), v(ground)), `✕ on ${ground}`).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(v('--glow-ink'), v('--end-new')), 'the frame of a changed step').toBeGreaterThanOrEqual(3)
    for (const ground of grounds) for (const word of ['--text', '--end-note']) expect(contrastRatio(v(word), v(ground)), `${word} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    for (const [ink, ground] of [['--good-ink', '--end-good'], ['--bad-ink', '--end-bad']] as const) for (const on of [ground, '--bg', '--surface', '--bg-raised']) expect(contrastRatio(v(ink), v(on)), `${ink} on ${on}`).toBeGreaterThanOrEqual(4.5)
    expect(colorDistance(v('--good-ink'), v('--bad-ink')), 'good and bad').toBeGreaterThan(20)
    // On that ground red is only for the sign: the words of an old value that failed have the ink of a note.
    expect(read('../src/renderer/src/styles/boardViews.css')).toMatch(/\.wires \.is-bad \.icon \{\s*color: var\(--bad-ink\)/)
    // The changed box has its frame and the word "changed here" too, as the accent of a theme can be near to its green.
    for (const ink of ['--good-ink', '--bad-ink']) expect(colorDistance(v(ink), v('--glow-ink')), `${ink} and what changed`).toBeGreaterThan(15)
  })

  it('Why / Impact and its chat: every word 4.5:1 on its ground, every line and drawing 3:1 where it says something', () => {
    const [why, talk] = ['why', 'talk'].map((f) => read(`../src/renderer/src/styles/${f}.css`).replace(/\/\*[\s\S]*?\*\//g, '')) as [string, string]
    const share = (css: string, rule: RegExp): number => {
      const n = Number(rule.exec(css)?.[1]) / 100
      expect(n, String(rule)).toBeGreaterThan(0)
      return n
    }
    // The way that was taken, on a little of its own colour.
    const taken = mix(v('--bg'), v('--glow'), share(why, /\.way\.is-taken \.way-head \{\s*background: color-mix\(in srgb, var\(--glow\) (\d+)%, var\(--bg\)\)/))
    expect(contrastRatio(v('--text'), taken), 'the way that was taken').toBeGreaterThanOrEqual(4.5)
    expect(why).toMatch(/\.way\.is-taken :is\(\.way-weighed, \.way-gist\) \{\s*color: var\(--text\)/)
    expect(contrastRatio(v('--glow'), taken), 'its sign').toBeGreaterThanOrEqual(3)
    // The other ways, the ideas and the chat stand on --surface, and what waits for a yes on --bg-raised.
    for (const mark of ['--danger', '--success', '--info', '--status-working']) expect(contrastRatio(v(mark), v('--surface')), mark).toBeGreaterThanOrEqual(3)
    for (const [word, ground] of [['--accent-ink', '--surface'], ['--status-needs', '--bg'], ['--status-needs', '--status-needs-bg']] as const)
      expect(contrastRatio(v(word), v(ground)), `${word} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    // A red word in the chat has a ground of its own (CHIPS above).
    expect(talk).toMatch(/\.talk \.why-error \{[^}]*background: var\(--danger-soft\)/)
    // What "Look again" came to, in the card that says why nothing can be asked.
    expect(talk).toMatch(/\.talk-look \{\s*color: var\(--text-muted\)/)
    expect(contrastRatio(v('--text-muted'), v('--bg-raised')), 'what a look came to').toBeGreaterThanOrEqual(4.5)
    // His own words, with the part they are about over them.
    expect(contrastRatio(v('--bg'), v('--text'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(mix(v('--text'), v('--bg'), share(talk, /\.talk-about \{[^}]*color: color-mix\(in srgb, var\(--bg\) (\d+)%, var\(--text\)\)/)), v('--text')), 'what a question is about').toBeGreaterThanOrEqual(4.5)
    // Code in an answer.
    expect(contrastRatio(v('--text'), mix(v('--surface'), v('--text'), share(talk, /\.talk-answer code \{[^}]*background: color-mix\(in srgb, var\(--text\) (\d+)%, transparent\)/)))).toBeGreaterThanOrEqual(4.5)
  })

  it('accentText on accent passes 4.5', () => {
    expect(contrastRatio(v('--accent-contrast'), v('--accent'))).toBeGreaterThanOrEqual(4.5)
  })

  it('dangerText on danger passes 4.5', () => {
    expect(contrastRatio(v('--danger-text'), v('--danger'))).toBeGreaterThanOrEqual(4.5)
  })

  it('terminal foreground passes 4.5:1 on the terminal background', () => {
    const x = toXtermTheme(theme)
    expect(contrastRatio(x.foreground ?? '', x.background ?? '')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(v('--terminal-fg'), v('--terminal-bg'))).toBeGreaterThanOrEqual(4.5)
  })

  it("the terminal's frame passes 4.5:1, and is no stronger than what stands in the terminal", () => {
    expect(contrastRatio(v('--terminal-muted'), v('--terminal-bg'))).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(v('--terminal-muted'), v('--terminal-bg'))).toBeLessThanOrEqual(contrastRatio(v('--terminal-fg'), v('--terminal-bg')))
  })

  it('the accent as text passes 4.5:1, and is the accent itself wherever that does', () => {
    const grounds = ['--bg', '--surface', '--bg-raised']
    const least = (name: string): number => Math.min(...grounds.map((g) => contrastRatio(v(name), v(g))))
    expect(least('--accent-ink')).toBeGreaterThanOrEqual(4.5)
    if (least('--accent') >= 4.5) expect(v('--accent-ink')).toBe(v('--accent'))
  })

  it("a helper's tag in the diagram passes 4.5:1 on its card, at rest and while it runs", () => {
    const css = read('../src/renderer/src/diagram/diagram.css')
    const fill = Number(/\.diagram-tag \{[^}]*background: color-mix\(in srgb, var\(--text\) (\d+)%, transparent\)/.exec(css)?.[1]) / 100
    const running = Number(/\.tone-running \{\s*background: color-mix\(in srgb, var\(--accent\) (\d+)%, var\(--surface\)\)/.exec(css)?.[1]) / 100
    for (const card of [v('--surface'), mix(v('--surface'), v('--accent'), running)]) expect(contrastRatio(v('--tag-ink'), mix(card, v('--text'), fill))).toBeGreaterThanOrEqual(4.5)
  })

  it('every word in the focused or hovered line of the Jira status menu passes 4.5:1', () => {
    const css = read('../src/renderer/src/styles/jira.css').replace(/\/\*[\s\S]*?\*\//g, '')
    /** The variable that a property takes in the rule for exactly these selectors. */
    const taken = (selectors: string, property: string): string | undefined => {
      const rule = css.split('}').find((r) => r.split('{')[0]?.replace(/\s+/g, ' ').trim() === selectors)
      return new RegExp(`[{;\\s]${property}: var\\((--[\\w-]+)\\)`).exec(rule ?? '')?.[1]
    }
    const line = taken('.jira-item:hover, .jira-item:focus', 'background') ?? ''
    const atRest = taken('.jira-name, .jira-needs', 'color') ?? ''
    const words = [taken('.jira-item', 'color') ?? '', taken('.jira-item:is(:hover, :focus) :is(.jira-name, .jira-needs)', 'color') ?? atRest]
    for (const word of words) expect(contrastRatio(v(word), v(line)), `${word} on ${line}`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(v(atRest), v(taken('.jira-menu', 'background') ?? '')), 'at rest').toBeGreaterThanOrEqual(4.5)
  })

  it('every word in the list of the search passes 4.5:1, also in the line that Enter would open', () => {
    const css = ['shell.css', 'search.css'].map((f) => read(`../src/renderer/src/styles/${f}`)).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    const taken = (selectors: string, property: string): string => {
      const rule = css.split('}').find((r) => r.split('{')[0]?.replace(/\s+/g, ' ').trim() === selectors)
      return new RegExp(`[{;\\s]${property}: var\\((--[\\w-]+)\\)`).exec(rule ?? '')?.[1] ?? `nothing for ${selectors}`
    }
    const ground = taken('.search-results', 'background')
    for (const quiet of ['.search-key', '.search-why', '.search-tag', '.search-empty', '.search-filter', '.search-hint', '.search mark', ".search-result[aria-disabled='true']", '.outside-top > h2 > span', '.outside-note', '.outside-head', '.outside-more']) expect(contrastRatio(v(taken(quiet, 'color')), v(ground)), quiet).toBeGreaterThanOrEqual(4.5)
    for (const [line, word] of [
      ['.search-result.is-active', '.search-result'],
      ['.search-result.is-active', '.search-result.is-active :is(.search-key, .search-why, .search-tag)'],
      ['.search-result.is-active', '.search mark'],
      ['.search-result.is-active', ".search-result.is-active[aria-disabled='true']"],
      ['.search-outside', '.search-outside'],
      [".search-filter[aria-pressed='true']", ".search-filter[aria-pressed='true']"]
    ] as const) {
      expect(contrastRatio(v(taken(word, 'color')), v(taken(line, 'background'))), `${word} on ${line}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('has no warnings: readable, and the accent stands apart from success, warning and info', () => {
    expect(themeWarnings(theme)).toEqual([])
  })
})

/** Every `.css` file under src/renderer/src, as a path relative to this test file. */
function rendererCssFiles(): string[] {
  const root = resolve(import.meta.dirname, '../src/renderer/src')
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.css'))
    .map((f) => `../src/renderer/src/${f.split(sep).join('/')}`)
    .sort()
}

describe('CSS token sources', () => {
  const builtin = (id: string): Theme => {
    const t = BUILTIN_THEMES.find((x) => x.id === id)
    if (!t) throw new Error(`no ${id} theme`)
    return t
  }
  const declared = (block: string): Record<string, string> =>
    Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], (m[2] ?? '').trim()]))
  const LIGHT_QUERY = '@media (prefers-color-scheme: light)'

  it('the first-paint fallback in tokens.css is the Dark theme', () => {
    const css = read('../src/renderer/src/styles/tokens.css')
    const base = css.slice(0, css.indexOf(LIGHT_QUERY))
    expect(declared(base)).toEqual(deriveCssVars(builtin('dark')))
    expect(base).toMatch(/color-scheme:\s*dark;/)
  })

  it('a light OS gets the Light theme at first paint, never a dark frame', () => {
    const css = read('../src/renderer/src/styles/tokens.css')
    expect(css).toContain(LIGHT_QUERY)
    const light = css.slice(css.indexOf(LIGHT_QUERY))
    expect(declared(light)).toEqual(deriveCssVars(builtin('light')))
    expect(light).toMatch(/color-scheme:\s*light;/)
  })

  it('muted text passes 4.5:1 on the shell\'s soft fill, the only text-tinted background it uses', () => {
    const SOFT = 'color-mix(in srgb, var(--text) 6%, color-mix(in srgb, var(--bg-raised) 50%, transparent))'
    const css = read('../src/renderer/src/styles/shell.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const backgrounds = [...css.matchAll(/background:\s*([^;]+);/g)].map((m) => (m[1] ?? '').trim())
    expect(backgrounds).toContain(SOFT)
    for (const b of backgrounds.filter((x) => x.includes('var(--text)'))) expect(b).toBe(SOFT)
    for (const theme of BUILTIN_THEMES) {
      const v = vars(theme)
      // Composited on the backdrop the fill is 47 % backdrop, 47 % --bg-raised and 6 % text.
      const ground = mix(mix(v('--backdrop'), v('--bg-raised'), 0.5), v('--text'), 0.06)
      expect(contrastRatio(v('--text-muted'), ground), theme.id).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the shell and focus stylesheets take every colour from theme variables', () => {
    for (const file of ['../src/renderer/src/styles/shell.css', '../src/renderer/src/styles/focus.css']) {
      const css = read(file).replace(/\/\*[\s\S]*?\*\//g, '')
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|(?<![\w-])(?:white|black)(?![\w-])/i)
    }
  })

  it('a plain checkbox or radio button is filled with the accent as it reads on every background, whatever part of the app it is in', () => {
    const css = read('../src/renderer/src/theme.css')
    expect(css).toContain("input:is([type='checkbox'], [type='radio']) {\n  accent-color: var(--accent-ink);\n}")
  })

  it('no stylesheet writes with the accent as it is: --accent-ink reads in every theme', () => {
    for (const file of rendererCssFiles().filter((f) => !f.includes('/preview/'))) expect(read(file), file).not.toMatch(/(?:^|[;{\s])color:\s*var\(--accent\)/)
  })

  it("the terminal's frame has its quieter text from the theme, and none that is faded", () => {
    const css = read('../src/renderer/src/styles/terminal.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).not.toMatch(/(?:^|[;{\s])color:\s*color-mix/)
    for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/drawer-(header|toggle)/.test(selector)) expect(body, selector.trim()).not.toMatch(/opacity/)
    // Where its text stands on a fill of its own, the theme's own terminal text would fall under 4.5:1 in three themes.
    for (const rule of ['.term-toggle:hover', '.term-note > span']) expect(css.slice(css.indexOf(`${rule} {`)).split('}')[0], rule).not.toMatch(/background: color-mix/)
  })

  it('btn-danger uses --danger-text', () => {
    const rule = /\.btn-danger\s*\{([^}]*)\}/.exec(read('../src/renderer/src/theme.css'))?.[1] ?? ''
    expect(rule).toMatch(/background:\s*var\(--danger\);/)
    expect(rule).toMatch(/color:\s*var\(--danger-text\);/)
  })

  it('every rule that fills with --accent or --danger and sets a text colour uses the matching text var', () => {
    const TEXT_ON = { '--accent': 'var(--accent-contrast)', '--danger': 'var(--danger-text)' } as const
    const files = rendererCssFiles()
    expect(files).toContain('../src/renderer/src/styles/shell.css')
    expect(files).toContain('../src/renderer/src/diagram/diagram.css')
    let checked = 0
    for (const file of files) {
      for (const [, body = ''] of read(file).matchAll(/\{([^{}]*)\}/g)) {
        const fill = /(?:^|[;\s])background(?:-color)?:\s*var\((--accent|--danger)\)\s*;/.exec(body)?.[1] as keyof typeof TEXT_ON | undefined
        const color = /(?:^|[;\s])color:\s*([^;]+);/.exec(body)?.[1]?.trim()
        if (!fill || !color) continue
        checked++
        expect(color, `${file}: text on ${fill}`).toBe(TEXT_ON[fill])
      }
    }
    expect(checked).toBeGreaterThanOrEqual(2)
  })

  it('theme.css no longer hard-codes theme tokens, and loads the fallback first', () => {
    const css = read('../src/renderer/src/theme.css')
    expect(css.trimStart().startsWith("@import './styles/tokens.css';")).toBe(true)
    for (const name of Object.keys(deriveCssVars(BUILTIN_THEMES[0] as Theme))) expect(css, name).not.toContain(`${name}:`)
    expect(css).not.toContain('data-theme=')
  })
})
