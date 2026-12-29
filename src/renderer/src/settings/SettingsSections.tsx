import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Capabilities, ClaudeInfo } from '@shared/ipc'
import { DEFAULT_PORT_VARIABLE } from '@shared/port'
import { DEFAULT_WATCHER_TOOLS, defaultSettings, type Settings, type SlackScope } from '@shared/settings'
import { same } from '@shared/settingsPatch'
import { formName, foundLine, type BranchFound } from '@shared/branchForm'
import { branchNameFor, isOwnTemplate } from '@shared/ticket'
import { allowsLess } from '@shared/watcherTools'
import { errorMessage } from '../api'
import { useAddRepo } from '../onboarding/useAddRepo'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { ModelFields, type ModelForm } from '../tickets/ModelFields'
import { repoName, sameRepo } from '../util/repoPath'
import { readRepoProblems } from '../util/repoProblems'
import { LeftOutChats } from './LeftOutChats'
import { SlackGroupsField } from './SlackGroupsField'
import { MatchesField } from './MatchesField'
import { SessionLoadsField } from './SessionLoadsField'
import { TeamsField } from './TeamsField'
import { answers } from '../watcher/slackQuestion'
import { useWatcherSwitch } from '../watcher/useWatcherSwitch'
import { besideTeams, settingsSentence, toolsNote, useWhatIsRead } from '../watcher/whatIsRead'
import { CheckField, ChoiceField, FieldError, SaveMark, TextField, useSaid } from './fields'
import { bringBackRepo, offerBack, removalId, removeRepo, settle, takeBack } from './saveField'
import { saveSettings } from './saveSettings'
import { DEFAULT_TEMPLATE, IDLE_RANGE, INTERVAL_RANGE, type FormErrors, type RepoForm, type SettingsForm } from './settingsForm'
import type { Place, RemovedRepo } from './whatWaits'
import { useBranchForms } from '../tickets/useBranchForms'

interface SectionProps {
  form: SettingsForm
  errors: FormErrors
  change(patch: Partial<SettingsForm>): void
}

const DONE_CHOICES: ReadonlyArray<readonly [Settings['doneFolder'], string]> = [
  ['remove', 'Remove its folder if nothing is lost'],
  ['ask', 'Ask me'],
  ['leave', 'Leave its folder']
]

export function GeneralSection({ form, change }: Omit<SectionProps, 'errors'>) {
  return (
    <section className="settings-section" aria-labelledby="settings-general">
      <h2 id="settings-general">General</h2>
      <div className="form settings-form">
        <div data-tour="keep-awake">
          <CheckField place={{ field: 'keepAwake' }} label="Keep the Mac awake while Claude works" checked={form.keepAwake} onCheck={(keepAwake) => change({ keepAwake })}>
            Uses more battery. Closing the lid still puts the Mac to sleep.
          </CheckField>
        </div>
        <div data-tour="done-folder">
          <ChoiceField place={{ field: 'doneFolder' }} label="When a ticket is marked done" value={form.doneFolder} choices={DONE_CHOICES} onChoose={(doneFolder) => change({ doneFolder })}>
            A folder with work that is not pushed, or with files that only it has, stays, and the ticket says why. The branch and the conversation always stay, Resume makes the folder again, and a repo with a clean-up command always asks first.
          </ChoiceField>
        </div>
        <CheckField place={{ field: 'claudeNotes' }} label="Let Claude write the test plan and findings" checked={form.claudeNotes} onCheck={(claudeNotes) => change({ claudeNotes })}>
          Uses some of your Claude limit in each ticket. Without it, Testing and Exploration show only what the app saw.
        </CheckField>
        <div data-tour="code-tool">
          <CheckField place={{ field: 'codeTool' }} label="Let Claude ask the code index" checked={form.codeTool} onCheck={(codeTool) => change({ codeTool })}>
            The app reads the code of the repo on this Mac, and Claude asks it where something is and who uses it, in place of many searches. From the next start or resume on.
          </CheckField>
        </div>
      </div>
    </section>
  )
}

const at = (repo: RepoForm, part: Exclude<keyof RepoForm, 'path'>): Place => ({ field: 'repos', part, repo: repo.path })

