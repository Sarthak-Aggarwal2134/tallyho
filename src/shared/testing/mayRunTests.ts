// Whether a command that the app does not know as a test may be one all the same. What is taken for one is "Cannot tell", never green and never red: so it
// is decided widely, but by the place of a word. A file with "test" in its name that is shown, moved or committed is no run of it.

/** Programs that run no tests, whatever stands behind them. Those that can start another program are asked for that one below. */
const NEVER = new Set(
  (
    'git gh hub cat bat ls ll la tree find fd grep egrep fgrep rg ag ack sed awk gawk head tail less more wc sort uniq cut tr tee nl comm cmp diff patch jq yq xxd od strings file stat touch mkdir rmdir rm cp mv ln chmod chown du df tar zip unzip gzip gunzip ' +
    'echo printf test [ [[ true false : cd pushd popd pwd export unset set source . alias unalias type which whereis hash read wait jobs fg bg trap ulimit umask shift return exit break continue for case esac done fi in local declare typeset let function sleep date whoami id uname hostname printenv history man open code vim vi nano emacs pbcopy pbpaste say osascript ps top pgrep pkill kill killall lsof netstat curl wget http ping dig nslookup basename dirname realpath readlink mktemp md5 md5sum shasum sha256sum base64 seq yes ' +
    'sqlite3 psql mysql mongosh redis-cli createdb dropdb pg_dump brew apt apt-get yum apk pip pip3 pipx gem conda nvm volta asdf prettier eslint oxlint stylelint biome tsc vue-tsc mypy pyright black ruff isort flake8 pylint shellcheck rustfmt gofmt claude graphify'
  ).split(' ')
)
/** Behind a program that installs or lists things, the names of test programs are names of packages. */
const HANDLES_PACKAGES = new Set(['npm', 'pnpm', 'yarn', 'bun', 'uv', 'poetry', 'pipenv', 'cargo', 'go', 'composer', 'dotnet', 'bundle', 'deno'])
const STARTS_SOMETHING = new Set(['run', 'exec', 'dlx', 'x', 'task', 'workspaces', 'foreach', 'run-script'])
/** They run something in a box, and before that they have names of their own for it. */
const BOXES = new Set(['docker', 'podman', 'docker-compose', 'kubectl'])
const IN_A_BOX = /^(?:npm|pnpm|yarn|bun|npx|make|go|cargo|node|python[\d.]*|bundle|uv|poetry|jest|vitest|pytest|rspec|mocha|phpunit|playwright|cypress|(?:ba|z)?sh)$/

const WORDS = new Set(['test', 'tests', 'testing', 'spec', 'specs', 'e2e', 'jest', 'vitest', 'pytest', 'rspec', 'playwright', 'cypress', 'mocha', 'ava', 'tox', 'nox', 'nose', 'nosetests', 'nextest', 'unittest', 'phpunit', 'karma', 'jasmine', 'junit', 'cucumber', 'behave', 'ctest', 'testcafe', 'wdio', 'detox', 'maestro', 'tap'])
const saysTest = (word: string): boolean =>
  word
    .slice(0, 200)
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((w) => WORDS.has(w))
/** A word that names what is to be done, and no file and no text. */
const isName = (word: string): boolean => !/[\s/]/.test(word) && !/\.\w{1,5}$/.test(word)

const INTERPRETERS = /^(?:node|tsx|ts-node|deno|bun|ruby|perl|php|(?:ba|z|k)?sh|fish|python[\d.]*)$/
/** Code on the command line that starts tests by itself. */
const CODE_RUNS = /(?:subprocess|os\.system|exec(?:File)?(?:Sync)?|spawn(?:Sync)?|Popen|check_(?:call|output)|system)\b[^]{0,200}?\b(?:tests?|jest|vitest|pytest|playwright|rspec)\b|\b(?:pytest|unittest)\.main\b/
/** A shell inside of a word. */
const RUNS = '(?:(?:npm|pnpm|yarn|bun|npx|make|go|cargo|node|python3?)\\b[^)`]{0,200}?\\b(?:tests?|jest|vitest|pytest|playwright)|pytest|jest|vitest|rspec)\\b'
const SHELL_RUNS = new RegExp(`(?:\\$\\(|\`)[^)\`]{0,200}?\\b${RUNS}`)
/** A line that a shell or another computer is handed: the same where a command begins. */
const LINE_RUNS = new RegExp(`(?:^|[\\s;&|(])${RUNS}`)
const SHELLS = /^(?:ba|z|k)?sh$/

/** Of the words of one command, without what only starts it. `programOf` leaves out the way in which a package manager starts a program. */
export function mayRunTests(all: string[], programOf: (words: string[]) => string[], depth = 0): boolean {
  if (all.some((w) => SHELL_RUNS.test(w.slice(0, 2000)))) return true
  const words = programOf(all)
  const [first = '', ...rest] = words
  const program = first.replace(/^.*\//, '')
  if (program === '' || depth > 3) return false
  if ((SHELLS.test(program) && /^-[a-z]*c$/.test(rest.find((w) => w.startsWith('-') && w.includes('c')) ?? '')) || program === 'ssh') if (rest.some((w) => /\s/.test(w) && LINE_RUNS.test(w.slice(0, 2000)))) return true
  const again = (from: number): boolean => from > 0 && mayRunTests(words.slice(from), programOf, depth + 1)
  if (program === 'xargs' || program === 'watch' || program === 'sudo' || program === 'ssh') return again(words.findIndex((w, i) => i > 0 && !w.startsWith('-')))
  if (program === 'find' || program === 'fd') return again(words.findIndex((w) => /^-(?:exec|execdir|ok|okdir|x|X)$/.test(w)) + 1)
  if (program === 'git') return ['bisect', 'rebase', 'submodule'].includes(rest[0] ?? '') && words.slice(2).some(saysTest)
  if (NEVER.has(program)) return false
  if (BOXES.has(program)) return again(words.findIndex((w, i) => i > 0 && IN_A_BOX.test(w)))
  const [what = ''] = rest
  if (HANDLES_PACKAGES.has(program) && !what.startsWith('-') && !STARTS_SOMETHING.has(what) && !saysTest(what)) return false
  if (INTERPRETERS.test(program)) {
    const code = rest.findIndex((w) => /^-[a-z]*[cep]$|^--(?:eval|print)$/.test(w))
    if (code !== -1) return CODE_RUNS.test((rest[code + 1] ?? '').slice(0, 2000))
    const script = rest.findIndex((w) => !w.startsWith('-'))
    return rest.some((w, i) => (i <= script || isName(w)) && saysTest(w))
  }
  return saysTest(program) || rest.some((w) => isName(w) && saysTest(w))
}
