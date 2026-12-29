// Settings → Prompts (spec §5.9 items 1 and 6): the exact text the app adds to a ticket session, per ticket type; the
// user's own lines after it; the readable output style; the skills that come with the app; and prompt packs, shown in full before they are chosen. The
// app's lines always come first and nothing here can change them: `composePrompt` is the same function main uses.
import { useEffect, useState } from 'react'
import type { PromptPackInfo, PromptPreview } from '@shared/ipc'
import { ADDITIONS_DELIMITER, composePrompt, ownLines, PROMPT_ADDITION_MAX, PROMPT_TYPES, promptPackWarnings } from '@shared/promptPack'
import { plainText } from '@shared/sanitize'
import { applySettingsPatch } from '@shared/settingsPatch'
import type { TicketSource } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { PresetSwitch } from '../dashboard/PresetSwitch'
import { useUi } from '../store'
import { useWhatIsRead } from '../watcher/whatIsRead'
import { CheckField, SaveMark, useSaid } from './fields'
import { PROMPT_TYPE_LABEL, type FormErrors, type SettingsForm } from './settingsForm'
import { placeId, type Place } from './whatWaits'

interface Props {
  form: SettingsForm
  errors: FormErrors
  change(patch: Partial<SettingsForm>): void
  /** The ticket type whose lines are shown. */
  type: TicketSource
  setType(type: TicketSource): void
}

const TYPE_OPTIONS = PROMPT_TYPES.map((id) => ({ id, label: PROMPT_TYPE_LABEL[id] }))
const isType = (id: string): id is TicketSource => PROMPT_TYPES.some((t) => t === id)