/** What stands in the place of a repo that was removed. Without a way back it keeps its height, or what is typed below it would move. */
function RemovedLine({ repo, refusal, isOver, onUndo }: { repo: RemovedRepo; refusal: string | undefined; isOver: boolean; onUndo(): void }) {
  const name = repoName(repo.saved.path)
  return (
    <li className="settings-removed">
      <p>
        <span id="repo-removed">Removed {name}. Its tickets and folders are not touched.</span>{' '}
        <button type="button" className="btn btn-small" data-undo style={{ visibility: isOver ? 'hidden' : undefined }} onKeyDown={noRepeat} onClick={onUndo} aria-label={`Undo the removal of ${name}`} aria-describedby="repo-removed">
          Undo
        </button>
      </p>
      <FieldError text={refusal} />
    </li>
  )
}

/** Takes a repo away at once, and knows the way back until something else is changed or Settings is left. */
function useRemoval() {
  const settings = useUi((s) => s.settings)
  const draft = useUi((s) => s.settingsDraft)
  const last = useUi((s) => s.settingsRemoved)
  const isBack = last !== null && settings?.repos.some((r) => r.path === last.saved.path) === true
  const isOther = last !== null && !(same(last.settings, settings) && same(last.draft, draft))
  useLayoutEffect(() => {
    if (last && isBack) useUi.setState({ settingsRemoved: null })
    else if (last && isOther && !last.isOver) useUi.setState({ settingsRemoved: { ...last, isOver: true } })
  }, [last, isBack, isOther])
  /** The button that takes the keyboard from the one that is gone. */
  const [next, setNext] = useState<string | null>(null)
  useEffect(() => {
    if (next === null) return
    if (document.activeElement === document.body) [...document.querySelectorAll<HTMLElement>('[data-undo], [data-remove]')].find((b) => (b.dataset['remove'] ?? '') === next)?.focus({ preventScroll: true })
    setNext(null)
  }, [next])
  const isHere = useRef(false)
  useEffect(() => {
    isHere.current = true
    return () => void (isHere.current = false)
  }, [])
  return {
    removed: isBack ? null : last,
    remove: async (path: string): Promise<void> => {
      const repo = await removeRepo(path)
      // Whoever has left has no way back.
      if (!repo || !isHere.current) return
      offerBack(repo)
      setNext('')
    },
    undo: async (): Promise<void> => {
      if (!last) return
      await bringBackRepo(last)
      if (isHere.current) setNext(last.saved.path)
    }
  }
}

/** What a new branch of this repo is called: by its template, or in the form that was found in the repo, with the way back to the template. */
function BranchPreview({ repo, sample, found, onOwn }: { repo: RepoForm; sample: string; found: BranchFound | undefined; onOwn(own: boolean): void }) {
  const template = repo.branchTemplate.trim() || DEFAULT_TEMPLATE
  const title = 'Fix the retry loop'
  const mine = branchNameFor({ source: 'jira', key: `${sample}-123`, title, createdAt: 0 }, { template })
  const numbered = found?.form.key === 'number' || found?.form.key === 'issue'
  const theirs = found && formName(found.form, numbered ? '123' : `${found.form.foreign ?? (sample === 'TD' ? 'ABC' : sample)}-123`, title)
  const isOwn = isOwnTemplate(template, repo.ownTemplate)
  // No ticket of the app has the number of an issue of another tracker, so the template names what is made here.
  const isUsed = theirs !== undefined && !isOwn && !numbered
  return (
    <>
      {!isUsed && (
        <p className="muted small" data-testid="branch-preview">
          Branch preview: <code>{mine}</code>
        </p>
      )}
      {found && theirs !== undefined && (
        <p className="muted small" data-testid="branch-found">
          {found.fromOthers ? 'From your other repos' : 'Found in this repo'}: <code>{theirs}</code>
          {!found.fromOthers && `. ${foundLine(found).replace(/^./, (c) => c.toUpperCase())}`}
          {numbered ? ' It is used for a ticket that has such a number.' : isUsed ? '' : ' Your template goes before it.'}
        </p>
      )}
      {/* A template of another wording is the user's own already. */}
      {theirs !== undefined && !numbered && template === DEFAULT_TEMPLATE && <CheckField place={at(repo, 'ownTemplate')} label={`Use my own: ${DEFAULT_TEMPLATE}`} checked={repo.ownTemplate} onCheck={onOwn} />}
    </>
  )
}

