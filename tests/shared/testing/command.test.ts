import { describe, expect, it } from 'vitest'
import { commandText, DOUBT, doubtOf, isCheck, lineToKeep, MEMORY, nameOf, pathsOf, readCommand, scriptOf, type Part } from '../../../src/shared/testing/command'

const kinds = (text: string): string => readCommand(text).parts.map((p) => p.kind).join(' ')

describe('what a command line checks', () => {
  it.each([
    ['npx vitest run --project node', 'test'],
    ['npm test', 'test'],
    ['npm t', 'test'],
    ['npm run test:unit -- --bail', 'test'],
    ['yarn vitest run', 'test'],
    ['pnpm exec jest', 'test'],
    ['./node_modules/.bin/jest src', 'test'],
    ['python -m pytest -q', 'test'],
    ['uv run pytest tests/a_test.py', 'test'],
    ['go test ./...', 'test'],
    ['cargo test --all', 'test'],
    ['make check', 'test'],
    ['npm run lint:test', 'test'],
    ['npm run typecheck', 'types'],
    ['npm run type-check', 'types'],
    ['npx tsc --noEmit -p tsconfig.json', 'types'],
    ['npm run lint', 'lint'],
    ['npx eslint .', 'lint'],
    ['npm run build', 'build'],
    ['make lint -j4', 'lint'],
    ['make -s typecheck', 'types'],
    ['./gradlew check build --no-daemon', 'test'],
    ['npx biome check .', 'lint'],
    ['golangci-lint run ./...', 'lint'],
    ['npx webpack --mode production', 'build'],
    ['npx prettier --check .', 'format'],
    ['NO_COLOR=1 npm run lint 2>&1', 'lint'],
    ['npm run typecheck && npm run lint', 'types lint']
  ])('%s: %s', (text, kind) => {
    expect(kinds(text)).toBe(kind)
    expect(readCommand(text).doubt).toBeUndefined()
  })

  // Each of these ends well without having looked at anything, or is a program that the app does not know.
  it.each(['npx tsc --version', 'npx tsc --showConfig', 'npm run lint --if-present', 'make -n build', 'npx eslint --print-config a.ts', 'npx tsc --build --clean', 'ruff check --exit-zero', 'SKIP=1 npm run lint', './check.sh', 'npm ci', 'npx prettier --write .', 'timeout 60 npm run lint', 'bash -c "npm run lint"', 'echo npm run lint', 'npm run dev', 'npm run build:clean', 'make lint -i', 'make -k lint', 'make build clean', 'make lint STRICT=0', 'make install', 'mvn compile -fn', 'mvn package', './gradlew build -m', './gradlew build -x lint', 'npx tsc -b -d', 'npx tsc --noEmit --noCheck', 'golangci-lint run --issues-exit-code=0', 'golangci-lint linters', 'npx biome rage', 'npx eslint --env-info', 'npx eslint . --fix-dry-run', 'npx webpack serve', 'npx stylelint --allow-empty-input a.css'])('%s is no check', (text) => {
    expect(isCheck(text)).toBe(false)
  })
})

