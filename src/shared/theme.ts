// One typed theme model (spec §5.6, §6b items 1, 4 and 5). A theme is data only: hex colours and plain text.
// The engine turns it into the CSS variables theme.css uses, the xterm palette, and the diagram tones.
import type { ITheme } from '@xterm/xterm'
import * as z from 'zod'
import type { Appearance } from './settings'

/** The core every theme must give. `info` is the "your turn" violet. */
export const REQUIRED_COLORS = [
  'background',
  'backdrop',
  'surface',
  'surfaceAlt',
  'border',
  'text',
  'textMuted',
  'accent',
  'accentText',
  'danger',
  'warning',
  'success',
  'info'
] as const
/** Derived from the core when absent. */
export const OPTIONAL_COLORS = [
  'backdropGlow',
  'accentSoft',
  /** What glows for a notice, and its dot. The accent when absent. */
  'glow',
  'dangerSoft',
  'shadow',
  'bgRaised',
  'statusWorkingBg',
  'statusNeedsBg',
  'statusTurnBg',
  'statusIdle',
  'statusIdleBg'
] as const
export type RequiredColor = (typeof REQUIRED_COLORS)[number]
export type OptionalColor = (typeof OPTIONAL_COLORS)[number]

/** Diagram node tones (`--tone-*`). */
export const TONES = ['changed', 'impacted', 'running', 'done', 'queued', 'neutral'] as const
export type Tone = (typeof TONES)[number]
export const DIAGRAM_COLORS = [...TONES, 'edge', 'group'] as const
export type DiagramColor = (typeof DIAGRAM_COLORS)[number]

export const ANSI_COLORS = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
] as const
export type AnsiColor = (typeof ANSI_COLORS)[number]
export const TERMINAL_COLORS = ['background', 'foreground', 'cursor', 'selection', ...ANSI_COLORS] as const
export type TerminalPalette = Record<(typeof TERMINAL_COLORS)[number], string>

export interface Theme {
  format: 1
  id: string
  name: string
  type: 'light' | 'dark'
  author?: string
  license?: string
  source?: string
  colors: Record<RequiredColor, string> & Partial<Record<OptionalColor, string>>
  terminal?: TerminalPalette
  diagram?: Partial<Record<DiagramColor, string>>
}

export const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/
/** `#rgb`, `#rrggbb` or `#rrggbbaa`. Nothing else from a theme file reaches CSS. */
export const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
export const THEME_FILE_MAX_BYTES = 64 * 1024
/** WCAG contrast floors: text, marks (diagram tones, status dots, the accent), terminal text. */
export const MIN_CONTRAST = { text: 4.5, mark: 3, terminal: 4.5 } as const
/** CIE76 colour difference below which the accent reads as a status colour. */
export const ACCENT_MIN_DISTANCE = 15

// ---------- colour helpers (one hex parser behind all of them) ----------

interface Rgba {
  r: number
  g: number
  b: number
  /** 0–1 */
  a: number
}

function parseHex(hex: string): Rgba | null {
  if (!HEX_COLOR_PATTERN.test(hex)) return null
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)
  const n = (i: number): number => parseInt(h.slice(i, i + 2), 16)
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 }
}

const byte = (v: number): string =>
  Math.round(Math.min(255, Math.max(0, v)))
    .toString(16)
    .padStart(2, '0')

const toHex = ({ r, g, b, a }: Rgba): string => `#${byte(r)}${byte(g)}${byte(b)}${a < 1 ? byte(a * 255) : ''}`

/** `a` moved toward `b` by `t` (0–1), channel by channel in sRGB. An unreadable input comes back unchanged. */
export function mix(a: string, b: string, t: number): string {
  const p = parseHex(a)
  const q = parseHex(b)
  if (!p || !q) return a
  const at = (x: number, y: number): number => x + (y - x) * t
  return toHex({ r: at(p.r, q.r), g: at(p.g, q.g), b: at(p.b, q.b), a: at(p.a, q.a) })
}

/** The colour at `a` times its own opacity, as `#rrggbbaa`. */
export function alpha(hex: string, a: number): string {
  const p = parseHex(hex)
  return p ? toHex({ ...p, a: p.a * a }) : hex
}

