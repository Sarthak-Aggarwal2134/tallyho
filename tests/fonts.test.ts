// Every place in the window takes its font from one of two variables, and the font files are the ones that the notices name.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CODE_FONTS, codeFontStack, TEXT_FONTS, textFontStack } from '../src/shared/fonts'
import { defaultAppearance } from '../src/shared/settings'

const ROOT = resolve(import.meta.dirname, '..')
const FONTS = join(ROOT, 'src/renderer/src/assets/fonts')
const FONTS_CSS = 'src/renderer/src/styles/fonts.css'
/** The one place that names families in code. */
const NAMES = 'src/shared/fonts.ts'

const filesIn = (folder: string, kind: RegExp): Array<{ file: string; text: string }> =>
  readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => kind.test(name))
    .map((name) => ({ file: `${folder}/${name}`, text: readFileSync(join(ROOT, folder, name), 'utf8') }))

interface Rule {
  file: string
  selector: string
  declarations: Array<[property: string, value: string]>
}
/** The rules without the ones around them: `@media (…) { .a { … } }` gives `.a`. */
const rulesOf = ({ file, text }: { file: string; text: string }): Rule[] =>
  [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => ({
    file,
    selector: m[1]!.trim(),
    declarations: m[2]!.split(';').flatMap((d): Array<[string, string]> => (d.includes(':') ? [[d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]] : []))
  }))

const css = filesIn('src/renderer', /\.css$/)
const rules = css.flatMap(rulesOf)
const faces = rules.filter((r) => r.selector === '@font-face')
const valueOf = (r: Rule, property: string): string => r.declarations.find(([p]) => p === property)?.[1] ?? ''
const SETS_CODE = /var\(--font-code\)$/

/** What is wrong with the fonts of a rule. */
function faults(r: Rule): string[] {
  const say = (what: string): string => `${r.file} ${r.selector}: ${what}`
  const wrong = r.declarations.filter(([p, v]) => (p === 'font-family' && !/^(inherit|var\(--font-(code|text)\))$/.test(v)) || (p === 'font' && !/^(inherit|.* var\(--font-(code|text)\))$/.test(v)))
  const code = r.declarations.findLastIndex(([p, v]) => /^font(-family)?$/.test(p) && SETS_CODE.test(v))
  // `font` sets the ligatures back, so they have to be turned off after it, and in the same rule.
  const off = r.declarations.findIndex(([p, v]) => p === 'font-variant-ligatures' && v === 'none')
  return [...wrong.map(([p, v]) => say(`${p}: ${v}`)), ...(code >= 0 && off < code ? [say('the code font without "font-variant-ligatures: none" after it')] : [])]
}

describe('the font of every place in the window', () => {
  it('in CSS is --font-code, without ligatures, or --font-text', () => {
    expect(rules.length).toBeGreaterThan(500)
    expect(rules.filter((r) => r.selector !== '@font-face').flatMap(faults)).toEqual([])
  })
  it('this check sees each kind of fault', () => {
    const of = (text: string): string[] => rulesOf({ file: 'x', text }).flatMap(faults)
    expect(of(".a { font: 11px ui-monospace, 'SF Mono', Menlo, monospace; }")).toHaveLength(1)
    expect(of('@media (max-width: 1px) { .a { font-family: Inter } }')).toHaveLength(1)
    expect(of('.a { font: 11px var(--font-code); }')).toHaveLength(1)
    expect(of('.a { font-variant-ligatures: none; font: 11px var(--font-code); }')).toHaveLength(1)
    expect(of('.a { font: 11px var(--font-code); font-variant-ligatures: none } .b { font: inherit } .c { font: 600 1px/2 var(--font-text) }')).toEqual([])
  })
  it('in code is never named', () => {
    const named = [...filesIn('src/renderer', /\.(tsx?|html)$/), ...filesIn('src/shared', /\.ts$/)]
      .filter(({ file }) => file !== NAMES)
      .flatMap(({ file, text }) =>
        text
          .split('\n')
          .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line) && /['"`][^'"`]*\b(monospace|sans-serif|system-ui|Menlo|Consolas|SFMono|SF Mono|JetBrains|Fira Code|Geist)\b|fontFamily['"]?\s*[:=]\s*['"`]|font-family/.test(line))
          .map((line) => `${file}: ${line.trim()}`)
      )
    expect(named).toEqual([])
  })
  it('before the settings are read is the default one', () => {
    const root = rules.find((r) => r.file === FONTS_CSS && r.selector === ':root')!
    expect(valueOf(root, '--font-code').replaceAll("'", '"')).toBe(codeFontStack(defaultAppearance.codeFont))
    expect(valueOf(root, '--font-text')).toBe(textFontStack(defaultAppearance.textFont))
  })
})

describe('the fonts that ship with the app', () => {
  const notices = readFileSync(join(ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8')
  const files = readdirSync(FONTS).filter((f) => /\.(woff2|ttf)$/.test(f))

  it('are all of those that Settings offers, from a file beside the page, and no text shows in another font first', () => {
    const families = new Set(faces.map((f) => valueOf(f, 'font-family').replaceAll(/['"]/g, '')))
    expect([...families].sort()).toEqual([...CODE_FONTS, ...TEXT_FONTS].filter((f) => f !== 'Menlo' && f !== 'System').sort())
    for (const f of faces) {
      expect(valueOf(f, 'src')).toMatch(/^url\('\.\.\/assets\/fonts\/[\w-]+\.(woff2|ttf)'\) format\('(woff2|truetype)'\)$/)
      expect(valueOf(f, 'font-display')).toBe('block')
    }
    expect(faces.map((f) => /fonts\/([\w.-]+)/.exec(valueOf(f, 'src'))![1]!).sort()).toEqual(files.sort())
  })
  it('come before every rule that a browser would stop reading imports at', () => {
    const theme = css.find((c) => c.file.endsWith('src/theme.css'))!.text
    expect(theme).toMatch(/^@import '\.\/styles\/tokens\.css';\n@import '\.\/styles\/fonts\.css';/)
    expect(css.filter((c) => c.text.includes('@font-face')).map((c) => c.file)).toEqual([FONTS_CSS])
  })
  it('are the files that the notices name, each with its licence, and at most 2 MB together', () => {
    for (const file of files) {
      const line = notices.split('\n').find((l) => l.includes(`\`${file}\``)) ?? ''
      expect(line, file).toContain(createHash('sha256').update(readFileSync(join(FONTS, file))).digest('hex'))
    }
    for (const name of ['JetBrainsMono', 'Geist', 'FiraCode', 'Inter']) expect(readFileSync(join(FONTS, `OFL-${name}.txt`), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1')
    expect(files.reduce((sum, f) => sum + statSync(join(FONTS, f)).size, 0)).toBeLessThan(2_000_000)
  })
})
