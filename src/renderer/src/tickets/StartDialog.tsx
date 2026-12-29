import { useEffect, useId, useState, type FormEvent, type MouseEvent } from 'react'
import { startsWithout } from '@shared/sessionLoads'
import type { StartOptions } from '@shared/ipc'
import { modelError, type ModelChoice } from '@shared/modelChoice'
import type { RepoSettings } from '@shared/settings'
import { othersIn } from '@shared/joined'
import { slackAbout, ticketLabel } from '@shared/slackThread'
import { dialogLine, keyHint } from '@shared/branchForm'
import { branchNameFor, branchNameWithKey, isOwnTemplate, isTakenOver, type NewStartMode, type Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { useWhyNoPlan } from '../dashboard/planAsk'
import { openSetupCheck } from '../onboarding/setupStore'
import { useAddRepo } from '../onboarding/useAddRepo'
import { cameByItself } from '../popout/front'
import { isOwnWindow } from '../popout/ownWindow'
import { useUi } from '../store'
import { openSessionLoads, useSessionPlugins } from '../settings/sessionPlugins'
import { sameRepo } from '../util/repoPath'
import { readRepoProblems } from '../util/repoProblems'
import { Dialog } from './Dialog'
import { StartForm, useJiraFirst } from './JiraFirst'
import type { JiraFlow } from './jiraFlow'
import { ModelFields, type ModelForm } from './ModelFields'
import { keysOf } from './joinTickets'
import { startTicket } from './startTicket'
import { ThreadKeys } from './ThreadKeys'
import { useBranchForms } from './useBranchForms'

const ADD_REPO = '__add__'
const DEFAULT_TEMPLATE = '{key}-{title}'

const MODES: Array<{ value: NewStartMode; label: string; hint: string }> = [
  { value: 'new-branch', label: 'New branch', hint: 'Work in a fresh copy of the repo on a new branch.' },
  { value: 'existing-branch', label: 'Existing branch or PR', hint: 'Continue work that already has a branch.' },
  {
    value: 'no-copy',
    label: 'No repo copy',
    hint: 'Run Claude in your main folder, with no worktree. It runs in plan mode: it proposes changes and asks before making them.'
  }
]

/** The repo whose Jira project keys hold the ticket key's prefix ("SHOP-123" → SHOP), ignoring case (spec §7.2). */
export function repoForKey(repos: readonly RepoSettings[], key: string): string | undefined {
  const prefix = /^([A-Za-z][A-Za-z0-9_]*)-\d+$/.exec(key.trim())?.[1]?.toUpperCase()
  if (!prefix) return undefined
  return repos.find((r) => r.jiraProjectKeys.some((k) => k.trim().toUpperCase() === prefix))?.path
}

/** How the ticket works already: in its worktree (adopted, or from an earlier start), or in the main checkout. */
function ownMode(ticket: Ticket): NewStartMode {
  // A folder of the user's own is no place for a new start.
  if (ticket.worktreePath === undefined || isTakenOver(ticket)) return 'new-branch'
  return ticket.startMode === 'no-copy' ? 'no-copy' : ticket.branch ? 'existing-branch' : 'new-branch'
}

/**
 * Whether a Slack ticket works in its own folder of `repo` still, so that it keeps the branch it has. Main knows which folder that is,
 * through a link too, and whether it is there. Until it has answered, and when it cannot, what the ticket says counts.
 */
function useOwnFolder(ticket: Ticket, repo: string): boolean {
  const [found, setFound] = useState<{ repo: string; own: boolean }>()
  const mayHave = ticket.source === 'slack' && ticket.branch !== undefined && ticket.worktreePath !== undefined
  useEffect(() => {
    if (!mayHave || !repo) return
    let live = true
    Promise.resolve()
      .then(() => getApi().worktrees.list(repo))
      .then((all) => live && setFound({ repo, own: all.some((w) => w.ticketId === ticket.id && w.ownFolder === true && !w.health.missing) }))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [mayHave, repo, ticket.id])
  if (!mayHave) return false
  if (found?.repo === repo) return found.own
  return ticket.repoPath !== undefined && sameRepo(ticket.repoPath, repo) && ticket.worktreePath!.endsWith(`/${ticket.key}`)
}

/** What the two menus begin with: a start that failed is tried again as it was, and a ticket that was started keeps what its header says. */
function firstChoice(ticket: Ticket, options: StartOptions | undefined, defaults: ModelChoice): ModelForm {
  const { model = '', effort = '' } = options ?? (ticket.sessionId === undefined ? defaults : ticket)
  return { model, effort }
}

/** What a new session goes without, by Settings; null when nothing. */
function useStartsWithout(): string | null {
  const connectorsOff = useUi((s) => s.settings?.sessionConnectorsOff === true)
  const pluginsOff = useUi((s) => s.settings?.sessionPluginsOff)
  const view = useSessionPlugins(connectorsOff || Boolean(pluginsOff?.length))
  return view === null ? null : startsWithout({ sessionConnectorsOff: connectorsOff, sessionPluginsOff: pluginsOff ?? [] }, view)
}

/**
 * `options`: the choices of a start that failed, to try it again. `withPlan`: "Start with a plan" was pressed. `isJiraFirst`: with the tick for Jira, as
 * it was in the dialog before. `made`: an issue was made for the ticket, and the two are joined.
 */
export function StartDialog({ ticket, options, withPlan = false, isJiraFirst = false, made, onClose }: { ticket: Ticket; options?: StartOptions | undefined; withPlan?: boolean; isJiraFirst?: boolean; made?: JiraFlow['made']; onClose(): void }) {
  const claudeProblem = useUi((s) => s.claudeProblem)
  const [repos, setRepos] = useState<RepoSettings[]>([])
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [chosenPath, setRepoPath] = useState(options?.repoPath ?? ticket.repoPath ?? '')
  const [mode, setMode] = useState<NewStartMode>(options?.mode ?? ownMode(ticket))
  const [branch, setBranch] = useState(options?.branch ?? '')
  const [branchEdited, setBranchEdited] = useState(options?.branch !== undefined)
  const sessionModel = useUi((s) => s.settings?.sessionModel)
  const sessionEffort = useUi((s) => s.settings?.sessionEffort)
  const [chosen, setChosen] = useState<Partial<ModelForm>>({})
  const without = useStartsWithout()
  const choice = { ...firstChoice(ticket, options, { model: sessionModel, effort: sessionEffort }), ...chosen }
  const [plansFirst, setPlansFirst] = useState(options?.plan ?? withPlan)
  // Main starts these in plan mode whatever is chosen here.
  const alwaysPlans = ticket.permissionMode === 'plan'
  const whyNoPlan = useWhyNoPlan(ticket.id)
  const [error, setError] = useState<string | null>(null)
  const addRepo = useAddRepo(setError)
  const first = useJiraFirst(ticket, isJiraFirst)
  const [isRepoPicked, setRepoPicked] = useState(options !== undefined || ticket.repoPath !== undefined)
  const whyId = useId()
  /** One can be added in Settings while this is open: those are in another window then. */
  const inSettings = useUi((s) => s.settings?.repos.map((r) => r.path).join('\n'))

  useEffect(() => {
    let live = true
    Promise.all([getApi().settings.read(), readRepoProblems()])
      .then(([s, found]) => {
        if (!live) return
        setRepos(s.repos)
        setProblems(found)
        const usable = s.repos.filter((r) => found[r.path] === undefined)
        // The ticket's own repo first, whatever is wrong with it, then the one its Jira project key maps to, then the first one.
        setRepoPath((cur) => (cur && (cur === ticket.repoPath || found[cur] === undefined) ? cur : repoForKey(usable, ticket.key) || usable[0]?.path || ''))
      })
      .catch((err: unknown) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [ticket.key, ticket.repoPath, inSettings])

  // Until the user picks one, it is that of the project in which the new issue will be.
  const byProject = first.isOn && !first.on && !isRepoPicked && first.project ? repoForKey(repos.filter((r) => problems[r.path] === undefined), `${first.project.key}-1`) : undefined
  const repoPath = byProject ?? chosenPath

  // The ticket's own repo is always in the list, also when Settings does not have it: what is shown is what starts.
  const paths = repos.map((r) => r.path)
  for (const p of [ticket.repoPath, repoPath]) if (p && !paths.some((x) => sameRepo(x, p))) paths.push(p)
  const repo = paths.find((p) => sameRepo(p, repoPath)) ?? ''
  const settingsOf = repos.find((r) => r.path === repo)
  const template = settingsOf?.branchTemplate ?? DEFAULT_TEMPLATE
  const own = settingsOf?.ownTemplate
  const branchForms = useBranchForms(repo ? [repo] : [])
  const found = Object.entries(branchForms).find(([path]) => sameRepo(path, repo))?.[1]
  const slack = slackAbout(ticket)
  const inOwnFolder = useOwnFolder(ticket, repo)
  const suggested = branchNameFor(ticket, { template, inOwnFolder, own, form: found?.form })
  // New branches get a suggestion until the user edits it; an existing branch is the one the ticket works on, never a guess.
  const worksOn = ownMode(ticket) === 'existing-branch' ? (ticket.branch ?? '') : ''
  const branchValue = branchEdited ? branch : mode === 'new-branch' ? suggested : worksOn
  // An emptied field starts with the suggestion too.
  const startOn = branchValue.trim() || (mode === 'new-branch' ? suggested : '')
  const needsBranch = mode === 'existing-branch'
  // A Slack ticket's own branch may be named after its message, by hand or by an older version.
  const fresh = branchNameFor(ticket, { template })
  /** The new issue leads, and nobody knows its key yet. */
  const isByKey = mode === 'new-branch' && first.isOn && !first.on && !first.waits
  const why =
    ticket.source !== 'slack' || mode === 'no-copy' || isByKey
      ? undefined
      : startOn !== '' && startOn === worksOn && worksOn !== fresh
        ? 'This name may hold words of the message: others can see a pushed branch.'
        : mode === 'new-branch' && suggested === fresh
          ? 'The suggested name holds nothing of the message: others can see a pushed branch.'
          : undefined
  // Only under a name that is the app's own: not under what the user typed, and never for a Slack ticket.
  const asTeam =
    found && !isByKey && mode === 'new-branch' && branchValue === suggested && ticket.source !== 'slack' && !isOwnTemplate(template, own) ? dialogLine(found, ticket.key, ticket.title) : undefined
  const below = why ?? asTeam
  const problem = problems[repo]
  const blocked = claudeProblem !== null || !repo || problem !== undefined || (needsBranch && !branchValue.trim()) || modelError(choice.model) !== undefined

  async function onRepoChange(value: string): Promise<void> {
    setRepoPicked(true)
    if (value !== ADD_REPO) {
      setRepoPath(value)
      return
    }
    // The repos are the app's: that window has Settings.
    if (isOwnWindow()) return getApi().popouts.openPage('settings')
    setError(null)
    const added = await addRepo()
    if (!added) return
    setRepos((cur) => (cur.some((r) => sameRepo(r.path, added.path)) ? cur : [...cur, added]))
    setRepoPath(added.path)
  }

  const model = choice.model.trim()
  const choices: StartOptions = {
    mode,
    repoPath: repo,
    ...(mode !== 'no-copy' && startOn ? { branch: startOn } : {}),
    ...(model !== '' && { model }),
    ...(choice.effort !== '' && { effort: choice.effort }),
    ...(plansFirst && mode !== 'no-copy' && !alwaysPlans && { plan: true })
  }
  /** Closes at once, so nothing is left to cancel: the start-up view covers the wait, and a failure shows there too. */
  function submit(e: FormEvent | MouseEvent): void {
    e.preventDefault()
    if (cameByItself()) return
    onClose()
    void startTicket(ticket.id, choices)
  }

  /** The name that a new branch would have with another key. A ticket that keeps the branch of its folder gets none. */
  const branchOf = mode === 'new-branch' && !inOwnFolder ? (key: string) => branchNameWithKey(ticket, key, { template, own, form: found?.form }) : undefined
  const others = othersIn(ticket)
  return (
    <Dialog title={`Start ${ticket.key}`} onClose={onClose} focusOn={made ? 'text' : 'first'}>
      <StartForm
        {...{ ticket, first, made, onClose, choices, plans: plansFirst || alwaysPlans, isBlocked: blocked, onSubmit: submit }}
        // Not where the line below the branch's field says the very same.
        hint={found && asTeam === undefined ? keyHint(found) : undefined}
        keys={
          <ThreadKeys
            {...{ ticket, branchOf, onClose }}
            options={choices}
            branch={branchValue}
            onBranch={(name) => {
              setBranch(name ?? '')
              // Without a name the field has the suggestion again.
              setBranchEdited(name !== undefined)
            }}
          />
        }
        head={
          <>
            <p className={`muted small${slack ? ' two-lines' : ''}`} title={slack && ticketLabel(ticket)}>
              {ticketLabel(ticket)}
            </p>
            {others.length > 0 && !made && <p className="note">Claude gets the texts of {keysOf(others)} too, which {others.length === 1 ? 'is' : 'are'} joined to it.</p>}
            {ticket.sessionId !== undefined && <p className="note">This starts a new conversation. The old one stays in Claude Code&apos;s history.</p>}
          </>
        }
        actions={
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={blocked}>
              Start
            </button>
          </div>
        }
      >
        <label className="field">
          <span>Repository</span>
          <select value={repo} onChange={(e) => void onRepoChange(e.target.value)}>
            {repo === '' && <option value="">Pick a repository…</option>}
            {paths.map((p) => (
              <option key={p} value={p} disabled={problems[p] !== undefined}>
                {problems[p] === undefined ? p : `${p} (cannot be used)`}
              </option>
            ))}
            <option value={ADD_REPO}>{isOwnWindow() ? 'Add repo in the app…' : 'Add repo…'}</option>
          </select>
        </label>
        {problem !== undefined && (
          <p className="inline-error" role="alert">
            {problem}
          </p>
        )}
        <fieldset className="field">
          <legend>How should Claude work?</legend>
          {MODES.map((m) => (
            <label key={m.value} className="radio">
              <input type="radio" name="mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} />
              <span>
                {m.label}
                <span className="muted small block">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {isByKey && <p className="muted small">The new branch gets its name from the key, once Jira has made the ticket.</p>}
        {mode !== 'no-copy' && !isByKey && (
          <label className="field">
            <span>{needsBranch ? 'Branch name or PR branch (required)' : 'Branch name'}</span>
            <input
              value={branchValue}
              required={needsBranch}
              aria-describedby={below && whyId}
              onChange={(e) => {
                setBranch(e.target.value)
                setBranchEdited(true)
              }}
            />
          </label>
        )}
        {below && (
          <p id={whyId} className="muted small">
            {below}
          </p>
        )}
        {mode !== 'no-copy' && (
          <label className="radio">
            <input type="checkbox" checked={plansFirst || alwaysPlans} disabled={alwaysPlans} onChange={(e) => setPlansFirst(e.target.checked)} />
            <span>
              Start with a plan
              <span className="muted small block">
                {alwaysPlans ? 'A ticket from a message always starts this way. ' : ''}Claude shows its plan first, in the {whyNoPlan === null ? 'tab Plan' : 'terminal'}, and waits until you approve it.
              </span>
            </span>
          </label>
        )}
        <ModelFields value={choice} onChange={(patch) => setChosen((cur) => ({ ...cur, ...patch }))} />
        {without !== null && (
          <p className="muted small">
            {without}{' '}
            {isOwnWindow() ? (
              'Settings in the app change that.'
            ) : (
              <button type="button" className="why-link" aria-label="Change what a ticket session loads" onClick={() => (onClose(), openSessionLoads())}>
                Change
              </button>
            )}
          </p>
        )}
        <p className="note">Claude Code may ask whether to trust this folder. Answer it in the terminal.</p>
        {claudeProblem && (
          <p className="inline-error" role="alert">
            {`${claudeProblem.replace(/\.$/, '')}. `}
            <button type="button" className="why-link" onClick={() => (onClose(), openSetupCheck())}>
              See what is missing
            </button>
          </p>
        )}
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
      </StartForm>
    </Dialog>
  )
}
