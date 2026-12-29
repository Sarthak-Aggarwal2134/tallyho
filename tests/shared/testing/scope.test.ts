import { describe, expect, it } from 'vitest'
import { readCommand } from '@shared/testing/command'
import { isWithin, Passes, scopeOf, type Scope } from '@shared/testing/scope'

const scope = (text: string, runs?: string): Scope => scopeOf(readCommand(text).parts.find((p) => p.kind === 'test')!, runs)

describe('a pass takes back what failed before it', () => {
  it.each([
    ['npx vitest run tests/a.test.ts', 'npx vitest run'],
    ['npx vitest run tests/a.test.ts', 'npx vitest run tests'],
    ['npx vitest run tests/a.test.ts', 'npx vitest run tests/b.test.ts ./tests/a.test.ts'],
    ['npx vitest run --project node tests/a.test.ts', 'npx vitest run'],
    ['npx vitest run --project=node', 'npx vitest run --project node --project web'],
    ['npx vitest run tests/a.test.ts -t "adds two"', 'npx vitest run tests/a.test.ts'],
    ['npx vitest run --reporter=verbose tests/a.test.ts', 'npx vitest run --reporter dot'],
    ['npx vitest run | tail -5', 'npx vitest run'],
    ['./node_modules/.bin/jest src/a.test.js', 'npx jest'],
    ['npx jest --runInBand src/a.test.js', 'npx jest --runInBand'],
    ['pytest tests/test_a.py::test_x -v', 'python3 -m pytest tests/test_a.py'],
    ['pytest -k slow', 'pytest .'],
    ['npx playwright test login.spec.ts:12 --project=chromium', 'npx playwright test'],
    ['go test ./pkg/a -run TestX', 'go test ./...'],
    ['go test ./pkg/a/b', 'go test ./pkg/...'],
    ['go test', 'go test ./...'],
    ['cargo test parses', 'cargo test'],
    ['npm test -- tests/a.test.ts', 'npm test'],
    ['npm run test -- -t x', 'npm t'],
    ['TZ=UTC npm test -- tests/a.test.ts', 'TZ=UTC npm test'],
    ['pnpm --filter web test -- tests/a.test.ts', 'pnpm --filter web test']
  ])('%s by %s', (inner, outer) => {
    expect(isWithin(scope(inner), scope(outer))).toBe(true)
    expect(isWithin(scope(outer), scope(inner))).toBe(inner === outer || inner.includes('| tail'))
  })

  it.each([
    // Fewer words, and not fewer tests.
    ['npx jest --config jest.e2e.config.js', 'npx jest'],
    ['npx vitest run --config vitest.e2e.config.ts', 'npx vitest run'],
    ['npx playwright test --config=e2e.config.ts', 'npx playwright test'],
    ['go test ./...', 'go test'],
    ['go test ./pkg/a/b', 'go test ./pkg/a'],
    ['cargo test --workspace', 'cargo test'],
    ['pytest --runslow', 'pytest'],
    ['pytest -m slow', 'pytest'],
    ['npx vitest run tests/a.test.ts tests/b.test.ts', 'npx vitest run tests/a.test.ts'],
    ['npx vitest run --project node --project web', 'npx vitest run --project node'],
    ['npx vitest run tests/ab.test.ts', 'npx vitest run tests/a'],
    // Other tests, or the same under other conditions.
    ['npx vitest run tests/a.test.ts', 'npm test'],
    ['npm run test:unit', 'npm test'],
    ['TZ=UTC npm test', 'npm test'],
    ['npm test', 'TZ=UTC npm test'],
    ['pnpm --filter web test', 'pnpm test'],
    ['pnpm --filter web test', 'pnpm --filter api test'],
    ['npx jest', 'npx vitest run'],
    ['make test', 'make check']
  ])('but not %s by %s', (inner, outer) => {
    expect(isWithin(scope(inner), scope(outer))).toBe(false)
  })

  it('of a script by what it comes down to, where main could follow it', () => {
    expect(isWithin(scope('npx vitest run tests/a.test.ts'), scope('npm test', 'vitest run'))).toBe(true)
    expect(isWithin(scope('npm test -- tests/a.test.ts', 'vitest run'), scope('npx vitest run'))).toBe(true)
    expect(isWithin(scope('npx vitest run tests/a.test.ts'), scope('npm test', 'vitest run --project node'))).toBe(false)
    expect(isWithin(scope('npx vitest run'), scope('TZ=UTC npm test', 'vitest run'))).toBe(false)
  })

  it('when it came later, and ran no fewer tests', () => {
    const passes = new Passes()
    passes.add('', scope('npx vitest run'), 10, 90)
    const file = scope('npx vitest run tests/a.test.ts')
    expect(passes.covers('', file, 5, 4)).toBe(true)
    expect(passes.covers('', file, 5)).toBe(true)
    expect(passes.covers('', file, 10, 4)).toBe(false)
    expect(passes.covers('', file, 5, 200)).toBe(false)
    expect(passes.covers('web', file, 5, 4)).toBe(false)
    // The very same command has lost some of its tests.
    expect(passes.covers('', scope('npx vitest run'), 5, 200)).toBe(true)
    expect(passes.hasPartOf('', scope('npx vitest run'))).toBe(true)
    expect(passes.hasPartOf('', file)).toBe(false)
    passes.add('', scope('npx vitest run tests/x/c.test.ts'), 12, 1)
    expect(passes.hasPartOf('', scope('npx vitest run tests/x'))).toBe(true)
    expect(passes.hasPartOf('', scope('npx vitest run tests/y'))).toBe(false)
  })
})