/** `fg` painted over an opaque `bg`. */
function over(fg: Rgba, bg: Rgba): Rgba {
  const mixed = (x: number, y: number): number => x * fg.a + y * (1 - fg.a)
  return { r: mixed(fg.r, bg.r), g: mixed(fg.g, bg.g), b: mixed(fg.b, bg.b), a: 1 }
}

/** What is seen of a colour of the theme that lies on `under`: itself, unless it lets that show through. An unreadable one comes back unchanged. */
function solid(fg: string, under: string): string {
  const p = parseHex(fg)
  const q = parseHex(under)
  return p && q ? toHex(over(p, { ...q, a: 1 })) : fg
}
/** What is under everything. */
const baseOf = (dark: boolean): string => (dark ? '#000000' : '#ffffff')

const linear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

const luminance = ({ r, g, b }: Rgba): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)

/**
 * WCAG contrast ratio of colour `a` drawn on background `b` (1–21). A translucent `a` is composited onto `b`;
 * `b` counts as opaque. An unreadable colour gives 1, so it always fails a threshold rather than hiding as NaN.
 */
export function contrastRatio(a: string, b: string): number {
  const fg = parseHex(a)
  const bg = parseHex(b)
  if (!fg || !bg) return 1
  const ground = { ...bg, a: 1 }
  const [hi, lo] = [luminance(over(fg, ground)), luminance(ground)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

/** The dark choice for text on a coloured fill. */
export const NEAR_BLACK = '#111111'

/** White or near-black, whichever reads better on `bg` (for labels on a coloured fill such as a danger button). */
export function bestTextOn(bg: string): string {
  return contrastRatio('#ffffff', bg) >= contrastRatio(NEAR_BLACK, bg) ? '#ffffff' : NEAR_BLACK
}

function lab(c: Rgba): [number, number, number] {
  const [r, g, b] = [linear(c.r), linear(c.g), linear(c.b)]
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** CIE76 ΔE between two colours, ignoring opacity. About 2 is just noticeable. An unreadable colour gives 0. */
export function colorDistance(a: string, b: string): number {
  const p = parseHex(a)
  const q = parseHex(b)
  if (!p || !q) return 0
  const [l1, a1, b1] = lab(p)
  const [l2, a2, b2] = lab(q)
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

// ---------- schema ----------

const hex = z
  .string({ error: (iss) => (iss.input === undefined ? 'missing' : 'expected a hex colour') })
  .regex(HEX_COLOR_PATTERN, 'expected a hex colour')

const hexFields = <K extends string, S extends z.ZodType>(keys: readonly K[], schema: S): Record<K, S> =>
  Object.fromEntries(keys.map((k) => [k, schema])) as Record<K, S>

/** Strict: unknown keys are refused at every level, colours are hex only, text fields are capped. */
export const themeSchema: z.ZodType<Theme> = z.strictObject({
  format: z.literal(1),
  id: z.string().regex(THEME_ID_PATTERN, 'use 1 to 48 lower-case letters, digits or dashes, starting with a letter or digit'),
  name: z.string().min(1).max(64),
  type: z.enum(['light', 'dark']),
  author: z.string().max(200).optional(),
  license: z.string().max(200).optional(),
  source: z.string().max(500).optional(),
  colors: z.strictObject({ ...hexFields(REQUIRED_COLORS, hex), ...hexFields(OPTIONAL_COLORS, hex.optional()) }),
  terminal: z.strictObject(hexFields(TERMINAL_COLORS, hex)).optional(),
  diagram: z.strictObject(hexFields(DIAGRAM_COLORS, hex.optional())).optional()
})

/** Plain words for zod's issues; the colour and id fields carry their own. */
function plainMessage(iss: { code?: string; input?: unknown; expected?: unknown; values?: readonly unknown[]; maximum?: unknown }): string | undefined {
  if (iss.code === 'invalid_type') {
    if (iss.input === undefined) return 'missing'
    return iss.expected === 'object' ? 'expected an object' : iss.expected === 'string' ? 'expected text' : `expected ${String(iss.expected)}`
  }
  if (iss.code === 'invalid_value' && iss.values) return `expected ${iss.values.map(String).join(' or ')}`
  if (iss.code === 'too_big') return `at most ${String(iss.maximum)} characters`
  if (iss.code === 'too_small') return 'must not be empty'
  return undefined
}

export type ParsedTheme = { ok: true; theme: Theme } | { ok: false; reason: string }

/** Validates an untrusted theme file. Never throws; the reason names the path, e.g. `colors.accent: expected a hex colour`. */
export function parseThemeFile(text: string): ParsedTheme {
  if (new TextEncoder().encode(text).length > THEME_FILE_MAX_BYTES) return { ok: false, reason: 'The theme file is larger than 64 KB.' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'The theme file is not valid JSON.' }
  }
  const r = themeSchema.safeParse(raw, { error: plainMessage })
  if (r.success) return { ok: true, theme: r.data }
  const issue = r.error.issues[0]
  if (!issue) return { ok: false, reason: 'The theme file is not valid.' }
  if (issue.code === 'unrecognized_keys') return { ok: false, reason: `${[...issue.path, issue.keys[0]].map(String).join('.')}: unknown key` }
  return { ok: false, reason: `${issue.path.map(String).join('.') || 'theme'}: ${issue.message}` }
}

// ---------- derivation ----------

type Resolved = {
  colors: Record<RequiredColor | Exclude<OptionalColor, 'backdropGlow'>, string> & { backdropGlow?: string }
  terminal: TerminalPalette
  diagram: Record<DiagramColor, string>
}

/** A terminal palette from the core, for themes without a `terminal` block: light themes get a light terminal. */
function deriveTerminal(c: Theme['colors'], dark: boolean): TerminalPalette {
  const background = dark ? mix(c.background, '#000000', 0.35) : c.background
  const foreground = c.text
  const base = {
    red: c.danger,
    green: c.success,
    yellow: c.warning,
    blue: dark ? '#7aa7ff' : '#2459c7',
    magenta: c.info,
    cyan: dark ? '#6fd6e0' : '#0b6f85'
  }
  const bright = (x: string): string => mix(x, foreground, 0.25)
  return {
    background,
    foreground,
    cursor: foreground,
    selection: mix(background, c.accent, 0.3),
    black: dark ? mix(background, foreground, 0.15) : foreground,
    ...base,
    white: dark ? mix(foreground, background, 0.15) : mix(background, foreground, 0.3),
    brightBlack: c.textMuted,
    brightRed: bright(base.red),
    brightGreen: bright(base.green),
    brightYellow: bright(base.yellow),
    brightBlue: bright(base.blue),
    brightMagenta: bright(base.magenta),
    brightCyan: bright(base.cyan),
    brightWhite: dark ? mix(foreground, '#ffffff', 0.5) : mix(background, foreground, 0.15)
  }
}

/** Every colour the engine needs: explicit values win, the rest are derived from the core with `mix` and `alpha`. */
function resolve(theme: Theme): Resolved {
  const c = theme.colors
  const dark = theme.type === 'dark'
  const soft = dark ? 0.16 : 0.1
  const chip = dark ? 0.14 : 0.1
  const d = theme.diagram ?? {}
  return {
    colors: {
      ...c,
      accentSoft: c.accentSoft ?? mix(c.background, c.accent, soft),
      glow: c.glow ?? c.accent,
      dangerSoft: c.dangerSoft ?? mix(c.background, c.danger, soft),
      shadow: c.shadow ?? (dark ? '#00000080' : alpha(c.text, 0.16)),
      bgRaised: c.bgRaised ?? (dark ? mix(c.surface, c.text, 0.04) : c.background),
      statusWorkingBg: c.statusWorkingBg ?? mix(c.background, c.success, chip),
      statusNeedsBg: c.statusNeedsBg ?? mix(c.background, c.warning, chip),
      statusTurnBg: c.statusTurnBg ?? mix(c.background, c.info, chip),
      statusIdle: c.statusIdle ?? c.textMuted,
      statusIdleBg: c.statusIdleBg ?? mix(c.background, c.textMuted, chip)
    },
    terminal: theme.terminal ?? deriveTerminal(c, dark),
    diagram: {
      changed: d.changed ?? mix(c.warning, c.danger, 0.35),
      impacted: d.impacted ?? c.info,
      running: d.running ?? c.success,
      done: d.done ?? mix(c.success, c.textMuted, 0.6),
      queued: d.queued ?? c.textMuted,
      neutral: d.neutral ?? mix(c.textMuted, c.text, 0.2),
      edge: d.edge ?? alpha(c.textMuted, 0.72),
      group: d.group ?? c.textMuted
    }
  }
}

// ---------- repo tints (Ruling P11) ----------

/** How many tile tints a theme offers; a repo's path picks one (`repoTintIndex` in the renderer). */
export const REPO_TINTS = 6

function toHsl({ r, g, b }: Rgba): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255]
  const max = Math.max(x, y, z)
  const min = Math.min(x, y, z)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === x ? (y - z) / d + (y < z ? 6 : 0) : max === y ? (z - x) / d + 2 : (x - y) / d + 4
  return [h * 60, s, l]
}

function fromHsl(h: number, s: number, l: number): string {
  const k = (n: number): number => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number): number => (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255
  return toHex({ r: f(0), g: f(8), b: f(4), a: 1 })
}

/**
 * The accent turned around the colour wheel in sixths, for the repo tiles: tint `i` is a soft fill, and its ink is that
 * hue moved toward the text colour until it reads at 4.5:1 on the fill. A greyish accent gets a floor of saturation, so
 * the six tints can still be told apart.
 */
function repoTints(c: { accent: string; background: string; text: string }, dark: boolean): Record<string, string> {
  const base = parseHex(c.accent)
  const out: Record<string, string> = {}
  const [h0, s0] = base ? toHsl(base) : [0, 0.5]
  const sat = Math.max(0.45, Math.min(0.75, s0))
  for (let i = 0; i < REPO_TINTS; i++) {
    const hue = (h0 + (360 / REPO_TINTS) * i) % 360
    const mid = fromHsl(hue, sat, dark ? 0.62 : 0.38)
    const fill = mix(c.background, mid, dark ? 0.2 : 0.14)
    let ink = mid
    for (let step = 1; step <= 20 && contrastRatio(ink, fill) < 4.5; step++) ink = mix(mid, c.text, step / 20)
    out[`--repo-tint-${i}`] = fill
    out[`--repo-tint-ink-${i}`] = ink
  }
  return out
}

/** Where a ticket is from: the hue that it has in every theme, and the colours of the theme's own palette that may have it. */
const SOURCE_HUES = {
  slack: { hue: 178, from: ['cyan', 'brightCyan'] },
  jira: { hue: 216, from: ['blue', 'brightBlue'] },
  teams: { hue: 322, from: ['magenta', 'brightMagenta'] }
} as const
/** Signs, and no words: 3 would do. */
const SOURCE_CONTRAST = 3.6
/** How far a colour of the theme may lie from that hue, in degrees. "Blue" is a violet in some. */
const HUE_ROOM = 24

/**
 * The tiles that say where a ticket is from, each in the theme's own blue, cyan or magenta. Where that has another hue, or is what a status
 * has, a colour of the hue takes its place, as strong as the theme's others. `-bg` lets the row through.
 */
function sourceColors({ colors: c, terminal: t }: Resolved, dark: boolean): Record<string, string> {
  // The list lies on the backdrop, and so does a row of it that is chosen.
  const backdrop = solid(c.backdrop, baseOf(dark))
  const under = [backdrop, solid(c.surface, solid(c.background, baseOf(dark))), solid(c.bgRaised, backdrop)]
  const grounds = (ink: string): string[] => under.map((g) => mix(g, ink, dark ? 0.17 : 0.13))
  const said = [c.info, c.success, c.warning, c.danger]
  const hsl = (hex: string): [number, number, number] => toHsl(parseHex(hex) ?? { r: 0, g: 0, b: 0, a: 1 })
  const strength = Math.max(0.42, Math.min(0.78, hsl(c.accent)[1]))
  const legible = (ink: string): string => {
    let best = ink
    for (let step = 1; step <= 100 && grounds(best).some((g) => contrastRatio(best, g) < SOURCE_CONTRAST); step++) best = mix(ink, c.text, step / 100)
    return best
  }
  const manual = legible(c.textMuted)
  const taken = [manual]
  /** Over 1: nobody takes it for a status, or for another source. */
  const apart = (ink: string): number => Math.min(...said.map((s) => colorDistance(ink, s) / 14), ...taken.map((s) => colorDistance(ink, s) / 22))
  const out: Record<string, string> = {}
  for (const [name, { hue, from }] of Object.entries(SOURCE_HUES)) {
    const ofTheme = from.map((k) => t[k]).filter((x) => Math.abs(((hsl(x)[0] - hue + 540) % 360) - 180) <= HUE_ROOM && hsl(x)[1] > 0.2)
    const spare = [strength, 0.9].flatMap((s) => [0, 10, -10, 18, -18].map((by) => fromHsl((hue + by + 360) % 360, s, dark ? 0.68 : 0.36)))
    const all = [...ofTheme, ...spare].map(legible)
    const ink = all.find((x) => apart(x) > 1) ?? all.reduce((a, b) => (apart(b) > apart(a) ? b : a))
    taken.push(ink)
    out[`--source-${name}`] = ink
    out[`--source-${name}-bg`] = alpha(ink, dark ? 0.17 : 0.13)
  }
  return { ...out, '--source-manual': manual, '--source-manual-bg': alpha(manual, dark ? 0.17 : 0.13) }
}

/** `ink` moved toward `text`, no further than it takes to read on each of these grounds. */
function readable(ink: string, text: string, grounds: string[]): string {
  let best = ink
  for (let step = 1; step <= 100 && grounds.some((g) => contrastRatio(best, g) < MIN_CONTRAST.text); step++) best = mix(ink, text, step / 100)
  return best
}

/**
 * The page's ground tinted with `tone` as far as `text` still reads on it. A theme whose text has little room on its own page gets a ground
 * that goes a little away from the text at the same time.
 */
function tinted(background: string, tone: string, text: string, share: number, dark: boolean): string {
  for (let s = share; s > 0.02; s -= 0.02) {
    const ground = mix(background, tone, s)
    for (let away = 0; away <= 0.3; away += 0.05) {
      const g = mix(ground, dark ? '#000000' : '#ffffff', away)
      // Some room above the least, as a word in a colour of its own has to read there too.
      if (contrastRatio(text, g) >= MIN_CONTRAST.text + 0.1) return g
    }
  }
  return background
}

/** The lines of a change: the ground of an added and of a removed one, a stronger one for the part that differs, and the colours of a language, which read on all of them. */
function diffColors({ colors: c, terminal: t }: Resolved, dark: boolean): Record<string, string> {
  const tint = (tone: string, share: number): string => tinted(c.background, tone, c.text, share, dark)
  const [added, removed] = [tint(c.success, dark ? 0.13 : 0.11), tint(c.danger, dark ? 0.13 : 0.09)]
  const [addedPart, removedPart] = [tint(c.success, dark ? 0.32 : 0.28), tint(c.danger, dark ? 0.34 : 0.24)]
  const grounds = [c.background, added, removed, addedPart, removedPart]
  const ink = (color: string): string => readable(color, c.text, grounds)
  return {
    '--diff-added': added,
    '--diff-added-part': addedPart,
    '--diff-removed': removed,
    '--diff-removed-part': removedPart,
    '--diff-number': ink(c.textMuted),
    '--code-keyword': ink(t.magenta),
    '--code-string': ink(t.green),
    '--code-value': ink(t.yellow),
    '--code-name': ink(t.blue),
    '--code-type': ink(t.cyan),
    '--code-note': ink(c.textMuted)
  }
}

/** The boxes of a board's story: how it ends, and the one that changed. `--end-note`: the quieter words on all of them. */
function storyColors({ colors: c }: Resolved, dark: boolean): Record<string, string> {
  const tint = (tone: string): string => tinted(c.background, tone, c.text, dark ? 0.12 : 0.09, dark)
  const [good, bad, changed] = [tint(c.success), tint(c.danger), tint(c.glow)]
  const pages = [c.background, c.surface, c.bgRaised]
  return {
    '--end-good': good,
    '--end-bad': bad,
    '--end-new': changed,
    '--end-note': readable(c.textMuted, c.text, [...pages, good, bad, changed]),
    '--good-ink': readable(c.success, c.text, [...pages, good]),
    '--bad-ink': readable(c.danger, c.text, [...pages, bad])
  }
}

/** Black at 45 %: the tour's scrim. A spotlight always dims; a light theme's own backdrop would only wash the page out. */
const SCRIM = '#00000073'

/** The soft tints at the bottom-left and top-right corners of the window backdrop. */
const glowLayers = (glow: string): string =>
  `radial-gradient(900px 420px at 8% 115%, ${alpha(glow, 0.17)}, transparent 62%), ` +
  `radial-gradient(700px 300px at 100% -15%, ${alpha(glow, 0.08)}, transparent 60%)`

/**
 * The CSS custom properties for a theme. Every theme yields the same keys, so applying one replaces all of the last.
 * `--backdrop-glow` is a background-image (or `none`): use it as `background: var(--backdrop-glow), var(--backdrop)`.
 * `--tone-edge` and `--tone-group` are the diagram's edge stroke and folder-box base colour.
 */
export function deriveCssVars(theme: Theme): Record<string, string> {
  const resolved = resolve(theme)
  const { colors: c, terminal: t, diagram: d } = resolved
  const dark = theme.type === 'dark'
  // The cards that a helper's tag stands on, and the tag's own fill (diagram.css).
  const tagGrounds = [c.surface, mix(c.surface, c.accent, 0.06)].map((card) => mix(card, c.text, 0.09))
  return {
    '--bg': c.background,
    '--backdrop': c.backdrop,
    '--backdrop-glow': c.backdropGlow ? glowLayers(c.backdropGlow) : 'none',
    // The onboarding tour's spotlight: the same neutral dark in every theme, so it dims a light page too.
    '--scrim': SCRIM,
    '--surface': c.surface,
    '--surface-alt': c.surfaceAlt,
    '--bg-raised': c.bgRaised,
    '--border': c.border,
    '--text': c.text,
    '--text-muted': c.textMuted,
    '--accent': c.accent,
    '--accent-contrast': c.accentText,
    // The accent where it is text: a mark needs 3:1, and a word 4.5.
    '--accent-ink': readable(c.accent, c.text, [c.background, c.surface, c.bgRaised]),
    '--accent-soft': c.accentSoft,
    '--accent-glow': alpha(c.accent, dark ? 0.55 : 0.3),
    '--glow': c.glow,
    // The same where it is text, and where a label stands on it.
    '--glow-ink': readable(c.glow, c.text, [c.background, c.surface, c.bgRaised]),
    '--glow-shine': alpha(c.glow, dark ? 0.55 : 0.3),
    '--danger': c.danger,
    '--danger-ink': readable(c.danger, c.text, [c.background, c.surface, c.bgRaised]),
    '--danger-soft': c.dangerSoft,
    // Label colour on a `--danger` fill; `--accent-contrast` is only for the accent.
    '--danger-text': bestTextOn(c.danger),
    '--warning': c.warning,
    '--success': c.success,
    '--info': c.info,
    '--shadow': `0 8px 28px ${c.shadow}`,
    '--dot-grid': mix(c.background, c.text, 0.07),
    '--terminal-bg': t.background,
    '--terminal-fg': t.foreground,
    '--terminal-selection': t.selection,
    // The words of the terminal's frame: quieter than what stands in it, where its own text leaves room for that.
    '--terminal-muted': readable(mix(t.background, t.foreground, 0.72), t.foreground, [t.background]),
    // Status colours are semantic: working (with or without helpers) is success, needs you is warning, your turn is info.
    '--status-working': c.success,
    '--status-working-bg': c.statusWorkingBg,
    '--status-helpers': c.success,
    '--status-helpers-bg': c.statusWorkingBg,
    '--status-needs': c.warning,
    '--status-needs-bg': c.statusNeedsBg,
    '--status-turn': c.info,
    '--status-turn-bg': c.statusTurnBg,
    '--status-idle': c.statusIdle,
    '--status-idle-bg': c.statusIdleBg,
    '--tone-changed': d.changed,
    '--tone-impacted': d.impacted,
    '--tone-running': d.running,
    '--tone-done': d.done,
    '--tone-queued': d.queued,
    '--tone-neutral': d.neutral,
    '--tone-edge': d.edge,
    '--tone-group': d.group,
    '--tag-ink': readable(c.textMuted, c.text, tagGrounds),
    ...diffColors(resolved, dark),
    ...storyColors(resolved, dark),
    ...repoTints(c, dark),
    ...sourceColors(resolved, dark)
  }
}

/**
 * The xterm palette: all 16 ANSI colours plus background, foreground, cursor and selection.
 * `keepDark` ("Keep the terminal dark") gives a light theme the paired dark theme's terminal instead.
 */
export function toXtermTheme(theme: Theme, opts: { keepDark?: Theme } = {}): ITheme {
  const source = theme.type === 'light' && opts.keepDark?.type === 'dark' ? opts.keepDark : theme
  const { selection, ...rest } = resolve(source).terminal
  return { ...rest, cursorAccent: rest.background, selectionBackground: selection }
}

// ---------- checks and choice ----------

/** True when any text, mark or terminal pair falls below MIN_CONTRAST. Translucent grounds are flattened first. */
function hasLowContrast(theme: Theme): boolean {
  const { colors: c, terminal: t, diagram: d } = resolve(theme)
  const base = baseOf(theme.type === 'dark')
  const bg = solid(c.background, base)
  const surfaces = [bg, ...[c.surface, c.surfaceAlt, c.bgRaised].map((s) => solid(s, bg))]
  const textGrounds = [...surfaces, solid(c.backdrop, base)]
  // Text on its own tinted or filled background: [text, background].
  const textOnFill: [string, string][] = [
    [c.success, c.statusWorkingBg],
    [c.warning, c.statusNeedsBg],
    [c.info, c.statusTurnBg],
    [c.statusIdle, c.statusIdleBg],
    [c.danger, c.dangerSoft],
    [c.danger, c.background],
    // Button labels: on the accent, and on a danger fill.
    [c.accentText, c.accent],
    [bestTextOn(c.danger), c.danger]
  ]
  const marks = [...TONES.map((tone) => d[tone]), c.success, c.warning, c.info, c.accent, c.glow]
  const fails = [
    ...textGrounds.flatMap((g) => [c.text, c.textMuted].map((x) => contrastRatio(x, g) < MIN_CONTRAST.text)),
    ...textOnFill.map(([x, g]) => contrastRatio(x, solid(g, bg)) < MIN_CONTRAST.text),
    ...surfaces.flatMap((g) => marks.map((x) => contrastRatio(x, g) < MIN_CONTRAST.mark)),
    contrastRatio(t.foreground, solid(t.background, base)) < MIN_CONTRAST.terminal
  ]
  return fails.includes(true)
}

/** Problems that still let a theme load: "Low contrast" and "Accent matches a status colour". */
export function themeWarnings(theme: Theme): string[] {
  const warnings: string[] = []
  if (hasLowContrast(theme)) warnings.push('Low contrast')
  const { accent, success, warning, info } = theme.colors
  if ([success, warning, info].some((s) => colorDistance(accent, s) < ACCENT_MIN_DISTANCE)) warnings.push('Accent matches a status colour')
  return warnings
}

/**
 * The theme to show: `system` mode follows the OS, `light` and `dark` use that slot. A slot naming an unknown theme,
 * or one of the wrong type, falls back to the built-in for that mode (ids `light` and `dark`).
 */
export function pickActiveTheme(a: Appearance, osDark: boolean, all: readonly Theme[]): Theme {
  const mode = a.themeMode === 'system' ? (osDark ? 'dark' : 'light') : a.themeMode
  const id = mode === 'dark' ? a.themeDark : a.themeLight
  const theme =
    all.find((t) => t.id === id && t.type === mode) ?? all.find((t) => t.id === mode) ?? all.find((t) => t.type === mode) ?? all[0]
  if (!theme) throw new Error('No themes to choose from')
  return theme
}
