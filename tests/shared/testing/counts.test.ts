import { describe, expect, it } from 'vitest'
import { countWords, OUTPUT_READERS, readCounts, readNeverBegan, readTrouble } from '../../../src/shared/testing/counts'

describe('the numbers of a test runner', () => {
  it.each([
    ['vitest', ' Test Files  1 failed | 11 passed (12)\n      Tests  1 failed | 211 passed | 3 skipped (215)\n   Start at  10:00:00', { passed: 211, failed: 1, skipped: 3, runs: 1 }],
    ['vitest with .only', ' Test Files  1 passed (1)\n      Tests  1 passed | 209 skipped | 2 todo (212)', { passed: 1, failed: 0, skipped: 211, runs: 1 }],
    ['vitest in colour', '\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[32m2 passed\u001b[39m\u001b[22m\u001b[90m (2)\u001b[39m\n\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m20 passed\u001b[39m\u001b[22m\u001b[90m (20)\u001b[39m', { passed: 20, failed: 0, runs: 1 }],
    ['vitest, a file that does not load', ' Test Files  1 failed | 1 passed (2)\n      Tests  4 passed (4)', { passed: 4, failed: 1, runs: 1 }],
    ['vitest, an error outside of a test', ' Test Files  1 passed (1)\n      Tests  4 passed (4)\n     Errors  1 error', { passed: 4, failed: 1, runs: 1 }],
    ['vitest without a test', ' Test Files  1 skipped (1)\n      Tests  2 skipped (2)', { passed: 0, failed: 0, skipped: 2, runs: 1 }],
    ['jest', 'Test Suites: 1 failed, 3 passed, 4 total\nTests:       2 failed, 1 skipped, 30 passed, 33 total\nSnapshots:   0 total', { passed: 30, failed: 2, skipped: 1, runs: 1 }],
    ['pytest', '======= 1 failed, 20 passed, 2 warnings, 1 error in 3.21s =======', { passed: 20, failed: 2, runs: 1 }],
    ['pytest, some left out', '1 passed, 2 skipped, 3 deselected in 0.1s', { passed: 1, failed: 0, skipped: 5, runs: 1 }],
    ['pytest -q', '20 passed in 0.31s', { passed: 20, failed: 0, runs: 1 }],
    ['playwright', '  1 failed\n    [chromium] a.spec.ts\n  2 did not run\n  8 passed (41.2s)', { passed: 8, failed: 3, runs: 1 }],
    ['playwright, some left out', '  4 skipped\n  1 passed (2.0s)', { passed: 1, failed: 0, skipped: 4, runs: 1 }],
    ['go', 'ok  \texample.com/a\t0.31s\nok  \texample.com/b\t(cached)\nok  \texample.com/c\t0.1s [no tests to run]\n?   \texample.com/d\t[no test files]\nFAIL\texample.com/e\t0.2s', { passed: 2, failed: 1, skipped: 1, runs: 1, of: 'packages' }],
    ['cargo', 'test result: ok. 12 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out\ntest result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out', { passed: 15, failed: 0, skipped: 1, runs: 1 }],
    ['node --test', 'ℹ tests 5\nℹ suites 0\nℹ pass 3\nℹ fail 1\nℹ cancelled 1\nℹ skipped 0\nℹ todo 0', { passed: 3, failed: 2, runs: 1 }],
    ['node --test as TAP', '# tests 3\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 1\n# todo 0', { passed: 2, failed: 0, skipped: 1, runs: 1 }],
    ['two runs, the first of which failed', '      Tests  1 failed | 2 passed (3)\n      Tests  5 passed (5)', { passed: 2, failed: 1, runs: 2 }]
  ])('%s', (_name, output, counts) => {
    expect(readCounts(output)).toEqual(counts)
  })

  it.each(['', 'All good', '212 tests collected in 0.30s', 'no tests ran in 0.01s', 'No test files found, exiting with code 0', '12 passing (30ms)', 'I think that 212 passed'])('says nothing of "%s"', (output) => {
    expect(readCounts(output)?.passed ?? 0).toBe(0)
  })

  it('says nothing of a line over 500 characters, and still reads those around it', () => {
    expect(readCounts(`      Tests  1 failed (1)${' '.repeat(500)}\n      Tests  2 passed (2)`)).toEqual({ passed: 2, failed: 0, runs: 1 })
  })

  it('puts them into words', () => {
    expect(countWords({ passed: 211, failed: 1, runs: 1 })).toBe('1 failed, 211 passed')
    expect(countWords({ passed: 1, failed: 0, skipped: 211, runs: 1 })).toBe('1 passed, 211 skipped')
    expect(countWords({ passed: 1, failed: 0, runs: 1, of: 'packages' })).toBe('1 package passed')
  })
})

