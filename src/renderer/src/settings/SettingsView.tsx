import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import type { ClaudeInfo } from '@shared/ipc'
import { jiraCredentialsSchema, unreadableNote, type JiraStatus } from '@shared/jira'
import { isJiraSearch } from '@shared/watcherTools'
import { errorMessage, getApi } from '../api'
import type { TicketSource } from '@shared/ticket'
import { useUi } from '../store'
import { relativeTime } from '../util/time'
import { useNow } from '../watcher/useNow'
import { jiraSentence } from '../watcher/whatIsRead'
import { AboutSection } from './AboutSection'
import { AppearanceSection } from './AppearanceSection'
import { MeetingsSection } from './MeetingsSection'
import { NotificationsSection } from './NotificationsSection'
import { PromptsSection } from './PromptsSection'
import { ClaudeSection, EditorSection, GeneralSection, JqlField, ReposSection, WatcherSection } from './SettingsSections'
import { noticeText } from './noticeText'
import { forgetSeen, settleAll } from './saveField'
import { readSettings } from './saveSettings'
import { SettingsTop } from './SettingsBar'
import { toForm, validate, type FormErrors, type SettingsForm } from './settingsForm'
import type { Place } from './whatWaits'

const NOTICES_ID = 'settings-notices'

/** Opens Settings and takes the keyboard to its notices, once they have rendered. */
export function openSettingsNotices(): void {
  useUi.getState().setView('settings')
  setTimeout(() => document.getElementById(NOTICES_ID)?.focus(), 0)
}

function Notice({ notice }: { notice: string }) {
  const text = useUi((s) => noticeText(notice, { ...s.merged, ...s.tickets }))
  return (
    <p className="note" role="status">
      {text}
    </p>
  )
}

/** The one line that says how Jira is being read, and how fresh it is. */
export function jiraStatusLine(s: JiraStatus, now: number): string {
  if (!s.configured) return 'No token saved.'
  const who = `${s.email ?? ''} on ${(s.site ?? '').replace(/^https:\/\//, '')}`
  const when = s.lastSyncAt === undefined ? 'not synced yet' : `last synced ${relativeTime(Math.min(s.lastSyncAt, now), now)} via API`
  return [`Connected as ${who}, ${when}.`, unreadableNote(s)].filter(Boolean).join(' ')
}

interface JiraSectionProps {
  jql?: { form: SettingsForm; errors: FormErrors; change(patch: Partial<SettingsForm>): void }
}

