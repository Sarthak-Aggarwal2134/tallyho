import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { springPoints } from '../scripts/spring.mjs'
import { THREAD_STEPS } from '../src/renderer/src/diagram/threadPoints'

const ROOT = resolve(import.meta.dirname, '../src/renderer')
const SPRING_SCRIPT = resolve(import.meta.dirname, '../scripts/spring.mjs')

interface Rule {
  file: string
  /** The at-rules around it, outermost first: "@media (…)", "@keyframes name". */
  within: string[]
  selector: string
  declarations: Array<{ property: string; value: string }>
}

/** Splits at `separator`, but not inside brackets: `linear(0, 1) 200ms, color 1s` has two parts. */
function splitTop(text: string, separator: RegExp): string[] {
  const parts = ['']
  let depth = 0
  for (const c of text) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (depth === 0 && separator.test(c)) parts.push('')
    else parts[parts.length - 1] += c
  }
  return parts.map((p) => p.trim()).filter(Boolean)
}

function rulesOf(file: string, css: string): Rule[] {
  const rules: Rule[] = []
  const walk = (text: string, within: string[]): void => {
    let at = 0
    for (;;) {
      const open = text.indexOf('{', at)
      if (open < 0) return
      let end = open + 1
      for (let depth = 1; depth > 0 && end < text.length; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0
      // What stands before the brace, without a statement such as @import that ended there.
      const selector = text.slice(at, open).split(';').pop()?.trim() ?? ''
      const body = text.slice(open + 1, end - 1)
      if (selector.startsWith('@')) walk(body, [...within, selector])
      else {
        const declarations = splitTop(body, /;/).map((d) => ({ property: d.slice(0, d.indexOf(':')).trim(), value: d.slice(d.indexOf(':') + 1).trim() }))
        rules.push({ file, within, selector: selector.replace(/\s+/g, ' '), declarations })
      }
      at = end
    }
  }
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), [])
  return rules
}

