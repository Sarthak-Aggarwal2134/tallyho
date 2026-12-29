/**
 * The letter a shortcut key stands for, lower case, or null for a key that is not a letter.
 * - On a Latin layout it is the letter the key types, as with macOS menu shortcuts, so Dvorak and Colemak use the
 *   printed letter (on Dvorak, QWERTY's J types "h", and ⌘H is the system's Hide).
 * - When the key types something else (Cyrillic, Greek, Hebrew…), it is the letter at the key's QWERTY place.
 */
export function shortcutLetter(e: KeyboardEvent): string | null {
  if (/^[a-z]$/i.test(e.key)) return e.key.toLowerCase()
  return /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : null
}