describe('a command that never began to test', () => {
  it.each([
    ['command', 127, '(eval):1: command not found: pytest'],
    ['command', 126, 'permission denied: ./test.sh'],
    ['command', 1, 'npm error could not determine executable to run'],
    ['script', 1, 'npm error Missing script: "test:unit"\nnpm error\nnpm error To see a list of scripts, run:'],
    ['script', 1, 'npm ERR! Missing script: "test"'],
    ['script', 1, ' ERR_PNPM_NO_SCRIPT  Missing script: test:unit'],
    ['script', 1, 'error Command "test:unit" not found.'],
    ['script', 1, 'error: Script not found "e2e"'],
    ['script', 2, "make: *** No rule to make target 'test'.  Stop."],
    ['module', 1, '/usr/bin/python3: No module named pytest'],
    ['module', 1, "Error: Cannot find module '/work/shop/node_modules/jest/bin/jest.js'\n  code: 'MODULE_NOT_FOUND',\n  requireStack: []"],
    ['tests', 1, '> shop@1.0.0 test\n> echo "Error: no test specified" && exit 1\n\nError: no test specified'],
    ['tests', 1, 'No test files found, exiting with code 1'],
    ['tests', 1, 'No tests found, exiting with code 1'],
    ['tests', 1, 'Error: No tests found'],
    ['tests', 4, 'ERROR: file or directory not found: tests/gone.py\n\nno tests ran in 0.00s'],
    ['option', 1, 'CACError: Unknown option `--foo`'],
    ['option', 4, 'ERROR: usage: pytest [options]\npytest: error: unrecognized arguments: --foo'],
    ['option', 1, '● Unrecognized CLI Parameter:']
  ])('%s: with %i and "%s"', (why, code, text) => {
    expect(readNeverBegan(`Exit code ${code}\n${text}`, code)).toBe(why)
  })
  it.each([
    ['a file that does not load', "FAIL tests/a.test.ts\nError: Cannot find module './gone' imported from tests/a.test.ts\n  code: 'MODULE_NOT_FOUND',\n  requireStack: ["],
    ['a module that a test needs', "ImportError while importing test module 'tests/test_a.py'.\nE   ModuleNotFoundError: No module named 'shop'"],
    ['code that does not compile', 'error[E0425]: cannot find value `x` in this scope\nerror: could not compile `shop` (lib test) due to 1 previous error'],
    ['a config that throws', 'failed to load config from /work/shop/vitest.config.ts\nError: no'],
    ['a syntax error', 'SyntaxError: Unexpected token'],
    ['a test that failed', 'AssertionError: expected 1 to be 2']
  ])('has begun with %s', (_name, text) => {
    expect(readNeverBegan(`Exit code 1\n${text}`, 1)).toBeUndefined()
  })
})

