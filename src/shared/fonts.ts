// The fonts of the window: which ones ship with the app, what a font may be called, and what stands in CSS for it. Every place takes its
// font from the two variables --font-code and --font-text (tests/fonts.test.ts).

/** The font of the system, which has no name of its own in CSS. */
export const SYSTEM_FONT = 'System'
/** On every Mac, so it stands in for a code font that is not there, and for each character that one lacks. */
export const MENLO = 'Menlo'
export const CODE_FALLBACK = `${MENLO}, Consolas, monospace`

/** All but Menlo are in src/renderer/src/assets/fonts/. */
export const CODE_FONTS = ['JetBrains Mono', 'Geist Mono', 'Fira Code', MENLO] as const
export const TEXT_FONTS = [SYSTEM_FONT, 'Inter', 'Geist'] as const

/** Those that have a file in the app. */
export const SHIPPED_FONTS: ReadonlySet<string> = new Set([...CODE_FONTS, ...TEXT_FONTS].filter((name) => name !== MENLO && name !== SYSTEM_FONT))
/** Every browser has these two, and they are drawn unlike each other. */
export const GENERIC_FAMILIES = ['monospace', 'serif'] as const

/** A name comes from a file, or from the list of the Mac, and goes into CSS: nothing in it may end the quotes around it. */
export const FONT_NAME_PATTERN = /^(?! )[\p{L}\p{N} ._+-]{1,80}(?<! )$/u

export const TERMINAL_FONT_SIZE = { min: 11, max: 18, initial: 13 } as const

const SYSTEM_STACK = "system-ui, -apple-system, 'Segoe UI', sans-serif"

export const codeFontStack = (name: string): string => (name === MENLO ? CODE_FALLBACK : `"${name}", ${CODE_FALLBACK}`)
export const textFontStack = (name: string): string => (name === SYSTEM_FONT ? SYSTEM_STACK : `"${name}", ${SYSTEM_STACK}`)

/**
 * How much nearer the letters of a ticket's title stand than in the font of the system, which draws large text narrower than small: at
 * 27 px Inter is 3.5 % wider and Geist 7 %, and a title of one line would break into two. At 14 px and less neither is more than 3 % wider.
 */
const TITLE_SPACING: Readonly<Record<string, string>> = { Inter: '-0.017em', Geist: '-0.034em' }
export const titleSpacing = (name: string): string => TITLE_SPACING[name] ?? '0em'
