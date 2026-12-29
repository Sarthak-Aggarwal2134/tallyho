import { useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { SETUP_COMMANDS, type SetupCheck as Check, type SetupCommand } from '@shared/setupCheck'
import { getApi } from '../api'
import { openSettingsField } from '../settings/SettingsBar'
import { noRepeat } from '../terminal/presses'
import { isReady, lookAtSetup, useSetup } from './setupStore'

/** The sign says the same as the words behind it, and no more. */
const SIGNS = { there: '✓', missing: '✗', open: '–' } as const

interface Line {
  is: keyof typeof SIGNS
  name: string
  how: string
  /** The one step that helps, by a command of the user's own. */
  command?: { name: SetupCommand; label: string }
  help?: string
  /** Claude Code can stand where the app does not look. */
  canBeElsewhere?: true
}

const UNKNOWN = { is: 'open', how: 'could not be checked', help: 'You can go on all the same.' } as const

function linesOf({ isMac, git, claude, signedIn }: Check): Line[] {
  const paste = `Paste it in ${isMac ? 'Terminal' : 'a terminal'}.`
  const ofGit: Omit<Line, 'name'> =
    git === 'found'
      ? { is: 'there', how: 'found' }
      : git === 'unknown'
        ? UNKNOWN
        : isMac
          ? { is: 'missing', how: 'not installed', command: { name: 'git', label: 'Copy install command' }, help: `${paste} Apple's own installer opens.` }
          : { is: 'missing', how: 'not installed', help: "Install git with your system's package manager." }
  const ofClaude: Omit<Line, 'name'> =
    claude.is === 'found'
      ? { is: 'there', how: `found, version ${claude.version}` }
      : claude.is === 'old'
        ? { is: 'missing', how: `too old (${claude.version})`, command: { name: 'update', label: 'Copy update command' }, help: `The app needs ${claude.needs} or newer. ${paste}`, canBeElsewhere: true }
        : claude.is === 'unreadable'
          ? { is: 'missing', how: 'found, but it does not say its version', help: 'Check again in a moment.', canBeElsewhere: true }
          : { is: 'missing', how: 'not installed', command: { name: 'install', label: 'Copy install command' }, help: paste, canBeElsewhere: true }
  const ofSignIn: Omit<Line, 'name'> =
    signedIn === 'yes'
      ? { is: 'there', how: 'yes' }
      : signedIn === 'no'
        ? { is: 'missing', how: 'not yet', command: { name: 'signIn', label: 'Copy sign-in command' }, help: `${paste} With an API key or another provider you need not sign in.` }
        : signedIn === 'unknown'
          ? UNKNOWN
          : { is: 'open', how: claude.is === 'missing' ? 'checked once Claude Code is there' : claude.is === 'old' ? 'checked once Claude Code is new enough' : 'checked once Claude Code says its version' }
  return [
    { name: 'Git', ...ofGit },
    { name: 'Claude Code', ...ofClaude },
    { name: 'Signed in', ...ofSignIn }
  ]
}

type Said = { text: string; hasFailed?: true } | null

/**
 * Git, Claude Code and the sign-in: whether they are there, and for what is missing the command to copy. The app runs none of them. One
 * quiet line when all is well. On the welcome, and in Settings under About.
 */
export function SetupCheck(): JSX.Element {
  const { check, isLooking, hasFailed } = useSetup()
  const [said, setSaid] = useState<Said>(null)
  const ready = useRef<HTMLParagraphElement>(null)
  /** "Check again" was pressed here, and its button goes when all of it is there. */
  const wasPressed = useRef(false)
  const isAll = check !== null && isReady(check)
  useLayoutEffect(() => {
    if (isAll && wasPressed.current && document.activeElement === document.body) ready.current?.focus({ preventScroll: true })
  }, [isAll])

  const copy = async (command: SetupCommand): Promise<void> => {
    try {
      await getApi().setup.copy(command)
      setSaid({ text: `Copied. Paste it in ${check?.isMac ? 'Terminal' : 'a terminal'}, then come back.` })
    } catch {
      setSaid({ text: 'It could not be copied. Mark the command and copy it yourself.', hasFailed: true })
    }
  }
  const checkAgain = async (): Promise<void> => {
    if (isLooking) return
    wasPressed.current = true
    setSaid(null)
    await lookAtSetup(true)
    setSaid({ text: 'Checked just now.' })
  }

  if (check === null && !hasFailed) return <p className="setup-quiet muted small">Looking for git and Claude Code…</p>
  if (check && isReady(check)) {
    return (
      <p ref={ready} className="setup-quiet muted small" tabIndex={-1}>
        {`Git and Claude Code ${check.claude.version} are ready.`}
      </p>
    )
  }
  const failure = hasFailed ? 'The app could not look. Try again.' : said?.hasFailed ? said.text : null
  return (
    <div className="setup-check" role="group" aria-label="What the app needs">
      <p className="setup-title" aria-hidden="true">
        What the app needs
      </p>
      {check && (
        <ul className="setup-lines">
          {linesOf(check).map((line) => (
            <SetupLine key={line.name} line={line} onCopy={copy} />
          ))}
        </ul>
      )}
      <div className="setup-foot">
        <button type="button" className="btn btn-small" aria-disabled={isLooking} onKeyDown={noRepeat} onClick={() => void checkAgain()}>
          {isLooking ? 'Checking…' : 'Check again'}
        </button>
        <span role="status" className="muted small">
          {!hasFailed && !said?.hasFailed && said?.text}
        </span>
      </div>
      {failure !== null && (
        <p className="inline-error" role="alert">
          {failure}
        </p>
      )}
    </div>
  )
}

function SetupLine({ line: { is, name, how, command, help, canBeElsewhere }, onCopy }: { line: Line; onCopy(command: SetupCommand): Promise<void> }): JSX.Element {
  const more: ReactNode[] = []
  if (command) more.push(<code key="command">{SETUP_COMMANDS[command.name]}</code>)
  if (help) more.push(<span key="help">{help}</span>)
  if (canBeElsewhere) {
    more.push(
      <button key="elsewhere" type="button" className="why-link setup-elsewhere" onKeyDown={noRepeat} onClick={() => openSettingsField({ field: 'claudeBinary' })}>
        It is somewhere else
      </button>
    )
  }
  return (
    <li className={`setup-line is-${is}`}>
      <span className="setup-sign" aria-hidden="true">
        {SIGNS[is]}
      </span>
      <span className="setup-name">{name}</span>
      <span className="setup-how">{how}</span>
      {command && (
        <button type="button" className="btn btn-small setup-copy" aria-label={`${command.label} for ${name === 'Git' ? 'Git' : 'Claude Code'}`} onKeyDown={noRepeat} onClick={() => void onCopy(command.name)}>
          {command.label}
        </button>
      )}
      {more.length > 0 && <div className="setup-more small">{more}</div>}
    </li>
  )
}
