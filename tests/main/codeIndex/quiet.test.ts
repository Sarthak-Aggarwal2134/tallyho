// A place that only a comment or a document has says little: the answers of the tool `code` give such places as one number.
import { describe, expect, it } from 'vitest'
import { isQuiet } from '../../../src/main/codeIndex/quiet'

const quiet = (file: string, line: string, isInBlock = false): boolean => isQuiet(file, line, /(?<![\p{L}\p{N}_])load(?![\p{L}\p{N}_])/u, () => isInBlock)

describe('a place in a comment or a document', () => {
  it.each([
    ['README.md', 'Call load to begin.'],
    ['docs/a.txt', 'load'],
    ['a.ts', '  // load first'],
    ['a.ts', 'start() // then load'],
    ['a.ts', '/** Calls load. */'],
    ['a.go', 'x := 1 /* load */'],
    ['a.py', '    # load first'],
    ['ci.yml', 'run: go # load'],
    ['q.sql', 'select 1 -- load'],
    ['a.html', '<!-- load -->']
  ])('%s: %s', (file, line) => expect(quiet(file, line)).toBe(true))

  it('a line inside of a block comment, by its star and what stands above', () => {
    expect(quiet('a.ts', ' * Calls load.', true)).toBe(true)
    expect(quiet('a.ts', '  * load()', false)).toBe(false)
    expect(quiet('a.ts', ' */ load()', true)).toBe(false)
  })

  it.each([
    ['a.ts', 'load() // begins'],
    ['a.ts', 'go(/* now */ load)'],
    ['a.ts', "const url = 'http://host/load'"],
    ['a.ts', "say('// load')"],
    ['a.ts', 'this.#load()'],
    ['a.sh', 'echo ${#load}'],
    ['a.py', 'x = "# load"'],
    ['a.ts', 'const a = /\\/*/.test(load)'],
    ['a.unknown', '// load'],
    ['CMakeLists.txt', 'load()']
  ])('code, %s: %s', (file, line) => expect(quiet(file, line)).toBe(false))
})