export function ReposSection({ form, errors, change }: SectionProps) {
  const branchForms = useBranchForms(form.repos.map((r) => r.path))
  const { hasTeams } = useWhatIsRead()
  const [pickError, setPickError] = useState<string | null>(null)
  const [problems, setProblems] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    void readRepoProblems().then((found) => live && setProblems(found))
    return () => {
      live = false
    }
  }, [])
  const setRepo = (i: number, patch: Partial<RepoForm>): void => change({ repos: form.repos.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  const { removed, remove, undo } = useRemoval()
  // Picked again while its Undo stands: that is the Undo, or it would be back without its commands.
  const add = useAddRepo(setPickError, (picked) => {
    const last = useUi.getState().settingsRemoved
    if (!last || last.isOver || !sameRepo(last.saved.path, picked)) return false
    void undo()
    return true
  })
  const said = useUi((s) => s.settingsSaid)
  const refusalOf = (path: string): string | undefined => said[removalId(path)]?.text

  /** The repos, and null in the place of the one that was removed last. */
  const rows: Array<RepoForm | null> = removed ? [...form.repos.slice(0, removed.at), null, ...form.repos.slice(removed.at)] : form.repos
  return (
    <section className="settings-section" aria-labelledby="settings-repos">
      <h2 id="settings-repos">Repos</h2>
      <p className="muted small">The git repositories you start tickets in. Starting a ticket picks the repo whose Jira project keys match the ticket key (SHOP-123 → SHOP).</p>
      {form.repos.length === 0 && <p className="muted small">No repos yet.</p>}
      <ul className="settings-repos">
        {rows.map((r) => {
          if (r === null) return removed && <RemovedLine key="removed" repo={removed} refusal={refusalOf(removed.saved.path)} isOver={removed.isOver} onUndo={() => void undo()} />
          const i = form.repos.indexOf(r)
          const sample = r.keys.split(',')[0]?.trim() || 'TD'
          return (
            <li key={r.path} className="settings-repo">
              <div className="settings-repo-head">
                <code className="settings-path">{r.path}</code>
                <button type="button" className="btn btn-danger" data-remove={r.path} onKeyDown={noRepeat} onClick={() => void remove(r.path)} aria-label={`Remove ${r.path}`}>
                  Remove
                </button>
              </div>
              <FieldError text={refusalOf(r.path)} />
              {problems[r.path] !== undefined && <p className="inline-error">No ticket can start here: {problems[r.path]}</p>}
              <TextField place={at(r, 'keys')} label="Jira project keys" value={r.keys} onText={(keys) => setRepo(i, { keys })} placeholder="SHOP, ABC" />
              <TextField place={at(r, 'setupCommand')} label="Setup command" value={r.setupCommand} onText={(setupCommand) => setRepo(i, { setupCommand })} placeholder="npm ci (runs once in each new worktree)" />
              <TextField
                place={at(r, 'cleanupCommand')}
                label="Clean-up command"
                value={r.cleanupCommand}
                onText={(cleanupCommand) => setRepo(i, { cleanupCommand })}
                placeholder="docker compose down (runs in a worktree before it is removed)"
              />
              <TextField
                place={at(r, 'portVariable')}
                label="Name of the variable with the port"
                value={r.portVariable}
                error={errors.portVariable[i]}
                onText={(portVariable) => setRepo(i, { portVariable })}
                placeholder={DEFAULT_PORT_VARIABLE}
              />
              <TextField place={at(r, 'branchTemplate')} label="Branch template" value={r.branchTemplate} onText={(branchTemplate) => setRepo(i, { branchTemplate })} placeholder={DEFAULT_TEMPLATE} />
              <BranchPreview repo={r} sample={sample} found={branchForms[r.path]} onOwn={(ownTemplate) => setRepo(i, { ownTemplate })} />
            </li>
          )
        })}
      </ul>
      {form.repos.length > 0 && <p className="muted small">Each ticket has a port of its own for a server. Its session and both commands get the number in that variable. With the name PORT many tools take it by themselves, tests among them.</p>}
      {form.repos.length > 0 && <p className="muted small">In its branch name, {hasTeams ? 'a ticket from Slack or Teams' : 'a Slack ticket'} has the day in place of the title: others can see a pushed branch.</p>}
      <div className="settings-actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setPickError(null)
            void add()
          }}
        >
          Add repo…
        </button>
      </div>
      {pickError && (
        <p className="inline-error" role="alert">
          {pickError}
        </p>
      )}
    </section>
  )
}