const rules = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.css'))
  .sort()
  .flatMap((f) => rulesOf(f.replace(/^src\//, ''), readFileSync(join(ROOT, f), 'utf8')))

const where = (r: Rule): string => `${r.file}: ${[...r.within, r.selector].join(' > ')}`
const isKeyframe = (r: Rule): boolean => r.within.some((w) => w.startsWith('@keyframes'))
const valueOf = (selector: string, property: string): string | undefined =>
  rules.find((r) => r.selector === selector && r.declarations.some((d) => d.property === property))?.declarations.find((d) => d.property === property)?.value

describe('motion in the stylesheets', () => {
  it('reads every stylesheet of the window', () => {
    const files = new Set(rules.map((r) => r.file))
    for (const f of ['theme.css', 'styles/shell.css', 'styles/motion.css', 'diagram/diagram.css']) expect(files).toContain(f)
    expect(rules.filter(isKeyframe).length).toBeGreaterThan(4)
  })

  it('keyframes set only transform and opacity, which need no layout and no paint', () => {
    const offenders = rules.filter(isKeyframe).flatMap((r) => r.declarations.filter((d) => !['transform', 'opacity'].includes(d.property)).map((d) => `${where(r)} sets ${d.property}`))
    expect(offenders).toEqual([])
  })

  /** What a transition may change: how a thing is drawn or coloured, never where the page puts it. */
  const MAY_CHANGE = ['none', 'transform', 'opacity', 'color', 'background-color', 'border-color', 'box-shadow', 'filter']
  /** The property of one transition: what is neither a time nor an easing. Without one it means "all"; a variable hides it. */
  const propertyOf = (transition: string): string =>
    splitTop(transition, /\s/).find((t) => !/^-?[\d.]+m?s$|^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|normal|allow-discrete)$|^(cubic-bezier|steps|linear)\(/.test(t)) ?? 'all'

  it('finds the property of a transition wherever it stands', () => {
    expect(propertyOf('color 150ms ease-out')).toBe('color')
    expect(propertyOf('ease-out 150ms width')).toBe('width')
    expect(propertyOf('transform var(--spring-soft-ms) var(--spring-soft)')).toBe('transform')
    expect(propertyOf('ease-out 150ms')).toBe('all')
    expect(propertyOf('150ms cubic-bezier(0, 0, 0, 1) 1s')).toBe('all')
    expect(propertyOf('var(--t)')).toBe('var(--t)')
  })

  it('a transition changes only a named property that needs no layout', () => {
    const offenders = rules.flatMap((r) =>
      r.declarations
        .filter((d) => d.property === 'transition' || d.property === 'transition-property')
        .flatMap((d) => splitTop(d.value, /,/))
        .map(propertyOf)
        .filter((property) => !MAY_CHANGE.includes(property))
        .map((property) => `${r.file}: ${r.selector} ${property}`)
    )
    expect(offenders).toEqual([])
  })

  it("the thread's dot goes from point to point at the moments they were worked out for, without easing between them", () => {
    const steps = rules.filter((r) => r.within.at(-1) === '@keyframes thread-dot')
    expect(steps.map((r) => ({ at: r.selector, declarations: r.declarations }))).toEqual(
      THREAD_STEPS.map((at, i) => ({ at: `${at}%`, declarations: [{ property: 'transform', value: `translate(var(--thread-${i}))` }] }))
    )
    // On the ::after, so that the element the browser watches for being in view stands still.
    expect(animated.filter((a) => a.value.startsWith('thread-dot')).map((a) => [a.rule.selector, a.value])).toEqual([['.diagram .thread-dot::after', 'thread-dot 1.8s linear infinite var(--endless)']])
  })

  it('what a transition moves stands still under reduce motion', () => {
    const outside = rules.filter((r) => !r.within.includes('@media (prefers-reduced-motion: no-preference)') && r.declarations.some((d) => d.property === 'transition' && splitTop(d.value, /,/).map(propertyOf).includes('transform')))
    // These two are turned off in a reduce block instead. Anything new belongs in a no-preference block.
    expect(outside.map((r) => r.selector)).toEqual(['.group-toggle::before', '.switch-thumb'])
    const off = rules.filter((r) => r.within.includes('@media (prefers-reduced-motion: reduce)') && r.declarations.some((d) => d.property === 'transition' && d.value === 'none')).flatMap((r) => splitTop(r.selector, /,/))
    expect(off).toEqual(expect.arrayContaining(['.group-toggle::before', '.switch-thumb']))
  })

  it('a card that glides over other rows is solid from its first frame', () => {
    const card = rules.find((r) => r.selector.endsWith('.ticket-row[data-gliding]'))
    // `.ticket-row:hover`, in a later stylesheet, tints the row: this has to weigh more than one class and one state.
    expect(card?.selector).toBe('.ticket-list .ticket-row[data-gliding]')
    // The row's own colour transition would fade the card in while it is already over the others.
    expect(card?.declarations).toEqual([
      { property: 'z-index', value: '1' },
      { property: 'background', value: 'var(--bg-raised)' },
      { property: 'transition', value: 'none' }
    ])
  })

  const animated = rules.flatMap((r) => r.declarations.filter((d) => /^animation(-name)?$/.test(d.property) && d.value !== 'none').map((d) => ({ rule: r, value: d.value })))

  it('every animation runs only when motion is allowed, so reduce motion turns all of it off', () => {
    expect(animated.length).toBeGreaterThan(5)
    expect(animated.filter((a) => !a.rule.within.includes('@media (prefers-reduced-motion: no-preference)')).map((a) => where(a.rule))).toEqual([])
  })

  it('every endless animation pauses while the window is hidden, or its element is out of sight', () => {
    // A count nobody would wait for is as good as endless.
    const endless = animated.filter((a) => splitTop(a.value, /\s/).some((t) => t === 'infinite' || Number(t) > 100))
    expect(endless.length).toBeGreaterThanOrEqual(4)
    // Nothing repeats for ever through the longhand, which this test would not follow.
    expect(rules.filter((r) => r.declarations.some((d) => d.property === 'animation-iteration-count' || d.property === 'animation-play-state'))).toEqual([])
    // Each takes its play state from one inherited variable…
    expect(endless.filter((a) => !splitTop(a.value, /\s/).includes('var(--endless)')).map((a) => where(a.rule))).toEqual([])
    // …which runs by default and is paused for the whole page, one element, or the face of Flip that is turned away.
    expect(valueOf(':root', '--endless')).toBe('running')
    expect(valueOf(':root[data-window-hidden], [data-offscreen]', '--endless')).toBe('paused')
    expect(valueOf('.layout-flip.flip-terminal .main, .layout-flip.flip-dashboard .term-slot', '--endless')).toBe('paused')
    // The marks are set by util/endlessMotion.ts, which the app's page and the preview's each start.
    for (const entry of ['src/main.tsx', 'src/preview/main.tsx']) expect(readFileSync(join(ROOT, entry), 'utf8'), entry).toMatch(/^watchEndlessMotion\(\)$/m)
  })

  it('scripts start animations only where listed: the rules above cannot see those', () => {
    const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .filter((f) => /\.animate\(|\banimateMotion\b|<animate\w*\b/.test(readFileSync(join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')))
    // The story's dot is only sent on its way by a film that is not calm, and what comes in new asks for itself (tests/renderer/Story.test.tsx).
    expect(files.toSorted()).toEqual(['src/dashboard/change/Scene.tsx', 'src/dashboard/change/arrive.ts', 'src/util/useListMotion.ts'])
  })

  it('nothing that carries text is scaled by a spring, which would make the text bounce', () => {
    const scaling = new Set(rules.filter((r) => isKeyframe(r) && r.declarations.some((d) => d.value.includes('scale('))).map((r) => r.within.find((w) => w.startsWith('@keyframes'))?.split(/\s+/)[1] ?? ''))
    expect([...scaling]).toEqual(expect.arrayContaining(['open-in', 'live-pulse']))
    expect(animated.filter((a) => a.value.includes('--spring') && [...scaling].some((name) => a.value.includes(name))).map((a) => where(a.rule))).toEqual([])
  })
})

describe('the two springs', () => {
  const SPRINGS = [
    { name: '--spring-snappy', response: 0.3, damping: 0.8, ms: 350 },
    { name: '--spring-soft', response: 0.45, damping: 0.88, ms: 500 }
  ]

  it('start at 0, end at 1, and hardly pass their target', () => {
    for (const s of SPRINGS) {
      const points = springPoints(s.response, s.damping, s.ms)
      expect(points[0]).toBe(0)
      expect(points.at(-1)).toBe(1)
      expect(Math.max(...points)).toBeLessThan(1.02)
      // It moves at once: half way within a third of its time.
      expect(points[Math.floor(points.length / 3)]).toBeGreaterThan(0.5)
    }
    expect(springPoints(0.3, 0.8, 350, 5)).toHaveLength(5)
  })

  it('motion.css holds exactly these springs, rounded to three places', () => {
    for (const s of SPRINGS) {
      const points = springPoints(s.response, s.damping, s.ms).map((p) => Number(p.toFixed(3)))
      expect(valueOf(':root', s.name)?.replace(/\s+/g, ' '), s.name).toBe(`linear(${points.join(', ')})`)
      expect(valueOf(':root', `${s.name}-ms`)).toBe(`${s.ms}ms`)
    }
  })

  it('the script prints the lines that motion.css holds', () => {
    const printed = spawnSync(process.execPath, [SPRING_SCRIPT], { encoding: 'utf8', timeout: 20_000 }).stdout
    for (const s of SPRINGS) {
      expect(printed).toContain(`${s.name}: ${valueOf(':root', s.name)?.replace(/\s+/g, ' ')};`)
      expect(printed).toContain(`${s.name}-ms: ${s.ms}ms;`)
    }
  })
})