describe('tests that are started by something else, or in another package', () => {
  it.each<[string, Partial<Part>, string[]?]>([
    ['time npm test', { words: ['npm', 'test'] }],
    ['timeout 120 npm test', { words: ['npm', 'test'] }],
    ['timeout -k 5 2m npx jest', { words: ['npx', 'jest'] }],
    ['nice -n 10 npm test', { words: ['npm', 'test'] }],
    ['CI=1 npm test', { words: ['npm', 'test'] }],
    ['TZ=UTC npm test', { words: ['npm', 'test'], env: ['TZ=UTC'] }],
    ['env TZ=UTC timeout 60 npm test', { words: ['npm', 'test'], env: ['TZ=UTC'] }],
    ['npx cross-env TZ=UTC jest', { words: ['jest'], env: ['TZ=UTC'] }],
    ['npx dotenv -- jest', { words: ['jest'] }],
    ['bundle exec rspec', { words: ['rspec'] }],
    ['node --test', { words: ['node', '--test'] }],
    ['bash -c "npm test"', { words: ['npm', 'test'] }],
    ['bash -lc "cd web && npm test"', { words: ['npm', 'test'] }, ['web']],
    // A folder is as if the line had gone there.
    ['npm --prefix web test', { words: ['npm', 'test'] }, ['web']],
    ['npm test --prefix=web', { words: ['npm', 'test'] }, ['web']],
    ['pnpm -C web test', { words: ['pnpm', 'test'] }, ['web']],
    ['yarn --cwd web test', { words: ['yarn', 'test'] }, ['web']],
    ['make -C web test', { words: ['make', 'test'] }, ['web']],
    ['cd apps && npm --prefix web test', { words: ['npm', 'test'] }, ['apps', 'web']],
    // A package is a part of what the command is.
    ['pnpm --filter web test', { words: ['pnpm', 'test'], package: 'web' }],
    ['pnpm --filter=@acme/web run test:unit', { words: ['pnpm', 'run', 'test:unit'], package: '@acme/web' }],
    ['npm -w web test', { words: ['npm', 'test'], package: 'web' }],
    ['npm test --workspace=packages/web -- -t x', { words: ['npm', 'test', '--', '-t', 'x'], package: 'packages/web' }],
    ['yarn workspace web test', { words: ['yarn', 'test'], package: 'web' }]
  ])('%s', (text, part, into = []) => {
    expect(readCommand(text)).toEqual({ into, parts: [{ kind: 'test', ...part }] })
  })
})

describe('what may be a run of tests without being known as one', () => {
  it.each([
    'python manage.py test', 'node scripts/run-tests.js', 'node ./node_modules/jest/bin/jest.js', './scripts/test.sh', 'bash scripts/test.sh', 'sh ./run-tests', './run_e2e', 'npx tsx tests/smoke.ts', 'deno test', 'cargo nextest run', 'npx nx run-many -t test',
    './gradlew connectedAndroidTest', 'bazel test //...', 'docker compose run app npm test', 'docker exec -it web pytest -q', 'kubectl exec pod -- npm test', 'ssh box npm test', 'git bisect run npm test', 'find . -name "*.test.ts" -exec npx jest {} +',
    'ls tests/*.ts | xargs npx jest', 'npm run testUnit', 'python -c "import pytest; pytest.main()"', 'OUT="$(npm test 2>&1)"', 'echo "$(npx vitest run)"', 'npx wdio run', 'just e2e',
    'bash -c "npm test" | tail', 'zsh -lc "cd web; npx vitest run"; echo done', "ssh box 'cd web && pytest -q'"
  ])('%s', (text) => {
    const { parts, mayTest, doubt } = readCommand(text)
    expect(mayTest === true || (parts.some((p) => p.kind === 'test') && doubt !== undefined), JSON.stringify(readCommand(text))).toBe(true)
    // By itself it can say nothing.
    if (mayTest) expect(isCheck(text)).toBe(false)
  })
  it.each([
    'git add tests/a.test.ts', 'git commit -m "add tests"', 'git checkout -b fix/tests', 'cat tests/a.test.ts', 'ls tests', 'grep -rn "test(" src', 'rg vitest', 'rm -rf test-results', 'mkdir -p tests/unit', 'cp a.test.ts b.test.ts', 'test -f package.json', '[ -d tests ]', 'which pytest',
    'npm install --save-dev jest', 'npm ci', 'pnpm add -D vitest', 'pip install pytest', 'uv add pytest', 'cargo add test-case', 'npm view jest version', 'npx prettier --write tests/a.test.ts', 'npx eslint tests', 'npx tsc -p tests/tsconfig.json', 'pkill -f vitest', 'docker compose up -d test-db',
    'docker run -d --name test-db postgres:16', 'createdb shop_test', 'psql shop_test', 'echo "running tests"', 'curl localhost:3000/test', 'gh issue list --label tests', 'npx vitest --version', 'npx jest --listTests', 'pytest --collect-only', 'npx playwright install', 'npx playwright show-report',
    'node scripts/build.js --out tests/fixtures', 'python3 scripts/seed.py tests/fixtures/a.json', 'npm run dev', 'cat > notes.md <<EOF\nnpm test\nEOF', "python3 - <<'EOF'\np = 'tests/a.test.ts'\nopen(p).read()\nEOF", 'say "the tests are done"', 'sed -i s/a/b/ tests/a.test.ts', 'osascript -e "test"'
  ])('%s is none', (text) => {
    expect(readCommand(text).mayTest, JSON.stringify(readCommand(text))).toBeUndefined()
    expect(readCommand(text).parts.some((p) => p.kind === 'test')).toBe(false)
  })
})