/** The Jira search: sits inside the Jira section, and waits for "Save" as the tools of the watcher do. */
export function JqlField({ form, errors, change }: SectionProps) {
  return (
    <div className="field-group">
      <TextField place={{ field: 'jql' }} label="Jira search (JQL)" value={form.jql} error={errors.jql} onText={(jql) => change({ jql })} />
      <span className="muted small">Which tickets show up, whether the watcher or the direct sync reads them.</span>
      <span className="muted small">Default: {defaultSettings.jiraJql}</span>
      <div className="settings-actions">
        <button type="button" className="btn" onClick={() => change({ jql: defaultSettings.jiraJql })}>
          Reset JQL
        </button>
      </div>
    </div>
  )
}

/**
 * "Watch Slack and Jira" (Ruling P28): the same switch as the status bar's, so the two always agree. It saves at once,
 * not with the "Save" at the top. Held off by an env var or a test run, it is disabled and says why.
 */
function WatcherSwitchField() {
  const sw = useWatcherSwitch()
  const asks = useUi((s) => s.watcher.asks === true)
  return (
    <div className="switch-field">
      <button
        type="button"
        role="switch"
        aria-checked={sw.on}
        aria-disabled={sw.held !== null}
        {...(sw.held !== null && { 'aria-describedby': 'watcher-held' })}
        className="switch"
        onClick={sw.toggle}
      >
        <span className="switch-track" aria-hidden="true">
          <span className="switch-thumb" />
        </span>
        <span>Watch Slack and Jira</span>
      </button>
      {sw.held !== null ? (
        <span id="watcher-held" className="muted small">
          {sw.held}
        </span>
      ) : (
        <span className="muted small">Saved at once. The status bar has the same switch{asks && ' once you have answered below'}.</span>
      )}
      {sw.error && (
        <span className="inline-error" role="alert">
          {sw.error}
        </span>
      )}
    </div>
  )
}

/**
 * The answer to the app's one question about Slack: it can be given and changed here. One that allows less is saved at once. One that
 * allows more, or the first one, is only chosen by a click or an arrow key, and saved by the button beside it: a single key must not
 * open private messages to the checks. The choice is this page's alone, so whoever leaves without the button has changed nothing.
 */
