// Where a function ends, whatever stands at the left edge in its middle, and what is said when that is not sure.
import { describe, expect, it } from 'vitest'
import { endOf } from '../../src/main/board/ends'

const end = (file: string, text: string, at = 1): string => {
  const { to, isSure } = endOf(text.split('\n'), at, file)
  return `${to}${isSure ? '' : ' or not'}`
}

describe('where one ends', () => {
  it('is before the next line that stands as far out', () => {
    expect(end('a.py', 'def a():\n  b()\n\n  c()\n\ndef d():')).toBe('4')
    expect(end('a.py', 'def a(\n    b,\n) -> int:\n    c()\nd = 1')).toBe('4')
    expect(end('a.go', 'func a() {\n\tb()\n}\n\nfunc c() {\n}')).toBe('3')
    expect(end('a.ts', 'function a(\n  b\n): void {\n  c()\n}\nd()')).toBe('5')
    expect(end('a.ts', 'const a = 1\nconst b = 2')).toBe('1')
    expect(end('a.ts', 'const a = (b) =>\n  c(b)\n    .d()\n\nconst e = 2')).toBe('3')
    expect(end('a.ts', '  if (a) {\n    b()\n  } else {\n    c()\n  }\n  d()')).toBe('5')
    expect(end('a.ts', 'interface A {\n  load(): void\n}\nb()', 2)).toBe('2')
    expect(end('a.c', 'void a()\n{\n  b();\n}\nint c;')).toBe('4')
  })

  it.each([
    ['a text over several lines', 'a.py', 'def a(db):\n    sql = """\nSELECT (1\n"""\n    return db.go(sql)\n\ndef b():\n    pass', '5'],
    ['a text in backticks', 'a.ts', 'function a() {\n  const s = `\nSELECT ${b({ c: `}` })} (\n`\n  return s\n}\nb()', '6'],
    ['a raw text', 'a.go', 'func a() {\n\ts := `\n}\n`\n\tb(s)\n}\nvar c = 1', '6'],
    ['a label', 'a.go', 'func a() {\nagain:\n\tif b() {\n\t\tgoto again\n\t}\n}\nvar c = 1', '6'],
    ['a line for the compiler', 'a.c', 'void a() {\n#if X\n  b();\n#endif\n}\nint c;', '5'],
    ['a comment', 'a.py', 'def a():\n    b()\n# why\n    c()\n\n# of the next one\ndef d():\n    pass', '4'],
    ['a comment of several lines', 'a.ts', 'function a() {\n/*\nnot }\n*/\n  b()\n}\n/**\n * Of c.\n */\nfunction c() {}', '6'],
    ['the brace of a signature of two lines', 'a.cs', '    public void A(\n        int b)\n    {\n        C();\n    }\n    int d;', '5'],
    ['a sign in a text, a letter or a pattern', 'a.ts', "function a() {\n  b('}', \"(\", /[/}](\\/|\\{)/)\n  c('it\\'s {')\n}\nd()", '4'],
    ["an apostrophe on a page", 'a.tsx', "function A() {\n  return (\n    <p>\n      Don't {b}\n    </p>\n  )\n}\nd()", '7']
  ])('is not at %s', (_, file, text, to) => expect(end(file, text)).toBe(to))

  it('is not sure in a language that is not known, with brackets that do not add up, or where the first and the last line stand apart', () => {
    expect(end('a.rb', 'def a\n  b\nend\n\ndef c')).toBe('2 or not')
    expect(end('Makefile', 'a: b\n\tc')).toBe('2 or not')
    expect(end('a.ts', 'function a() {\n  b(\n}\nfunction c() {\n}')).toMatch(/ or not$/)
    expect(end('a.c', '#if X\nvoid a(int b) {\n#else\nvoid a() {\n#endif\n  c();\n}\nvoid d() {\n}', 2)).toMatch(/ or not$/)
    expect(end('a.py', 'def a(\n    b\n')).toMatch(/ or not$/)
    expect(end('a.java', '    private Map<String, String>\n        a(int b) {\n        c();\n    }\n    int d;', 2)).toMatch(/ or not$/)
  })
})