describe('a line whose end says nothing about its checks', () => {
  it.each([
    ['npm test | tail -5', DOUBT.pipe],
    ['npm test 2>&1 | grep -v ok', DOUBT.pipe],
    ['npm test |& cat', DOUBT.pipe],
    ['set -o pipefail; npm test | tail', DOUBT.joined],
    ['npm test || true', DOUBT.joined],
    ['npm test; echo done', DOUBT.joined],
    ['npm test\necho done', DOUBT.joined],
    ['npm test &', DOUBT.background],
    ['npm test > out.txt', DOUBT.toFile],
    ['(npm test)', DOUBT.shell],
    ['! npm test', DOUBT.shell],
    ['npm test -- $FILES', DOUBT.shell],
    ['npm test -- "$(cat files)"', DOUBT.shell],
    ['npm test -- `cat files`', DOUBT.shell],
    ['if npm test', DOUBT.shell],
    ['for i in 1 2 3; do npm test; done', DOUBT.joined],
    ['OUT=$(npm test)', DOUBT.shell],
    ['bash -c "npm test; echo done"', DOUBT.joined],
    ['bash -c "npm test $FILES"', DOUBT.shell],
    ["npm test -- 'open", DOUBT.shell],
    ['git stash && npm test && git stash pop', DOUBT.mixed],
    ['npm ci && npm test', DOUBT.mixed],
    ['npm test && npm run e2e', DOUBT.several],
    ['npm test -- /elsewhere/a.test.ts', DOUBT.elsewhere],
    ['npx vitest run --root=../other', DOUBT.elsewhere],
    ['make -C ~/other test', DOUBT.elsewhere],
    ['npx vitest run -C/other', DOUBT.elsewhere],
    ['npx eslint -c../other/eslint.config.js .', DOUBT.elsewhere],
    ['npm test --workspaces', DOUBT.elsewhere],
    ['npm test -w a -w b', DOUBT.elsewhere],
    ['pnpm -r test', DOUBT.elsewhere],
    ['npm --prefix a test && npm --prefix b test', DOUBT.elsewhere],
    ["pnpm --filter './packages/**' test", DOUBT.elsewhere],
    ['pnpm --filter web... test', DOUBT.elsewhere],
    ['npm --prefix ../other test', DOUBT.elsewhere],
    ['CONFIG=/elsewhere/x npm test', DOUBT.elsewhere],
    ['npm run lint -w packages/a', DOUBT.elsewhere],
    ['yarn lint --cwd packages/a', DOUBT.elsewhere],
    ['npm test && cd ../other && npm test', DOUBT.elsewhere],
    [`npm test ${'x'.repeat(40)}… [4000 characters, SHA-256 ${'a1'.repeat(32)}]`, DOUBT.long]
  ])('%s', (text, doubt) => {
    expect(readCommand(text).doubt).toBe(doubt)
  })

  it('keeps a quoted sign for what it is, and says where the line goes first', () => {
    const line = readCommand(`cd packages/a && npx vitest run -t 'a | b; c' "x && y"`)
    expect(line).toEqual({ into: ['packages/a'], parts: [{ words: ['npx', 'vitest', 'run', '-t', 'a | b; c', 'x && y'], kind: 'test' }] })
  })

  it('names what no plan has a name for', () => {
    expect(nameOf(readCommand('npm run typecheck && npm run lint').parts)).toBe('Types, Lint')
  })
})

