import { describe, expect, it } from 'vitest'
import { pastePaths } from '@shared/pastePaths'
import { sanitizePaste } from '@shared/sanitize'

describe('pastePaths', () => {
  it('escapes what a shell would read as more than a name', () => {
    expect(pastePaths(['/a/with space (1).png'])).toBe('/a/with\\ space\\ \\(1\\).png')
    expect(pastePaths(["/a/it's $5 & \"more\" `x` \\ *.png"])).toBe('/a/it\\\'s\\ \\$5\\ \\&\\ \\"more\\"\\ \\`x\\`\\ \\\\\\ \\*.png')
  })

  it('leaves an ordinary path, and letters of any language, as they are', () => {
    expect(pastePaths(['/Users/a.b/pasted/9f-1_2.png'])).toBe('/Users/a.b/pasted/9f-1_2.png')
    expect(pastePaths(['/a/Übersicht-図-🎉.png'])).toBe('/a/Übersicht-図-🎉.png')
  })

  it('puts one space between two', () => {
    expect(pastePaths(['/a/b c.png', '/d/e.txt'])).toBe('/a/b\\ c.png /d/e.txt')
  })

  it('refuses them all when one is not absolute, or there is none', () => {
    expect(pastePaths(['/a/b.png', 'c.png'])).toBeUndefined()
    expect(pastePaths(['/a/b.png', ''])).toBeUndefined()
    expect(pastePaths([])).toBeUndefined()
  })

  it('refuses a control character instead of altering the path', () => {
    for (const c of ['\n', '\r', '\t', '\0', '\x1b', '\x7f', '\u0085', '\u009b']) {
      expect(pastePaths([`/a/b${c}.png`]), JSON.stringify(c)).toBeUndefined()
    }
    expect(pastePaths(['/a/ok.png', '/a/\x1b[201~\r.png'])).toBeUndefined()
  })

  it('whatever it lets through, the paste itself leaves unchanged', () => {
    for (let code = 0; code <= 0xffff; code++) {
      const text = pastePaths([`/a${String.fromCharCode(code)}b`])
      if (text !== undefined && sanitizePaste(text) !== text) throw new Error(`U+${code.toString(16)} is let through and then changed`)
    }
  })
})