function SlackScopeField() {
  const { scope: saved, jira, hasTeams } = useWhatIsRead()
  const isOn = useUi((s) => s.watcher.state !== 'off' && s.watcher.state !== 'stopped')
  const [chosen, setChosen] = useState<SlackScope | null>(null)
  const [error, setError] = useState<string | null>(null)
  const field = useRef<HTMLFieldSetElement>(null)
  /** The button that was pressed is gone once its answer is saved: the keyboard goes to that answer. */
  const isFocusLost = useRef(false)
  const [last, setLast] = useState(saved)
  if (last !== saved) {
    setLast(saved)
    setChosen(null)
  }
  useEffect(() => {
    if (isFocusLost.current) field.current?.querySelector<HTMLElement>('input:checked')?.focus()
    isFocusLost.current = false
  }, [saved])

  const all = answers(jira, hasTeams)
  const isLess = (next: SlackScope): boolean => saved !== undefined && allowsLess(next, saved)
  const stillCounts = saved === undefined ? undefined : `"${all.find((a) => a.scope === saved)!.label}"`
  const save = (slackScope: SlackScope): void => {
    setError(null)
    const consequence = stillCounts === undefined ? besideTeams('No check runs.', hasTeams) : isLess(slackScope) && isOn ? 'The checks go on as before until you pause the watcher.' : `${stillCounts} still counts.`
    // Shown once it is saved: a choice that is not must not look as if it were in force.
    saveSettings({ slackScope }, { optimistic: false }).catch((err: unknown) => {
      isFocusLost.current = false
      setError(`Your answer could not be saved: ${errorMessage(err).replace(/\.+$/, '')}. ${consequence}`)
    })
  }
  const choose = (next: SlackScope): void => {
    setError(null)
    setChosen(next === saved || isLess(next) ? null : next)
    if (isLess(next)) save(next)
  }
  return (
    <fieldset ref={field} className="slack-scope" aria-describedby="slack-scope-note">
      <legend>What the checks may read of your Slack</legend>
      {all.map((a) => (
        <label key={a.scope} className="radio">
          <input type="radio" name="slack-scope" value={a.scope} checked={(chosen ?? saved) === a.scope} onChange={() => choose(a.scope)} />
          <span>
            {a.label}
            {a.scope !== 'all' && <span className="muted small slack-scope-means">{a.means}</span>}
          </span>
        </label>
      ))}
      <div className="slack-scope-chosen">
        {chosen !== null && (
          <button
            type="button"
            className="btn"
            aria-describedby="slack-scope-chosen"
            onClick={() => {
              isFocusLost.current = true
              save(chosen)
            }}
          >
            {chosen === 'off' ? 'Save this answer' : 'Allow this'}
          </button>
        )}
        {/* Always there, or a screen reader would not hear what comes into it. */}
        <p id="slack-scope-chosen" className="small" role="status">
          {chosen !== null && `Chosen, but not saved yet. Until you press the button, ${stillCounts === undefined ? besideTeams('no check runs', hasTeams) : `${stillCounts} counts`}. The "Save" at the top does not save this.`}
        </p>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <p id="slack-scope-note" className="muted small">
        {saved === undefined
          ? besideTeams('You have not answered yet, so no check runs. ', hasTeams)
          : 'An answer that allows less is saved at once, and stops a check that is running. One that allows more is saved with a button. '}
        Your answer counts from the next check on. Nothing is deleted: the tickets you have stay as they are.
      </p>
    </fieldset>
  )
}