/** Every text field of a pack, as plain text: what a session would get from it, per ticket type. */
function PackText({ info }: { info: PromptPackInfo }) {
  const pack = info.pack
  if (!pack) return null
  return (
    <dl className="prompt-pack-text">
      {PROMPT_TYPES.map((t) => (
        <div key={t}>
          <dt>{PROMPT_TYPE_LABEL[t]} tickets</dt>
          <dd>{pack.additions[t] ? <pre className="prompt-text">{pack.additions[t]}</pre> : <span className="muted small">Nothing added.</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many)

interface PickerProps {
  infos: PromptPackInfo[]
  /** The chosen pack's id, '' for none, or null for a pack whose text changed since it was chosen: nothing shows as chosen. */
  chosen: string | null
  /** The name of the chosen pack when its text has changed since it was chosen. */
  changed: string | null
  /** The app's text per ticket type, so the removed-line count matches what a session gets. */
  appTexts: Partial<Record<TicketSource, string>>
  /** The pack's id and the hash of the text shown; both '' for no pack. */
  onChoose(id: string, hash: string): void
}

function PackPicker({ infos, chosen, changed, appTexts, onChoose }: PickerProps) {
  const said = useSaid({ field: 'promptPackId' })
  // Every entry names its file, except the closing note when the folder held more files than are listed.
  const files = infos.filter((i) => i.file !== undefined)
  const notes = infos.filter((i) => i.file === undefined)
  const usable = files.filter((i) => i.pack !== undefined)
  const missing = chosen !== null && chosen !== '' && !usable.some((i) => i.pack?.id === chosen)
  return (
    <fieldset className="prompt-packs save-field" data-place="promptPackId" aria-describedby={said.isWaiting ? 'prompt-pack-wait' : undefined}>
      <legend>Prompt pack</legend>
      <SaveMark id="prompt-pack-wait" {...said} />
      <label className="radio">
        <input type="radio" name="prompt-pack" value="" checked={chosen === ''} onChange={() => onChoose('', '')} />
        <span>No pack</span>
      </label>
      {missing && (
        <p className="note" role="status">
          The chosen pack ({chosen}) is not in the folder or no longer passes its check, so its lines are left out.
        </p>
      )}
      {changed !== null && (
        <p className="note" role="status">
          {changed} has changed since you chose it, so its lines are left out. Read it below, then choose it again.
        </p>
      )}
      {files.map((info) => {
        const id = info.pack?.id
        const removed = info.pack ? promptPackWarnings(info.pack, appTexts).length : 0
        const meta = [info.author ? `by ${plainText(info.author)}` : null].filter((p): p is string => p !== null)
        return (
          <div key={info.file} className={`prompt-pack${id === undefined ? ' is-invalid' : ''}${id !== undefined && id === chosen ? ' is-on' : ''}`}>
            {id !== undefined ? (
              <label className="radio">
                <input type="radio" name="prompt-pack" value={id} checked={id === chosen} onChange={() => onChoose(id, info.hash ?? '')} />
                <strong>{plainText(info.name)}</strong>
              </label>
            ) : (
              info.name !== info.file && <strong>{plainText(info.name)}</strong>
            )}
            <p className="muted small prompt-pack-meta">
              {meta.length > 0 && `${meta.join(' · ')} · `}
              <code>{plainText(info.file ?? '')}</code>
            </p>
            {info.problems.map((p) => (
              <p key={p} className="inline-error">
                {plainText(p)}
              </p>
            ))}
            {removed > 0 && (
              <p className="note" title="Lines that repeat the app's own text or start like a system message are never sent.">
                {removed} {plural(removed, 'line', 'lines')} removed from this pack
              </p>
            )}
            <PackText info={info} />
          </div>
        )
      })}
      {files.length === 0 && <p className="muted small">No prompt packs yet.</p>}
      {notes.map((n) => (
        <p key={n.id} className="muted small">
          {plainText(n.name)}
        </p>
      ))}
    </fieldset>
  )
}

const linesAt = (type: TicketSource): Place => ({ field: 'promptAdditions', part: type })

export function PromptsSection({ form, errors, change, type, setType }: Props) {
  const [previews, setPreviews] = useState<Partial<Record<TicketSource, PromptPreview>>>({})
  const [packs, setPacks] = useState<PromptPackInfo[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  // Every visit asks main again: the text depends on the Claude Code found, and pack files may have been edited.
  useEffect(() => {
    let live = true
    void (async () => {
      const list = await Promise.all(PROMPT_TYPES.map((t) => getApi().prompts.preview(t)))
      if (live) setPreviews(Object.fromEntries(list.map((p) => [p.type, p])))
      const found = await getApi().prompts.listPacks()
      if (live) setPacks(found)
    })().catch((err: unknown) => live && setLoadError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [])

  async function importPack(): Promise<void> {
    setBusy(true)
    setResult(null)
    try {
      const r = await getApi().prompts.importPack()
      if (r.turnedOff) {
        // Main turned it off: the form and the window's own copy both follow, as for the watcher switch (final review I1,
        // residual #2).
        change({ promptPackId: '', promptPackHash: '' })
        const current = useUi.getState().settings
        if (current) useUi.getState().setSettings(applySettingsPatch(current, { promptPack: null }))
      }
      if (r.ok) {
        const list = await getApi().prompts.listPacks()
        setPacks(list)
        const name = plainText(list.find((i) => i.pack?.id === r.id)?.name ?? r.id)
        // It replaced the chosen pack (saved, as above, or only picked here): new text is never used before it is read.
        const replaced = r.turnedOff === true || form.promptPackId === r.id
        if (replaced && !r.turnedOff) change({ promptPackId: '', promptPackHash: '' })
        setResult({
          ok: true,
          text: replaced
            ? `Imported ${name}. It replaced the pack in use, so that pack is off until you read it below and choose it again.`
            : `Imported ${name}. Read it below, then choose it to use it.`
        })
      } else if (!r.cancelled) {
        const off = r.turnedOff ? ' The pack in use was turned off first, so it stays off until you choose it again.' : ''
        setResult({ ok: false, text: `${plainText(r.reason)}${off}` })
      }
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const { hasTeams } = useWhatIsRead()
  const lines = useSaid(linesAt(type))
  const label = PROMPT_TYPE_LABEL[type]
  const preview = previews[type]
  const style = preview?.style ?? previews.manual?.style
  const chosenInfo = (packs ?? []).find((i) => i.pack !== undefined && i.pack.id === form.promptPackId)
  // Chosen with other text than the folder holds now (edited or re-imported since, or chosen before hashes were
  // saved): sessions leave it out, so it is shown as not chosen until it is read and chosen again.
  const changed = chosenInfo !== undefined && chosenInfo.hash !== form.promptPackHash
  // Nothing shows as chosen then, so either No pack or the pack read again can be picked.
  const chosen = changed ? null : form.promptPackId
  const pack = changed ? undefined : chosenInfo?.pack
  const additions = form.promptAdditions[type]
  // The same composition main writes for a session: the pack's own block, then the user's lines, fenced.
  const text = preview ? composePrompt(preview.appText, { pack: pack && { name: pack.name, text: pack.additions[type] }, user: additions }) : null
  const leftOut = ownLines(additions, preview?.appText ?? '').dropped
  const appTexts = Object.fromEntries(Object.values(previews).map((p) => [p.type, p.appText]))

  return (
    <section className="settings-section" aria-labelledby="settings-prompts">
      <h2 id="settings-prompts">Prompts</h2>
      <p className="muted small">
        What the app adds to each ticket session, word for word. The app&apos;s own lines always come first. Your lines come after “{ADDITIONS_DELIMITER}”. A prompt
        pack&apos;s lines come before them, under the pack&apos;s own name, each with &gt; before it.{hasTeams && ' A ticket from Teams gets the text and your lines for Slack tickets, with "Teams" where it says "Slack".'}
      </p>
      {loadError && (
        <p className="inline-error" role="alert">
          {loadError}
        </p>
      )}
      <div className="form settings-form">
        <div className="field-group">
          <CheckField place={{ field: 'readableStyle' }} label="Readable output for ticket sessions" checked={form.readableStyle} onCheck={(readableStyle) => change({ readableStyle })} />
          <span className="muted small">Short Doing / Found / Next blocks, numbered plans, a 3-line digest after a long turn, and one status line at the end of each turn.</span>
          {style &&
            (style.perSession ? (
              <span className="muted small">{form.readableStyle ? 'On for every ticket session.' : 'Off: ticket sessions use your own output style.'}</span>
            ) : (
              <>
                <span className="muted small">This Claude Code cannot be started with it, so ticket sessions use your own output style.</span>
                <span className="small">
                  Turn it on with <code>/output-style {style.id}</code>
                </span>
              </>
            ))}
          {style && (
            <details className="prompt-style">
              <summary>Show the style&apos;s text</summary>
              <pre className="prompt-text" aria-label="Readable output style">
                {style.text}
              </pre>
            </details>
          )}
        </div>

        <div className="prompt-type" data-tour="prompts">
          <span className="muted small">Ticket type</span>
          <PresetSwitch label="Ticket type" value={type} options={TYPE_OPTIONS} onChange={(id) => isType(id) && setType(id)} />
        </div>
        <div className="field-group">
          <div className="save-field">
            <label className="field">
              <span>Your lines for {label} tickets</span>
              <textarea
                data-place={placeId(linesAt(type))}
                value={additions}
                onChange={(e) => change({ promptAdditions: { ...form.promptAdditions, [type]: e.target.value } })}
                rows={3}
                spellCheck
                placeholder="Added after the app's lines, for this ticket type only"
                aria-invalid={additions.length > PROMPT_ADDITION_MAX}
                aria-describedby={lines.isWaiting ? 'prompt-lines-wait' : undefined}
              />
            </label>
            <SaveMark id="prompt-lines-wait" {...lines} />
          </div>
          <span className="muted small">
            {additions.length} / {PROMPT_ADDITION_MAX} characters
          </span>
          {errors.promptAdditions[type] && (
            <span className="inline-error field-error" role="alert">
              {errors.promptAdditions[type]}
            </span>
          )}
          {leftOut.length > 0 && (
            <>
              <span className="note">Left out of your lines, as the app already says the same:</span>
              <pre className="prompt-text" aria-label="Lines of yours that are left out">
                {leftOut.join('\n')}
              </pre>
            </>
          )}
        </div>
        <div className="field-group">
          <span className="muted small">Exact text for a {label} ticket (an example ticket; yours has its own key, title and link):</span>
          <pre className="prompt-text prompt-full" aria-label={`Prompt for ${label} tickets`}>
            {text ?? 'Loading…'}
          </pre>
          {preview && (
            <>
              <span className="muted small">With No repo copy, these lines come before the summary instructions:</span>
              <pre className="prompt-text" aria-label="Lines added with No repo copy">
                {preview.noCopyLines}
              </pre>
              <span className="muted small">These are left out then, as such a session changes nothing:</span>
              <pre className="prompt-text" aria-label="Lines left out with No repo copy">
                {`${preview.scopeLine}\n${preview.impactLines}`}
              </pre>
            </>
          )}
        </div>
        <div className="field-group" data-tour="skills">
          <h3 id="settings-skills" className="theme-files-title">
            Skills
          </h3>
          <p className="muted small">
            They come with the app and tell Claude how to go about one kind of work. Claude picks one by the words beside its name. A skill of yours or of the repo for
            the same work goes first, except for trace-impact, which the app&apos;s lines ask for. No skill gives Claude a new permission.
          </p>
          {preview && (
            <ul className="prompt-skills" aria-labelledby="settings-skills">
              {preview.skills.map((skill) => (
                <li key={skill.name}>
                  <details className="prompt-style">
                    <summary>
                      <strong>{skill.name}</strong> {skill.when}
                    </summary>
                    <pre className="prompt-text" aria-label={`Skill ${skill.name}`}>
                      {skill.text}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </div>

        <h3 id="settings-prompt-packs" className="theme-files-title">
          Prompt packs
        </h3>
        <p className="muted small">
          A prompt pack is a JSON file of extra lines per ticket type, at most 16 KB. Read it below before you choose it: its lines only ever come after the app&apos;s.
          Imported files are copied into the app&apos;s prompt packs folder and checked again each time they are used.
        </p>
        <div className="settings-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void importPack()}>
            Import prompt pack…
          </button>
        </div>
        {result && (
          <p className={result.ok ? 'settings-ok' : 'inline-error'} role={result.ok ? 'status' : 'alert'}>
            {result.text}
          </p>
        )}
        {packs !== null && (
          <PackPicker
            infos={packs}
            chosen={chosen}
            changed={changed ? plainText(chosenInfo.name) : null}
            appTexts={appTexts}
            onChoose={(id, hash) => change({ promptPackId: id, promptPackHash: hash })}
          />
        )}
      </div>
    </section>
  )
}