describe('why nobody knows how one check in a line ended', () => {
  const HEREDOC = "python3 - <<'E'\np = 'shop/a.py'\nopen(p, 'w').write('x')\nE\n"
  const why = (text: string, kind = 'test'): string | undefined => {
    const line = readCommand(text)
    return doubtOf(line, line.parts.find((p) => p.kind === kind)!)
  }
  it.each([
    ['npm test | tail -5', 'How it ended was hidden by "| tail".'],
    ['npm test 2>&1 |& grep -v ok | head', 'How it ended was hidden by "| grep".'],
    ['npm test || true', 'How it ended was hidden by "|| true".'],
    ['npm test; echo done', 'How it ended was hidden by "; echo".'],
    ['npm test\necho done', 'How it ended was hidden by "; echo".'],
    // The line that it stands in is a long one, and only what stands behind the test hides its end.
    [`${HEREDOC}.venv/bin/pytest tests/a_test.py -q 2>&1 | tail -1`, 'How it ended was hidden by "| tail".'],
    // Nothing hides that. What came before it could have changed the code after the look.
    [`${HEREDOC}.venv/bin/pytest tests/a_test.py`, DOUBT.mixed],
    ['cat notes | wc -l; npm test', DOUBT.mixed],
    ['npm test > out.txt', DOUBT.toFile],
    ['npm test < answers.txt', DOUBT.shell],
    ['npm test -- $FILES', DOUBT.shell],
    ['npm test &', DOUBT.background],
    ['for i in 1 2 3; do npm test; done', DOUBT.joined],
    // Of two, nobody can say whose the numbers are. That says more than the pipe.
    ['pytest tests/a_test.py; pytest tests/b_test.py | tail -1', DOUBT.several],
    ['cd ../other && npm test | tail', 'How it ended was hidden by "| tail".'],
    ['npm test -- /elsewhere/a.test.ts', DOUBT.elsewhere],
    ['npm test', undefined]
  ])('%s', (text, reason) => {
    expect(why(text)).toBe(reason)
    // It is told in other words, and is as much of a doubt as before.
    expect(reason === undefined).toBe(readCommand(text).doubt === undefined)
  })
  it('is said of each check by itself', () => {
    const text = 'npx tsc --noEmit | tail -3; npm test'
    expect([why(text, 'types'), why(text)]).toEqual(['How it ended was hidden by "| tail".', DOUBT.mixed])
    // The pipe is only behind the tests.
    expect(why('npx tsc --noEmit && npx vitest run | tail -3', 'types')).toBe(DOUBT.joined)
  })
})

describe('where each check of a line runs', () => {
  /** From where the line begins; `?`: nobody can tell. */
  const places = (text: string): string[] => {
    const { parts, into } = readCommand(text)
    return parts.filter((p) => p.kind === 'test').map((p) => (p.into === null ? '?' : [...into, ...(p.into ?? [])].join('/') || '.'))
  }
  it.each<[string, string[]]>([
    ['npm test', ['.']],
    ['cd web && npm test', ['web']],
    ['cd apps && cd web && npm test | tail', ['apps/web']],
    ['npm --prefix web test', ['web']],
    ['npm --prefix web test 2>&1 | tail -5', ['web']],
    ['make -C web test | tail -5', ['web']],
    ['pnpm -C web test; npm test', ['web', '.']],
    ['cd apps && npm --prefix web test | tail', ['apps/web']],
    ['npm --prefix a test && npm --prefix b test', ['a', 'b']],
    ['source .env && cd web && npx vitest run', ['web']],
    ['. .venv/bin/activate; cd web; pytest', ['web']],
    ['npx vitest run && cd web && npx vitest run', ['.', 'web']],
    ['npx vitest run; cd web; npx vitest run; cd ..; npx jest', ['.', 'web', 'web/..']],
    ['(cd web && npm test)', ['web']],
    ['( cd web && npm test ) | tail -3', ['web']],
    ['(cd a && npm test); (cd b && npm test); npx jest', ['a', 'b', '.']],
    ['{ cd web; npm test; } 2>&1 | tail', ['web']],
    ['OUT=$(cd web && npm test)', ['web']],
    ['cd web || exit 1; npm test', ['web']],
    ['cd web && npm test; cd - && npx jest', ['web', 'web/..']],
    ['pushd web && npm test; popd; npx jest', ['web', '.']],
    ['popd; npm test', ['?']],
    ['pushd web; npm test; popd; npx jest', ['web', '.']],
    ['npm test; cd /work/other && npx jest', ['.', '/work/other']],
    // Only a shell can say, or nobody.
    ['cd "$DIR" && npm test', ['?']],
    ['cd $(git rev-parse --show-toplevel) && npm test', ['?']],
    ['cd packages/* && npm test', ['?']],
    ['cd && npm test', ['?']],
    ['[ -d web ] && cd web; npm test', ['?']],
    ['cd web || cd app; npm test', ['?']],
    ['if [ -d web ]; then cd web; fi; npm test', ['?']],
    ['for d in a b; do cd $d; npm test; cd ..; done', ['?']],
    ['for d in a b; do npm test; cd ..; done', ['?']],
    ['go() { cd web; }; go; npm test', ['?']],
    ['eval "cd web"; npm test', ['?']],
    ['npm test -w a -w b', ['?']],
    ['npm test; npm test -w a -w b', ['.', '?']]
  ])('%s', (text, where) => {
    expect(places(text)).toEqual(where)
    // Whoever is not where the line begins ends behind a doubt, or it could pass for a run there.
    const { parts, doubt } = readCommand(text)
    if (parts.some((p) => p.into !== undefined)) expect(doubt).toBeDefined()
  })
  it.each(['OUT="$(cd web && npm test)"', 'echo $(cd web && npm test)', "ssh box 'cd web && npm test'", 'docker exec c sh -c "cd web && npm test" | tail'])('nobody can tell of a test inside a word: %s', (text) => {
    const { parts, mayTest } = readCommand(text)
    expect(mayTest).toBe(true)
    expect(parts.some((p) => p.into === null)).toBe(true)
  })
})

