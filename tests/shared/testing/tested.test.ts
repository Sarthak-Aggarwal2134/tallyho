import { describe, expect, it } from 'vitest'
import { readCommand } from '@shared/testing/command'
import { testedIn } from '@shared/testing/tested'

const HEREDOC = "python3 - <<'E'\np = 'shop/a.py'\nopen(p, 'w').write('x')\nE\n"
const names = (text: string): string[] => testedIn(readCommand(text)).map((t) => t.name)
const keys = (text: string): string[] => testedIn(readCommand(text)).map((t) => t.key)
const A = 'pytest tests/unit/test_a.py'

describe('what a line tested, by its short command', () => {
  it.each([
    [`${HEREDOC}.venv/bin/${A} -q 2>&1 | tail -1`, A],
    [`cd /work/shop && /work/shop/.venv/bin/${A} --no-header -rN --tb=short; echo done`, A],
    [`.venv/bin/${A} -vv -s --tb short --durations 5 -p no:cacheprovider --cache-clear > out.txt 2>/dev/null`, A],
    [`PYTHONPATH=. ${A}`, A],
    ['.venv/bin/python -m pytest -q tests/unit/test_a.py', 'python -m pytest tests/unit/test_a.py'],
    ['uv run pytest -q tests', 'uv run pytest tests'],
    ['pytest -k "a and b" -q', 'pytest -k "a and b"'],
    ['npx vitest run --reporter=dot tests/a.test.ts --no-color', 'npx vitest run tests/a.test.ts'],
    ['npx vitest run --reporter dot', 'npx vitest run'],
    ['./node_modules/.bin/jest --silent -t "it\'s one"', 'jest -t "it\'s one"'],
    ['npm test -- --reporter=dot', 'npm test'],
    ['npm run test:unit -- tests/a.test.ts --silent', 'npm run test:unit -- tests/a.test.ts'],
    ['go test -v -count=1 ./...', 'go test ./...'],
    ['cargo test parses -- --nocapture', 'cargo test parses'],
    ['npx tsc --noEmit --pretty false | head', 'npx tsc --noEmit'],
    ['.venv/bin/mypy shop --pretty --cache-dir /tmp/x | tail -3', 'mypy shop'],
    ['npx eslint . --cache --format stylish', 'npx eslint .'],
    ['ruff check . --no-cache --output-format=concise', 'ruff check .'],
    ['npm run build 2>&1 | tail', 'npm run build'],
    ['npm run lint -- "<b>x</b>" &> all.txt', 'npm run lint -- "<b>x</b>"'],
    ['npm test < answers.txt >> out.txt 2> err.txt', 'npm test'],
    ['for i in 1 2 3; do npm test; done', 'npm test'],
    ['bash -c "npm test"', 'npm test'],
    ['(cd web && npm test)', 'npm test'],
    ['OUT=$(npm test 2>&1)', 'npm test'],
    ['echo $(npx vitest run)', 'echo $(npx vitest run)'],
    ['time ./scripts/test.sh 2>&1 | tail', './scripts/test.sh'],
    ['cat notes.md | head; ./scripts/test.sh', './scripts/test.sh'],
    ['npm run everything', 'npm run everything'],
    ['docker compose run app npm test', 'docker compose run app npm test']
  ])('%s', (text, name) => {
    expect(names(text)).toEqual([name])
  })

  // These change which tests run, or how it ends, so they are a part of what it is.
  it.each(['pytest --lf', 'pytest -x', 'pytest -n 4', 'pytest -p shop.plugin', 'pytest -m slow', 'pytest -k quiet', 'go test -count=3 ./...', 'npx vitest run --coverage', 'npx eslint . --quiet', 'npx vitest run --reporter=./own.ts', 'npx jest -t --silent'])('%s stays as it is', (text) => {
    expect(names(text)).toEqual([text])
  })

  it('is the same thing whatever stands around it, and however it was started', () => {
    const same = [A, `.venv/bin/${A} -q | tail -1`, `/work/shop/venv/bin/${A} --no-header`, 'python3 -m pytest tests/unit/test_a.py', '.venv/bin/python -m pytest ./tests/unit/test_a.py', `cat x; ${A} || true`]
    expect(new Set(same.flatMap(keys)).size).toBe(1)
  })
  it('is another thing with another file, another variable or another package', () => {
    const others = [A, 'pytest tests/unit/test_b.py', 'pytest', `TZ=UTC ${A}`, 'pytest tests/unit/test_a.py --lf', 'npm test', 'pnpm test', 'pnpm --filter web test', 'pnpm --filter api test', 'npx vitest run', 'npx vitest run --config vitest.e2e.config.ts', 'npx vitest run --project web', 'pytest -c other.ini']
    expect(new Set(others.flatMap(keys)).size).toBe(others.length)
  })
  it('of several checks in one line each by itself, and none twice', () => {
    expect(names(`npx tsc --noEmit && ${A} -q; pytest tests/unit/test_b.py | tail -1`)).toEqual(['npx tsc --noEmit', A, 'pytest tests/unit/test_b.py'])
    expect(names(`${A}; ${A} -q`)).toEqual([A])
    // One that only may run tests is not passed over beside a check that is known.
    expect(names('npm run lint; ./scripts/test.sh')).toEqual(['npm run lint', './scripts/test.sh'])
    expect(names('npm test; pnpm -r test')).toEqual(['npm test', 'pnpm -r test'])
  })
  it('of a line that the log has cut shows nothing of how that was noted', () => {
    const cut = `… [4000 characters, SHA-256 ${'a1'.repeat(32)}]`
    expect(names(`pytest tests/unit/test_a.py tests/unit/test_b${cut}`)).toEqual(['pytest tests/unit/test_a.py tests/unit/test_b…'])
    expect(names(`pytest tests/unit/test_a.py && python3 - <<'E'${cut}`)).toEqual([A])
  })
  it('is never a wall of text, and has no character that nobody sees', () => {
    const many = `pytest ${Array.from({ length: 40 }, (_, i) => `tests/unit/test_part_${i}.py`).join(' ')}`
    expect(names(many)[0]!.length).toBeLessThanOrEqual(120)
    expect(names(many)[0]).toMatch(/^pytest tests\/unit\/test_part_0\.py .*…$/)
    expect(names('pytest "tests/a\u202e.py"')).toEqual(['pytest tests/a.py'])
  })
})