export function WatcherSection({ form, errors, change }: SectionProps) {
  const { scope, jira, hasTeams } = useWhatIsRead()
  const note = toolsNote(scope, form.tools)
  const setTool = (i: number, v: string): void => change({ tools: form.tools.map((t, j) => (j === i ? v : t)) })
  const tools = useSaid({ field: 'tools' })
  return (
    <section className="settings-section" aria-labelledby="settings-watcher">
      <h2 id="settings-watcher">Watcher</h2>
      <WatcherSwitchField />
      <p className="muted small">{settingsSentence(scope, jira, hasTeams)}</p>
      <SlackScopeField />
      <SlackGroupsField />
      <LeftOutChats />
      <div className="form settings-form">
        <TextField
          place={{ field: 'interval' }}
          label={`Check every (minutes, ${INTERVAL_RANGE.min} to ${INTERVAL_RANGE.max})`}
          type="number"
          inputMode="numeric"
          value={form.interval}
          error={errors.interval}
          onText={(interval) => change({ interval })}
        />
        <TextField
          place={{ field: 'idle' }}
          label={`Idle after (minutes, ${IDLE_RANGE.min} to ${IDLE_RANGE.max})`}
          type="number"
          inputMode="numeric"
          value={form.idle}
          error={errors.idle}
          onText={(idle) => change({ idle })}
        />
        <TextField place={{ field: 'model' }} label="Model (optional)" value={form.model} error={errors.model} onText={(model) => change({ model })} placeholder="Your Claude Code default" />
        <p className="muted small">
          To look at Slack and Jira, haiku is enough, and a new installation begins with it. Where Claude has to copy messages, and for Teams, a search or a change of a status, sonnet takes its place. Empty: your
          Claude Code default.
        </p>
        <fieldset className="field save-field" data-place="tools" aria-describedby={tools.isWaiting ? 'watcher-tools-wait' : undefined}>
          <legend>Watcher tools</legend>
          <SaveMark id="watcher-tools-wait" {...tools} />
          <p className="muted small">
            The connector tools the watcher may use without asking. Keep this to tools that only read. The app adds its own report tools.
          </p>
          {form.tools.map((t, i) => (
            <div key={i} className="settings-tool">
              <div className="settings-tool-row">
                <input
                  value={t}
                  aria-label={`Watcher tool ${i + 1}`}
                  onChange={(e) => setTool(i, e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={errors.tools[i] !== undefined}
                />
                <button type="button" className="btn" aria-label={`Remove watcher tool ${i + 1}`} onClick={() => change({ tools: form.tools.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </div>
              <FieldError text={errors.tools[i]} />
            </div>
          ))}
          {note && (
            <p className="small" role="status">
              {note}
            </p>
          )}
          <p className="muted small">The app also allows the Jira site lookup that the Jira search needs. It only reads.</p>
          <div className="settings-actions">
            <button type="button" className="btn" onClick={() => change({ tools: [...form.tools, ''] })}>
              Add tool
            </button>
            <button type="button" className="btn" onClick={() => change({ tools: [...DEFAULT_WATCHER_TOOLS] })}>
              Reset to defaults
            </button>
          </div>
        </fieldset>
      </div>
      {/* Below all that is about Slack and Jira, or "Check every" would be read as said of Teams. */}
      <TeamsField />
      <MatchesField />
    </section>
  )
}

type Feature = Exclude<keyof Capabilities, 'version' | 'supported' | 'verified' | 'floor'>

/** What each Claude Code feature is for, and what happens without it. Only fallbacks the app really has are described (M1). */
export const FEATURES: ReadonlyArray<{ key: Feature; label: string; cost: string }> = [
  { key: 'sessionIdFlag', label: 'Fixed session ids', cost: 'Tickets may not start or resume: update Claude Code' },
  { key: 'appendSystemPromptFile', label: 'Ticket instructions from a file', cost: 'The ticket instructions are passed on the command line instead' },
  { key: 'pluginDir', label: 'App plugin', cost: 'The app’s tools and hooks cannot load: update Claude Code' },
  { key: 'permissionModeFlag', label: 'Permission modes', cost: 'Slack and no-copy tickets start without plan mode: update Claude Code' },
  { key: 'permissionModeDontAsk', label: 'Headless runs without prompts', cost: 'The watcher does not run: update Claude Code' },
  { key: 'toolsFlag', label: 'Tool limits', cost: 'The watcher does not run: update Claude Code' },
  { key: 'httpHooks', label: 'Hooks over HTTP', cost: 'Live status does not update: update Claude Code' },
  { key: 'permissionRequestHook', label: 'Permission request hook', cost: 'Needs you shows only when Claude Code sends its permission notification' },
  {
    key: 'extendedHookEvents',
    label: 'Extended hook events',
    cost: 'After Esc or an API error the status can stay on working until your next prompt, failed commands are not reported, and MCP questions do not show as needs you'
  },
  { key: 'noSessionPersistence', label: 'No transcript for watcher checks', cost: 'Watcher checks leave transcripts in your Claude Code history' },
  { key: 'outputStyleSetting', label: 'Output style per session', cost: 'Ticket sessions start in your own output style: see Settings → Prompts' },
  { key: 'attributionSetting', label: 'Attribution per session', cost: 'Ticket sessions follow your own attribution setting: see Settings → About' },
  { key: 'loadSettings', label: 'Choice of what a session loads', cost: 'Ticket sessions load all connectors and plugins' },
  { key: 'planHook', label: 'Plans and questions in the app', cost: 'Claude’s plans and questions are answered in the terminal only' },
  { key: 'sideChat', label: 'Side conversation', cost: 'Nothing can be asked beside Why / Impact: update Claude Code' },
  { key: 'sessionList', label: 'List of open sessions', cost: 'No session can be taken over, and a Resume cannot look whether the conversation is open elsewhere: update Claude Code' }
]

const MODEL: Place = { field: 'sessionModel' }
const EFFORT: Place = { field: 'sessionEffort' }

export function ClaudeSection({ form, errors, change, info, onRecheck }: SectionProps & { info: ClaudeInfo | null; onRecheck(): Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const caps = info?.caps ?? null
  const [model, effort] = [useSaid(MODEL), useSaid(EFFORT)]
  /** "Another model…" was chosen, and no name is there yet: nothing has been changed. */
  const [isNaming, setNaming] = useState(false)
  const choose = (patch: Partial<ModelForm>, isTyping: boolean): void => {
    if (patch.effort !== undefined) {
      change({ sessionEffort: patch.effort })
      settle(EFFORT, true)
    }
    if (patch.model === undefined) return
    setNaming(isTyping && patch.model === '')
    if (isTyping && patch.model === '') return takeBack(MODEL)
    change({ sessionModel: patch.model })
    if (!isTyping) settle(MODEL, true)
  }
  const nameKey = (e: KeyboardEvent): void => {
    if (e.nativeEvent.isComposing || e.repeat) return
    if (e.key === 'Enter' && !isNaming) settle(MODEL)
    if (e.key !== 'Escape') return
    setNaming(false)
    takeBack(MODEL)
  }
  const recheck = async (): Promise<void> => {
    setBusy(true)
    try {
      await onRecheck()
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="settings-section" aria-labelledby="settings-claude">
      <h2 id="settings-claude">Claude Code</h2>
      <div className="form settings-form">
        <div className="field-group">
          <ModelFields
            of=" for new tickets"
            value={{ model: isNaming ? '' : form.sessionModel, effort: form.sessionEffort }}
            onChange={choose}
            beside={{ model: <SaveMark {...model} />, effort: <SaveMark {...effort} /> }}
            nameKeys={{ onBlur: () => (isNaming ? setNaming(false) : settle(MODEL)), onKeyDown: nameKey }}
          />
          <FieldError text={model.refusal ?? effort.refusal} />
          <p className="muted small">The Start window begins with these, and each ticket can have others. A ticket that was started keeps its own.</p>
        </div>
        <SessionLoadsField />
        <TextField
          place={{ field: 'claudeBinary' }}
          label="Binary override (full path)"
          value={form.claudeBinary}
          error={errors.claudeBinary}
          onText={(claudeBinary) => change({ claudeBinary })}
          placeholder="Leave empty to find claude automatically"
        />
      </div>
      {info === null ? (
        <p className="muted small">Checking Claude Code…</p>
      ) : (
        <div className="settings-claude-info">
          <p>
            {info.version ? (
              <>
                Version <strong>{info.version}</strong>{' '}
                {caps &&
                  (caps.verified ? (
                    <span className="badge badge-working">
                      <span className="badge-dot" />
                      Verified
                    </span>
                  ) : (
                    <span className="badge badge-your-turn">
                      <span className="badge-dot" />
                      Untested version
                    </span>
                  ))}
              </>
            ) : (
              'Version unknown'
            )}
          </p>
          <p className="muted small">
            Binary: <code>{info.binary ?? 'not found'}</code>
          </p>
          {caps && !caps.supported && (
            <p className="inline-error" role="alert">
              Update Claude Code to {caps.floor} or newer. Starting tickets and the watcher are off until you do.
            </p>
          )}
          {info.problem && !(caps && !caps.supported) && (
            <p className="inline-error" role="alert">
              {info.problem}
            </p>
          )}
          {caps?.supported && !caps.verified && (
            <p className="muted small">This version has not been tested with the app. If something misbehaves, update Claude Code (2.1.352 is the tested version).</p>
          )}
          {caps && (
            <ul className="settings-features">
              {FEATURES.map((f) => (
                <li key={f.key} className={caps[f.key] ? 'feature-on' : 'feature-off'}>
                  <span aria-hidden="true">{caps[f.key] ? '✓' : '✗'}</span> {f.label}
                  {!caps[f.key] && <span className="muted small">: {f.cost}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="settings-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void recheck()}>
          Re-check
        </button>
      </div>
    </section>
  )
}

export function EditorSection({ form, errors, change }: SectionProps) {
  return (
    <section className="settings-section" aria-labelledby="settings-editor">
      <h2 id="settings-editor">Editor</h2>
      <div className="form settings-form">
        <div className="field-group">
          <TextField place={{ field: 'editorCommand' }} label="Editor command" value={form.editorCommand} error={errors.editorCommand} onText={(editorCommand) => change({ editorCommand })} placeholder="code" />
          <span className="muted small">A program name or full path, no arguments. The app adds -g path:line when it opens a file.</span>
        </div>
      </div>
    </section>
  )
}