describe('the text of a command, as it is shown and copied', () => {
  it('has its own line breaks and blanks, and a sign for what nobody would see', () => {
    expect(commandText('python3 - <<E\r\n    x = 1\n\ty\nE')).toEqual({ text: 'python3 - <<E\n    x = 1\n\ty\nE' })
    expect(commandText('npm test \u202e# x').text).toBe('npm test \u27E8U+202E\u27E9# x')
  })
  it('says when the log has only its beginning, and shows nothing of how that was noted', () => {
    expect(commandText(`npm test… [4000 characters, SHA-256 ${'a1'.repeat(32)}]`)).toEqual({ text: 'npm test…', isCut: true })
  })
})

describe('the memory of lines that were read', () => {
  it('has room for the commands of a long session, and never grows beyond it', () => {
    const lines = Array.from({ length: MEMORY.most + 500 }, (_, i) => `npx vitest run tests/a${i}.test.ts`)
    const first = lines.slice(0, MEMORY.most - 100).map((l) => readCommand(l))
    // The same object: it was not read again.
    expect(lines.slice(0, MEMORY.most - 100).every((l, i) => readCommand(l) === first[i])).toBe(true)
    for (const l of lines) readCommand(l)
    expect(MEMORY.size()).toBeLessThanOrEqual(MEMORY.most)
    // Only the oldest have gone.
    expect(readCommand(lines[600]!)).toBe(first[600])
    expect(MEMORY.most).toBeGreaterThanOrEqual(4000)
  })
  it('keeps no line that is longer than what the log keeps', () => {
    const before = MEMORY.size()
    readCommand(`npm test ${'x'.repeat(5000)}`)
    expect(MEMORY.size()).toBe(before)
  })
})

