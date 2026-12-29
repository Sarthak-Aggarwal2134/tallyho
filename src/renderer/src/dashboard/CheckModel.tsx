import { useRef, useState } from 'react'
import { isSmall, SMALL } from '@shared/checkModel'
import { COURIER } from '@shared/checkWays'
import { saveSettings } from '../settings/saveSettings'
import { useUi } from '../store'
import { refusedModelText, smallerText } from '../watcher/watcherText'

/**
 * That the small model is enough, once, to somebody whose checks run on another one; and that Claude Code did not take the small one. The
 * first only when a check has shown that Claude just makes the calls here: where it copies, the setting saves nothing.
 */
export function CheckModel() {
  const settings = useUi((s) => s.settings)
  const runs = useUi((s) => s.watcherRuns)
  const line = useRef<HTMLParagraphElement>(null)
  const [said, setSaid] = useState('')
  const [error, setError] = useState<string | null>(null)
  const last = runs.find((r) => r.outcome !== 'running')
  const mayOffer = settings !== null && !settings.watcherModelKept && !isSmall(settings.watcherModel) && runs.some((r) => r.way?.slack === COURIER || r.way?.jira === COURIER)
  const refused = isSmall(settings?.watcherModel) ? last?.refusedModel : undefined
  const answer = async (patch: { watcherModel: string } | { watcherModelKept: true }, then: string): Promise<void> => {
    setError(null)
    try {
      await saveSettings(patch, { optimistic: false })
      setSaid(then)
      // The button is gone after it.
      line.current?.focus()
    } catch (err) {
      setError(`This could not be saved: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return (
    <div className="watcher-model">
      {/* Always there: a screen reader hears only what changes in it. */}
      <p ref={line} role="status" tabIndex={-1} className="muted" data-testid="check-model">
        {mayOffer ? smallerText(settings.watcherModel) : refused !== undefined ? refusedModelText(refused) : said}
      </p>
      {mayOffer && (
        <div className="watcher-buttons">
          <button type="button" className="btn" onClick={() => void answer({ watcherModel: SMALL }, 'The next check runs on Haiku.')}>
            Use Haiku
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void answer({ watcherModelKept: true }, 'The model stays. You can change it in Settings, under Watcher.')}>
            Keep mine
          </button>
        </div>
      )}
      {error !== null && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
