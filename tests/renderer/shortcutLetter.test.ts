import { describe, expect, it } from 'vitest'
import { shortcutLetter } from '../../src/renderer/src/util/shortcutLetter'

const key = (key: string, code: string): KeyboardEvent => new KeyboardEvent('keydown', { key, code })

describe('shortcutLetter', () => {
  it('follows the printed letter on a Latin layout, QWERTY or not', () => {
    expect(shortcutLetter(key('j', 'KeyJ'))).toBe('j') // QWERTY
    expect(shortcutLetter(key('N', 'KeyN'))).toBe('n') // with Shift
    expect(shortcutLetter(key('h', 'KeyJ'))).toBe('h') // Dvorak: the J position types "h" (⌘H is Hide)
    expect(shortcutLetter(key('j', 'KeyC'))).toBe('j') // Dvorak: the key labelled J
    expect(shortcutLetter(key('n', 'KeyJ'))).toBe('n') // Colemak
  })

  it("falls back to the key's QWERTY place when it types a non-Latin character", () => {
    expect(shortcutLetter(key('о', 'KeyJ'))).toBe('j') // Russian
    expect(shortcutLetter(key('Т', 'KeyN'))).toBe('n') // Russian, with Shift
    expect(shortcutLetter(key('κ', 'KeyK'))).toBe('k') // Greek
    expect(shortcutLetter(key('Dead', 'KeyK'))).toBe('k')
  })

  it('is null for keys that are not letters', () => {
    expect(shortcutLetter(key('Enter', 'Enter'))).toBeNull()
    expect(shortcutLetter(key('1', 'Digit1'))).toBeNull()
    expect(shortcutLetter(key('ж', 'Semicolon'))).toBeNull()
  })
})