function JiraSection({ jql }: JiraSectionProps) {
  const status = useUi((s) => s.jira)
  const settings = useUi((s) => s.settings)
  const { setJira, editJira, clearJiraDraft } = useUi.getState()
  // Site and email are kept in the store while they are not as saved, as the rest of the page is.
  const draft = useUi((s) => s.jiraDraft)
  const site = draft?.site ?? status.site ?? ''
  const email = draft?.email ?? status.email ?? ''
  /** As typed: only ever here on the page, so it is gone when Settings is left. */
  const [token, setToken] = useState('')
  /** They were typed on an earlier visit: a token pasted with them did not stay. */
  const [kept, setKept] = useState(draft !== null)
  if (kept && draft === null) setKept(false)
  const now = useNow()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  // Show what is saved; the token field itself is never filled.
  useEffect(() => {
    getApi()
      .settings.jira.status()
      .then((s) => useUi.getState().setJira(s))
      .catch(() => undefined)
  }, [])

  async function run(job: () => Promise<{ ok: boolean; text: string } | null>): Promise<void> {
    setBusy(true)
    setResult(null)
    try {
      setResult(await job())
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const save = (e: FormEvent): void => {
    e.preventDefault()
    void run(async () => {
      // Checked here first, so a typo shows as a sentence (main checks again).
      const parsed = jiraCredentialsSchema.safeParse({ site, email, token })
      if (!parsed.success) return { ok: false, text: parsed.error.issues[0]?.message ?? 'Check the form' }
      await getApi().settings.jira.save(parsed.data)
      setToken('')
      setJira(await getApi().settings.jira.status())
      clearJiraDraft({ site, email })
      return { ok: true, text: 'Token saved.' }
    })
  }
  const test = (): void =>
    void run(async () => {
      const r = await getApi().settings.jira.test()
      return { ok: r.ok, text: r.message }
    })
  const syncNow = (): void =>
    void run(async () => {
      const r = await getApi().settings.jira.syncNow()
      return { ok: r.ok, text: r.message }
    })
  const remove = (): void =>
    void run(async () => {
      await getApi().settings.jira.clear()
      clearJiraDraft()
      setToken('')
      setJira(await getApi().settings.jira.status())
      return { ok: true, text: 'Token removed.' }
    })

  const pasteAgain = kept && token === ''
  return (
    <section className="settings-section" aria-labelledby="settings-jira">
      <h2 id="settings-jira" data-tour="jira-token">
        Jira
      </h2>
      <p className="muted small">Optional. {settings && jiraSentence(settings.slackScope, settings.watcherTools.some(isJiraSearch))}</p>
      <p className="muted small">Direct sync keeps running when the watcher is paused.</p>
      {jql && <JqlField {...jql} />}
      <form className="form settings-form" onSubmit={save}>
        <label className="field">
          <span>Jira site</span>
          <input type="url" value={site} onChange={(e) => editJira({ site: e.target.value })} placeholder="https://yourteam.atlassian.net" autoComplete="off" spellCheck={false} />
        </label>
        <label className="field">
          <span>Email</span>
          <input type="email" value={email} onChange={(e) => editJira({ email: e.target.value })} placeholder="you@example.com" autoComplete="off" />
        </label>
        <div className="field-group">
          <label className="field">
            <span>API token</span>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={status.configured ? 'Saved. Paste a new token to replace it.' : 'Paste your API token'}
              autoComplete="new-password"
              aria-describedby={pasteAgain ? 'jira-token-again' : undefined}
            />
          </label>
          {pasteAgain && (
            <span id="jira-token-again" className="muted small">
              Paste the token again: it is not kept.
            </span>
          )}
        </div>
        <div className="settings-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !site.trim() || !email.trim() || !token.trim()}>
            Save
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || (draft === null && token === '')}
            onClick={() => {
              clearJiraDraft()
              setToken('')
            }}
          >
            Discard
          </button>
          <button type="button" className="btn" disabled={busy || !status.configured} onClick={test}>
            Test connection
          </button>
          <button type="button" className="btn" disabled={busy || !status.configured} onClick={syncNow}>
            Sync now
          </button>
          <button type="button" className="btn btn-danger" disabled={busy || !status.configured} onClick={remove}>
            Remove token
          </button>
        </div>
      </form>
      <p className="settings-status" role="status">
        {jiraStatusLine(status, now)}
      </p>
      {status.error && (
        <p className="inline-error" role="alert">
          Last sync failed: {status.error}
        </p>
      )}
      {result && (
        <p className={result.ok ? 'settings-ok' : 'inline-error'} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      )}
    </section>
  )
}

/** What was saved last, for a screen reader: said once, and not at each field that says it to the eye. */
function Heard() {
  const text = useUi((s) => Object.values(s.settingsSaid).findLast((x) => x.ok)?.text)
  return (
    <p className="sr-only settings-heard" role="status">
      {text}
    </p>
  )
}

export function SettingsView() {
  // Edits live in the store until they are saved or discarded, so that a look at a ticket does not lose them (saveField.ts).
  const settings = useUi((s) => s.settings)
  const draft = useUi((s) => s.settingsDraft)
  const form = useMemo(() => draft ?? (settings && toForm(settings)), [draft, settings])
  const [info, setInfo] = useState<ClaudeInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** Whose lines Prompts shows. */
  const [promptType, setPromptType] = useState<TicketSource>('manual')
  const notices = useUi((s) => s.notices)
  const setClaude = useUi((s) => s.setClaude)

  const loadInfo = useCallback(
    async (recheck: boolean): Promise<void> => {
      try {
        const i = await getApi().system.claudeInfo(recheck)
        setInfo(i)
        setClaude(i)
      } catch (err) {
        setInfo({ binary: null, version: null, caps: null, problem: errorMessage(err) })
      }
    },
    [setClaude]
  )

  useEffect(() => {
    let live = true
    readSettings()
      .catch((err: unknown) => live && setLoadError(errorMessage(err)))
      // Asked after the read, also one that failed: it says what that read repaired, or what the app does without it.
      .then(() => getApi().settings.notices())
      .then((n) => useUi.getState().setNotices(n))
      .catch((err: unknown) => live && setLoadError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [])
  const binary = settings?.claudeBinary
  // The check under About, or the window as it comes back, may have found another one meanwhile. Main has that answer ready.
  const known = useUi((s) => `${s.claudeVersion} ${s.claudeProblem}`)
  useEffect(() => void loadInfo(false), [loadInfo, binary, known])

  const seen = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    clearTimeout(seen.current)
    return () => {
      settleAll()
      // A moment later: in development React leaves the page once as it opens, and nothing has been seen then.
      seen.current = setTimeout(forgetSeen(), 0)
    }
  }, [])

  const errors = useMemo(() => (form ? validate(form) : null), [form])
  const change = (patch: Partial<SettingsForm>): void => useUi.getState().editSettings(patch)
  const onGo = ({ field, part }: Place): void => {
    if (field === 'promptAdditions') flushSync(() => setPromptType(part as TicketSource))
  }

  const ready = form !== null && errors !== null
  return (
    <div className="settings">
      <SettingsTop onGo={onGo} />
      <Heard />
      {loadError && (
        <p className="inline-error" role="alert">
          {loadError}
        </p>
      )}
      {notices.length > 0 && (
        <div id={NOTICES_ID} role="group" aria-label="Notices about your files" tabIndex={-1}>
          {notices.map((n) => (
            <Notice key={n} notice={n} />
          ))}
        </div>
      )}
      {ready ? (
        <>
          <GeneralSection form={form} change={change} />
          <ReposSection form={form} errors={errors} change={change} />
          <WatcherSection form={form} errors={errors} change={change} />
        </>
      ) : (
        !loadError && <p className="muted small">Loading settings…</p>
      )}
      <JiraSection {...(ready && { jql: { form, errors, change } })} />
      {ready && (
        <>
          <ClaudeSection form={form} errors={errors} change={change} info={info} onRecheck={() => loadInfo(true)} />
          <EditorSection form={form} errors={errors} change={change} />
          <AppearanceSection />
          <MeetingsSection />
          <NotificationsSection form={form} change={change} />
          <PromptsSection form={form} errors={errors} change={change} type={promptType} setType={setPromptType} />
        </>
      )}
      {/* Not part of the form: its one choice saves at once, like Appearance. */}
      <AboutSection info={info} />
    </div>
  )
}
