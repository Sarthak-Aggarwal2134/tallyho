// The part of a dialog for an issue in Jira: the project, the type, and whatever Jira wants for that. It is read when Jira is picked,
// and the title and the description can be written meanwhile.
import type { ReactNode } from 'react'
import type { JiraField, JiraNewWay } from '@shared/newTicket'
import { relativeTime } from '../util/time'
import { jiraNow, newTicketForm, projectId, type TicketForm } from './newTicketStore'
import { OptionPicker } from './OptionPicker'

/** So many options a menu of the system can show well. */
const MAX_IN_MENU = 30

function Field({ field, value, setValue, isDisabled }: { field: JiraField; setValue: TicketForm['setValue']; value: string | string[] | undefined; isDisabled: boolean }) {
  const { id, name, kind, options = [], hasDefault, isPart, isLong } = field
  const text = typeof value === 'string' ? value : ''
  const note = isPart && <span className="field-hint">The app could not read all of these. The rest is in Jira.</span>
  const label = hasDefault ? `${name} (optional)` : name
  if (kind === 'many' || (kind !== 'text' && options.length > MAX_IN_MENU)) {
    const chosen = Array.isArray(value) ? value : text === '' ? [] : [text]
    return (
      <>
        <OptionPicker name={label} options={options} chosen={chosen} isDisabled={isDisabled} onChange={(ids) => setValue(id, kind === 'many' ? ids : (ids.at(-1) ?? ''))} />
        {note}
      </>
    )
  }
  const its = { value: text, disabled: isDisabled }
  return (
    <label className="field">
      <span>{label}</span>
      {kind === 'one' || kind === 'priority' ? (
        <select {...its} onChange={(e) => setValue(id, e.target.value)}>
          <option value="">{hasDefault ? 'As Jira has it' : 'Choose…'}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      ) : isLong ? (
        <textarea rows={3} {...its} onChange={(e) => setValue(id, e.target.value)} />
      ) : (
        <input type={kind === 'date' ? 'date' : 'text'} inputMode={kind === 'number' ? 'decimal' : undefined} autoComplete="off" {...its} onChange={(e) => setValue(id, e.target.value)} />
      )}
      {note}
    </label>
  )
}

/** `form`: whose fields these are. `children`: what stands below the project and the type. */
export function JiraFields({ way, isDisabled, form: its = newTicketForm, children }: { way: Extract<JiraNewWay, { ok: true }>; isDisabled: boolean; form?: TicketForm; children?: ReactNode }) {
  const s = its.use()
  const { types, typeId, form, shown, isReading, values } = jiraNow(s)
  const severalSites = new Set(way.projects.map((p) => p.site)).size > 1
  const problem = types?.is === 'failed' ? types.reason : form?.is === 'failed' ? form.reason : undefined
  return (
    <div className="jira-new">
      <div className="jira-new-where">
        <label className="field">
          <span>Project</span>
          <select value={s.project ? projectId(s.project) : ''} disabled={isDisabled} onChange={(e) => way.projects.filter((p) => projectId(p) === e.target.value).forEach(its.pickProject)}>
            {way.projects.map((p) => (
              <option key={projectId(p)} value={projectId(p)}>
                {severalSites ? `${p.key} (${p.site})` : p.key}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Type</span>
          <select value={types?.is === 'read' ? typeId : ''} disabled={isDisabled || types?.is !== 'read'} onChange={(e) => its.pickType(e.target.value)}>
            {types?.is !== 'read' && <option value="">{types?.is === 'failed' ? 'Not read' : 'Reading…'}</option>}
            {types?.is === 'read' &&
              types.types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      {children}
      {shown?.fields.map((f) => <Field key={f.id} field={f} value={values[f.id]} setValue={its.setValue} isDisabled={isDisabled} />)}
      <div className="jira-new-read">
        <span role="status">
          {isReading
            ? `Reading what Jira wants${way.via === 'claude' ? ', through your Claude Code. This takes a few seconds' : ''}. You can write meanwhile.`
            : shown
              ? `It is assigned to you. What Jira wants was read ${relativeTime(shown.readAt, Date.now())}.`
              : ''}
        </span>
        {!isReading && (form !== undefined || problem !== undefined) && (
          <button type="button" className="btn btn-small btn-ghost" disabled={isDisabled} onClick={its.readAgain}>
            Read again
          </button>
        )}
      </div>
      {problem !== undefined && (
        <p className="inline-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
