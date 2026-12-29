// "Waiting for you": every question of every session, the oldest first (docs/architecture/questions.md).
import { EmptyState } from '../onboarding/EmptyState'
import { useMinuteClock } from '../util/useMinuteClock'
import { QuestionCard } from './QuestionCard'
import { useWaiting } from './questionsStore'

export function QuestionsView() {
  const all = useWaiting()
  const now = useMinuteClock()
  const arrangement = all.map((w) => `${w.ticket.id} ${w.q.id} ${w.held?.id ?? ''} ${w.q.answered?.said ?? ''}`).join('\n')
  return (
    <div className="questions" tabIndex={-1}>
      <div className="dash-header">
        <h1 className="dash-title">Waiting for you</h1>
      </div>
      {all.length === 0 ? (
        <EmptyState
          eyebrow="00 ——— QUESTIONS"
          title="Nothing is waiting for you."
          body="When Claude asks something in any session, it stands here: whether it may run a command or change a file, a question of its own, or a plan. In Claude Code's auto mode few questions come, as Claude Code decides most of them itself."
        />
      ) : (
        <div className="question-list">
          {all.map((w) => (
            <QuestionCard key={`${w.ticket.id} ${w.q.id}`} waiting={w} now={now} arrangement={arrangement} />
          ))}
        </div>
      )}
    </div>
  )
}
