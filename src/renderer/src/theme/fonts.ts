// The fonts that the window draws in: the saved choice as the two CSS variables that every place reads, and what a terminal is given,
// which measures its font once and so may only have it when the file has been read.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CODE_FALLBACK, codeFontStack, FONT_NAME_PATTERN, GENERIC_FAMILIES, SHIPPED_FONTS, SYSTEM_FONT, textFontStack, titleSpacing } from '@shared/fonts'
import { defaultAppearance, settingsSchema, type Appearance } from '@shared/settings'
import { useUi } from '../store'

export type FontChoice = Pick<Appearance, 'codeFont' | 'textFont' | 'terminalFontSize'>

const fontsOf = ({ codeFont, textFont, terminalFontSize }: Appearance): FontChoice => ({ codeFont, textFont, terminalFontSize })

// ---------- the choice of the last time ----------

/** The settings come a moment after the first frame. Until then the window has the fonts it had last, or that frame would jump. */
const KEY = 'td.fonts'
let atStart = fontsOf(defaultAppearance)

function readLast(): FontChoice {
  try {
    return fontsOf(settingsSchema.parse({ appearance: JSON.parse(localStorage.getItem(KEY) ?? 'null') }).appearance)
  } catch {
    return fontsOf(defaultAppearance)
  }
}

function keep(choice: FontChoice): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(choice))
  } catch {
    // Blocked storage: the next start begins with the defaults.
  }
}

function apply({ codeFont, textFont }: FontChoice, root = document.documentElement): void {
  root.style.setProperty('--font-code', codeFontStack(codeFont))
  root.style.setProperty('--font-text', textFontStack(textFont))
  root.style.setProperty('--font-text-title', titleSpacing(textFont))
}

/** Before the first render. */
export function applyInitialFonts(): void {
  atStart = readLast()
  apply(atStart)
  // Read now, and not only when the first text in it is laid out.
  void loadCodeFont(atStart.codeFont)
}

/** The saved choice, or that of the last time until the settings arrive. */
export function useFontChoice(): FontChoice {
  const codeFont = useUi((s) => (s.settings?.appearance ?? atStart).codeFont)
  const textFont = useUi((s) => (s.settings?.appearance ?? atStart).textFont)
  const terminalFontSize = useUi((s) => (s.settings?.appearance ?? atStart).terminalFontSize)
  return useMemo(() => ({ codeFont, textFont, terminalFontSize }), [codeFont, textFont, terminalFontSize])
}

/** Keeps the page's fonts live from the store. Mounted beside useLiveTheme. */
export function useLiveFonts(): void {
  const choice = useFontChoice()
  const isRead = useUi((s) => s.settings !== null)
  useLayoutEffect(() => {
    apply(choice)
    if (isRead) keep(choice)
  }, [choice, isRead])
}

// ---------- the font of a terminal ----------

/** What a terminal draws in: plain and bold, upright and slanted. */
const FACES = ['400', '700', 'italic 400', 'italic 700']
/** What came of each file that was asked for: the font itself, or what stands in for one that cannot be read. */
const loaded = new Map<string, string>()

/** A file that takes longer than this is taken for one that cannot be read, or its terminals would never have a size. */
const READ_MS = 5_000

/** The families for a terminal, or undefined while the file is still being read. Fonts of the Mac need no reading. */
const settledStack = (name: string): string | undefined => (SHIPPED_FONTS.has(name) && typeof document.fonts?.load === 'function' ? loaded.get(name) : codeFontStack(name))

async function loadCodeFont(name: string): Promise<void> {
  if (settledStack(name) !== undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLate = new Promise<object[][]>((give) => (timer = setTimeout(() => give([[]]), READ_MS)))
  const faces = await Promise.race([Promise.all(FACES.map((face) => document.fonts.load(`${face} 13px "${name}"`))), tooLate]).catch(() => [[]])
  clearTimeout(timer)
  loaded.set(name, faces.every((found) => found.length > 0) ? codeFontStack(name) : CODE_FALLBACK)
}

export interface TerminalFont {
  family: string
  size: number
  /** False only at the start, while the first file is read: a terminal must not tell its session a size yet. */
  isReady: boolean
}

/** The terminal's font, live. A new one counts once it can be measured; until then the terminals keep the one they have. */
export function useTerminalFont(): TerminalFont {
  const { codeFont, terminalFontSize: size } = useFontChoice()
  const [, setLoads] = useState(0)
  const family = settledStack(codeFont)
  useEffect(() => {
    if (family !== undefined) return
    let live = true
    void loadCodeFont(codeFont).then(() => live && setLoads((n) => n + 1))
    return () => {
      live = false
    }
  }, [codeFont, family])
  const last = useRef<string | undefined>(undefined)
  if (family !== undefined) last.current = family
  const now = family ?? last.current
  return useMemo(() => ({ family: now ?? CODE_FALLBACK, size, isReady: now !== undefined }), [now, size])
}

// ---------- measuring ----------

/** Without a canvas, as in jsdom, there is nothing to measure with. */
function pen(): OffscreenCanvasRenderingContext2D | null {
  return typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null
}

/** How wide a character of the terminal is, measured as xterm does it. */
export function charWidth({ family, size }: Pick<TerminalFont, 'family' | 'size'>): number {
  const ctx = pen()
  // What most fonts of this kind have.
  if (!ctx) return size * 0.6
  ctx.font = `${size}px ${family}`
  return ctx.measureText('W').width
}

/** The width of a text at 100 px. */
function widthOf(ctx: OffscreenCanvasRenderingContext2D, text: string, family: string): number {
  ctx.font = `100px ${family}`
  return ctx.measureText(text).width
}

const PROBE = 'mmmWWWiiill0O'
/** Whether the Mac has this font: a name that it does not know is drawn in whatever stands behind it. */
export function isInstalled(name: string): boolean {
  const ctx = pen()
  if (!ctx || name === SYSTEM_FONT || SHIPPED_FONTS.has(name)) return true
  // Two of them, for the font itself may be the one that stands behind.
  return GENERIC_FAMILIES.some((other) => widthOf(ctx, PROBE, `"${name}", ${other}`) !== widthOf(ctx, PROBE, other))
}

/** Every character as wide as every other. A character that the font lacks comes from one that is not so. */
function isEven(ctx: OffscreenCanvasRenderingContext2D, name: string): boolean {
  const width = widthOf(ctx, 'i', `"${name}", serif`)
  return ['W', 'm', '0', '.'].every((c) => Math.abs(widthOf(ctx, c, `"${name}", serif`) - width) < 0.1)
}

/**
 * The fonts on this Mac that have letters, for code only those that a terminal can be drawn in. To be called on a click alone: the browser asks for one, and
 * nobody else is to hear which fonts somebody has.
 */
export async function installedFonts(use: 'code' | 'text'): Promise<string[]> {
  const { queryLocalFonts } = window as Window & { queryLocalFonts?: () => Promise<Array<{ family: string }>> }
  if (!queryLocalFonts) throw new Error('there is no list of them here')
  const families = new Set((await queryLocalFonts.call(window)).map((f) => f.family))
  const names = [...families].filter((name) => FONT_NAME_PATTERN.test(name) && !name.startsWith('.') && !SHIPPED_FONTS.has(name) && isInstalled(name)).sort((a, b) => a.localeCompare(b))
  const ctx = pen()
  return use === 'code' && ctx ? names.filter((name) => isEven(ctx, name)) : names
}
