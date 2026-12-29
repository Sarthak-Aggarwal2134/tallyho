// The port of a ticket (docs/specs/2026-12-28-port-and-taking-over-design.md): which number is next, and under which name a session and the
// commands of its repo get it.

/** Steps of ten, so that a server may use the few next to its own. */
export const FIRST_PORT = 41000
const PORT_STEP = 10
export const LAST_PORT = 65520

/** The lowest one that nobody has. `given`: those of all tickets. Undefined when none is left. */
export function nextPort(given: Iterable<number>): number | undefined {
  const steps = new Set([...given].map((p) => Math.floor((p - FIRST_PORT) / PORT_STEP)))
  for (let step = 0; FIRST_PORT + step * PORT_STEP <= LAST_PORT; step++) if (!steps.has(step)) return FIRST_PORT + step * PORT_STEP
  return undefined
}

/** Not `PORT`: tests and tools that a session starts would all take that one. Who wants it writes it into Settings. */
export const DEFAULT_PORT_VARIABLE = 'TD_PORT'

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
/** What the system, a shell, Claude Code, the app or the tools that a session needs go by. In capitals, as some systems do not tell them apart. */
const IN_USE = new Set(
  (
    '_ PATH HOME USER LOGNAME SHELL SHLVL PWD OLDPWD TMPDIR TMP TEMP TERM TERMINFO COLORTERM COLUMNS LINES LANG LANGUAGE TZ IFS ENV CDPATH PS1 PS2 PS4 PROMPT ' +
    'FPATH MANPATH MAILPATH INFOPATH SECONDS RANDOM LINENO REPLY GROUPS OPTARG OPTIND STATUS MAIL ZDOTDIR HISTFILE HISTSIZE HISTCONTROL TMUX ' +
    'EDITOR VISUAL PAGER BROWSER DISPLAY HOST HOSTNAME UID EUID PPID CI DEBUG NO_COLOR FORCE_COLOR CLICOLOR CLICOLOR_FORCE ' +
    'MAKEFLAGS MFLAGS MAKELEVEL MAKE TD_TOKEN CLAUDECODE IS_DEMO HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY ' +
    'API_TIMEOUT_MS VIRTUAL_ENV JAVA_HOME GOPATH GOROOT RUBYOPT RUBYLIB PERL5LIB PERL5OPT'
  ).split(' ')
)
const IN_USE_FROM =
  /^(?:CLAUDE_|ANTHROPIC_|MCP_|NODE_|NPM_|ELECTRON_|GIT_|GH_|GITHUB_|SSH_|LC_|LD_|DYLD_|BASH_|ZSH_|XDG_|XPC_|__CF|TERM_|ITERM_|AWS_|GOOGLE_|VERTEX_|OTEL_|DISABLE_|ENABLE_|MAX_|SLASH_COMMAND_|CCR_|USE_BUILTIN_|PYTHON|SSL_|DOCKER_|HOMEBREW_)/

/** What is wrong with a name for the variable, in words for the user. Undefined when it can be used. */
export function portVariableProblem(name: string): string | undefined {
  if (!NAME.test(name)) return 'Use letters, digits and _ only, not a digit first, and 64 characters at most.'
  const upper = name.toUpperCase()
  if (IN_USE.has(upper) || IN_USE_FROM.test(upper)) return `${name} already has a use of its own. Take another name, such as ${DEFAULT_PORT_VARIABLE}.`
  return undefined
}

/** The one of a repo. A name that cannot be used, whatever wrote it, never reaches an environment. */
export const portVariableOf = (repo: { portVariable?: string } | undefined): string =>
  repo?.portVariable !== undefined && portVariableProblem(repo.portVariable) === undefined ? repo.portVariable : DEFAULT_PORT_VARIABLE

/** A ticket's port under the name that its repo has for it. Without a `value` there is none. */
export interface PortVariable {
  name: string
  value: number | undefined
}
export const portOf = (value: number | undefined, repo: { portVariable?: string } | undefined): PortVariable => ({ name: portVariableOf(repo), value })

/**
 * `env` with the port, and with no other one under its name: neither that of a session which the app itself was started from, nor one of the shell. A
 * name that has a use of its own is left as it is, whoever asks.
 */
export function withPort<T extends Record<string, string | undefined>>(env: T, port: PortVariable | undefined): T {
  const next: Record<string, string | undefined> = { ...env }
  delete next[DEFAULT_PORT_VARIABLE]
  if (port === undefined || portVariableProblem(port.name) !== undefined) return next as T
  // Also without a value: under this name the user reads a ticket's port, and a command that ends what listens there would end another server.
  delete next[port.name]
  if (port.value !== undefined) next[port.name] = String(port.value)
  return next as T
}