describe('a line that is made to be slow to read', () => {
  const PARTS = ['a', ' ', "'", '"', '\\', '`', '$(', ';', '\n', '&& ', '| ', '../', '=/', '-', '1 ', 'A=1 ', '… [1', '2>&1 ', 'cd a && ', 'npm run a && ', 'cat <<EOF\n', '((', 'time ', 'npm --prefix a ', 'bash -c "', '`npm ']
  it.each([2000, 900_000])('of %i characters is read at once', (chars) => {
    for (const start of ['', 'npm test ', "npm test '"]) {
      for (const part of PARTS) {
        const text = (start + part.repeat(Math.ceil(chars / part.length))).slice(0, chars)
        // The best of a few: on a busy machine any one of them can be put aside in the middle. The memory must not answer.
        const took = [1, 2, 3].map((n) => {
          const fresh = text.slice(0, -1) + n
          const at = performance.now()
          readCommand(fresh)
          isCheck(fresh)
          return performance.now() - at
        })
        expect(Math.min(...took), start + part).toBeLessThan(50)
      }
    }
  })
  it('also with a file in it that is written on the way, or one that never ends', () => {
    for (const text of [`python3 - <<'E'\n${'x = "sh <<E"\n'.repeat(80_000)}E\npytest -q`, `cat <<E ${'sh << '.repeat(150_000)}`, `cat <<E\n${'y'.repeat(900_000)}`, `${'cat <<E\nx\nE\n'.repeat(9000)}`, `cat <<E\n${'z\n'.repeat(45_000)}`]) {
      const took = [1, 2, 3].map(() => {
        const at = performance.now()
        readCommand(text)
        return performance.now() - at
      })
      expect(Math.min(...took), text.slice(0, 30)).toBeLessThan(50)
    }
  })
  it('is measured without what it only hands to a program, up to a bound', () => {
    const long = (lines: number): string => `python3 - <<'E'\n${'x = 1\n'.repeat(lines)}E\npytest tests/a.py -q | tail -1`
    expect(readCommand(long(1000))).toEqual(readCommand("python3 - <<'E'\nE\npytest tests/a.py -q | tail -1"))
    expect(isCheck(long(1000))).toBe(true)
    expect(lineToKeep(long(1000))).toBe("python3 - <<'E'\nE\npytest tests/a.py -q | tail -1")
    // What a shell is handed are commands, and are read as such.
    expect(lineToKeep(`bash <<'E'\n${'npm test\n'.repeat(1000)}E`)).toBeUndefined()
    for (const text of ['npm test', long(10), long(1_000_000), `npm test ${'x'.repeat(5000)}`]) expect(lineToKeep(text)).toBeUndefined()
  })
  it('only at its beginning when it is longer than what the log keeps', () => {
    expect(readCommand(`npm test && echo ${'x'.repeat(3000)}`)).toMatchObject({ doubt: DOUBT.long, parts: [{ kind: 'test' }, { kind: 'other' }] })
  })
})

describe('what else a command says of itself', () => {
  it.each([
    ['npm run lint', 'lint'],
    ['npm t', 'test'],
    ['npm test -- a.test.ts', 'test'],
    ['pnpm typecheck', 'typecheck'],
    ['yarn run build', 'build'],
    ['bun run lint', 'lint'],
    ['bun test', undefined],
    ['npx eslint .', undefined],
    ['pnpm exec eslint .', undefined]
  ])('the script of package.json that "%s" runs', (text, name) => {
    expect(scriptOf(readCommand(text).parts[0]!)?.name).toBe(name)
  })
  it('a name that is also a program can be either', () => {
    expect(scriptOf(readCommand('pnpm eslint .').parts[0]!)).toEqual({ name: 'eslint', mayBeProgram: true })
  })
  it.each([
    ['npx vitest run', []],
    ['npx vitest run tmp/clone/a.test.ts', ['tmp/clone/a.test.ts']],
    ['npx vitest run --root tmp/clone', ['tmp/clone']],
    ['npx vitest run --dir=tmp/clone', ['tmp/clone']],
    ['npx vitest run --coverage tmp/clone', ['tmp/clone']],
    ['npx eslint tmp', ['tmp']],
    ['npx eslint -ctmp/eslint.config.js .', ['tmp/eslint.config.js', '.']],
    ['npm test -- tmp/a.test.ts', ['tmp/a.test.ts']],
    ['npm run build', []],
    ['npx vite build', []],
    ['go test ./tmp/...', ['./tmp/...']],
    ['make build', []],
    ['npx tsc --outDir dist -p tmp/tsconfig.json', ['tmp/tsconfig.json']],
    ['npx esbuild src/a.ts --outfile=dist/a.js', ['src/a.ts']],
    ['npx playwright test tmp/a.spec.ts:12', ['tmp/a.spec.ts:12', 'tmp/a.spec.ts', '12']]
  ])('the places that "%s" may name', (text, paths) => {
    expect(pathsOf(readCommand(text).parts[0]!)).toEqual(paths)
  })
})