describe('what an output says against an exit code of 0', () => {
  it.each([
    ['eslint', '✖ 3 problems (3 errors, 0 warnings)'],
    ['eslint in colour', '\u001b[31m✖ 13 problems (\u001b[1m10\u001b[22m errors, 3 warnings)\u001b[39m'],
    ['tsc', "src/a.ts(1,1): error TS2322: Type 'x' is not assignable"],
    ['tsc, its sum', 'Found 2 errors in 2 files.'],
    ['make that goes on', 'make: [lint] Error 1 (ignored)'],
    ['a compiler', 'src/main.c:3:1: error: expected expression'],
    ['rust', 'error[E0308]: mismatched types'],
    ['npm', 'npm ERR! code ELIFECYCLE'],
    ['maven', '[ERROR] Failed to execute goal'],
    ['gradle', 'BUILD FAILED in 3s'],
    ['prettier', '[warn] Code style issues found in 2 files. Run Prettier with --write to fix.'],
    ['black', 'would reformat a.py'],
    ['webpack', 'webpack 5.90.0 compiled with 1 error in 300 ms'],
    ['a count behind the word', 'Errors: 3']
  ])('an error: %s', (_name, output) => {
    expect(readTrouble(`first\n${output}\nlast`)).toBe('errors')
  })
  it.each([
    ['make', "make: `build' is up to date."],
    ['make without work', "make: Nothing to be done for 'lint'."],
    ['tsc -b', "Project 'tsconfig.json' is up to date because newest input is older than output"],
    ['a dry run', "A non-dry build would build project 'tsconfig.json'"],
    ['gradle -m', ':compile SKIPPED'],
    ['gradle', '5 actionable tasks: 5 up-to-date'],
    ['lint-staged', '→ No staged files found.'],
    ['ruff', 'warning: No Python files found under the given path(s)'],
    ['biome', 'Checked 0 files in 2ms. No fixes applied.'],
    ['turbo', 'No tasks were executed as part of this run.'],
    ['nx', 'NX   No tasks were run']
  ])('nothing done: %s', (_name, output) => {
    expect(readTrouble(output)).toBe('nothing')
  })
  it.each(['✖ 3 problems (0 errors, 3 warnings)', 'Found 0 warnings and 0 errors.', 'Success: no issues found in 3 source files', 'All checks passed!', 'dist/assets/error-page-1a2b.js  3.10 kB', '✓ 420 modules transformed.', 'Checked 120 files in 30ms. No fixes applied.', '5 actionable tasks: 2 executed, 3 up-to-date', 'webpack 5.90.0 compiled successfully in 300 ms', '✓ built in 1.2s', '0 error(s)', ''])('nothing of "%s"', (output) => {
    expect(readTrouble(output)).toBeUndefined()
  })
  it('that it was cut before it came here', () => {
    expect(readTrouble('<persisted-output>\nOutput too large (31KB). Full output saved to: /tmp/x')).toBe('cut')
    expect(readTrouble('a\n... [120 lines truncated] ...\nb')).toBe('cut')
  })
})

describe('output that is made to be slow to read', () => {
  const LIMIT_MS = 50
  const long = (part: string, chars: number): string => part.repeat(Math.ceil(chars / part.length)).slice(0, chars)
  const PARTS = ['1234 ', '1, ', '1 a, ', '12 passed, ', '12 passed', '1', ' ', '-', '=', '= ', 'a', '\t', '1 error ', '1.', '1,', '1 e', '1 erro', 'error ', 'no ', 'No files ', 'a:1:1: ', 'up to ',  'ok \t', 'Tests ', 'x:1:', '\u001b[', '\u001b[1;', '\u001b[31m', '\u001b', 'python', 'ℹ pass 1', 'npm error ', '"a', '*** ']
  const STARTS = ['', '=== ', '      Tests  ', ' Test Files  ', 'Tests: ', '  1 passed (', 'ok  \t', 'test result: ok. ', '1 passed, ', 'Found ', 'error ']
  // The readers get no line over 500 characters. Here they get one all the same: a pattern that is not linear shows sooner.
  const lines = STARTS.flatMap((start) => PARTS.flatMap((part) => ['', ' in 1s', 'x', '\n'].map((end) => start + long(part, 2000) + end)))

  it.each(Object.entries(OUTPUT_READERS))('%s reads each line at once', (_name, read) => {
    for (const line of lines) {
      // The best of a few: on a busy machine any one of them can be put aside in the middle.
      const took = [1, 2, 3].map(() => {
        const at = performance.now()
        read([line])
        return performance.now() - at
      })
      expect(Math.min(...took), line.slice(0, 40)).toBeLessThan(LIMIT_MS)
    }
  })
  it('a whole output of a megabyte is read in no time that anybody notices', () => {
    for (const part of PARTS) {
      for (const text of [long(part, 1_000_000), long(`${long(part, 499)}\n`, 1_000_000)]) {
        const at = performance.now()
        readCounts(text)
        readTrouble(text)
        readNeverBegan(text, 1)
        // Many readers, each once over all of it.
        expect(performance.now() - at, part).toBeLessThan(1000)
      }
    }
  })
})
