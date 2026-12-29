import { useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { shorten } from '@shared/text'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { Icon } from '../shell/Icon'
import { isSidebarAway } from '../shell/sidebarPlace'
import { useUi } from '../store'
import { useAfterPress } from '../util/useAfterPress'
import { onPress } from './TodoButton'

/** A line that could not be saved. `inLine`: it is back in the line, to be sent again. */
interface Refused {
  id: number
  text: string
  reason: string
  inLine: boolean
}

interface State {
  text: string
  refused: Refused[]
}

/** How much of a refused line its message quotes. */
const QUOTED_CHARS = 60

const listeners = new Set<(text: string) => void>()
/** A to-do could not be saved while the sidebar is out of sight: for the window to say. The text waits in the line, or below it. */
export function onTodoNews(cb: (text: string) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
const wasNotAdded = (text: string, to = ''): string => `“${shorten(text, QUOTED_CHARS)}” was not added${to}.`

export interface TodoLine extends State {
  /** Something is in it that would be lost with the line, or the keyboard is there. */
  isInUse: boolean
  setText(text: string): void
  /** The keyboard comes into the line, or leaves it. */
  enter(): void
  leave(input: HTMLInputElement): void
  /** Saves what the line says, and leaves it empty for the next one. */
  send(): void
  tryAgain(refused: Refused): void
  dismiss(id: number): void
}

/**
 * What is typed in "Add a to-do…", and the lines that could not be saved. The list keeps it, as the line itself goes with its
 * section or behind a filter. The first refused one comes back into the line if that is empty, each other one is listed below it.
 */
export function useTodoLine(): TodoLine {
  const [state, setState] = useState<State>({ text: '', refused: [] })
  const [isFocused, setFocused] = useState(false)
  const afterPress = useAfterPress()

  const refuse = (text: string, reason: string): void =>
    setState((s) => {
      const inLine = s.text === ''
      const one: Refused = { id: Math.max(0, ...s.refused.map((r) => r.id)) + 1, text, reason, inLine }
      if (!inLine) return { ...s, refused: [...s.refused, one] }
      // What is said of the line stands right below it.
      return { text, refused: [one, ...s.refused.map((r) => ({ ...r, inLine: false }))] }
    })
  async function save(text: string): Promise<void> {
    try {
      useUi.getState().upsertTicket(await getApi().tickets.addTodo(text))
      say(['Added to To do'])
    } catch (err) {
      const reason = errorMessage(err)
      refuse(text, reason)
      if (isSidebarAway()) for (const cb of listeners) cb(`${wasNotAdded(text, ' to To do')} ${reason} The text is still in the sidebar.`)
    }
  }
  const dismiss = (id: number): void => setState((s) => ({ ...s, refused: s.refused.filter((r) => r.id !== id) }))

  return {
    ...state,
    isInUse: isFocused || state.text !== '' || state.refused.length > 0,
    enter: () => setFocused(true),
    // With no to-do left the section goes then, and what is below it moves up: not under a press on it.
    leave: (input) => afterPress(() => setFocused(document.activeElement === input)),
    // A refused one that is cleared by hand is not wanted any more.
    setText: (text) => setState((s) => ({ text, refused: text === '' ? s.refused.filter((r) => !r.inLine) : s.refused })),
    send() {
      const text = state.text.trim()
      if (text === '') return
      setState((s) => ({ text: '', refused: s.refused.filter((r) => !r.inLine) }))
      void save(text)
    },
    tryAgain({ id, text }) {
      dismiss(id)
      void save(text)
    },
    dismiss
  }
}

/** "Add a to-do…", the line at the top of the section. Enter saves what it says as a ticket of the user's own. */
export function AddTodo({ line: { text, refused, setText, enter, leave, send, tryAgain, dismiss } }: { line: TodoLine }) {
  const input = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const isRefused = refused.some((r) => r.inLine)

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    // While a word is being put together, as in Japanese, Enter only ends that word.
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    e.preventDefault()
    send()
  }
  /** Its message goes with the button, so the keyboard goes on in the line. */
  const press = (run: () => void): ((e: MouseEvent) => void) =>
    onPress(() => {
      run()
      input.current?.focus()
    })

  return (
    <div className="add-todo">
      <label className="add-todo-line">
        <Icon name="plus" size={12} />
        <input
          ref={input}
          className="add-todo-input"
          type="text"
          aria-label="Add a to-do"
          aria-invalid={isRefused || undefined}
          aria-describedby={isRefused ? errorId : undefined}
          placeholder="Add a to-do…"
          autoComplete="off"
          enterKeyHint="done"
          value={text}
          onFocus={enter}
          onBlur={(e) => leave(e.currentTarget)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </label>
      {refused.map((r) => (
        <div key={r.id} className="inline-error">
          <p id={r.inLine ? errorId : undefined} role="alert">
            {r.inLine ? r.reason : `${wasNotAdded(r.text)} ${r.reason}`}
          </p>
          {!r.inLine && (
            <div className="add-todo-refused">
              <button type="button" className="btn btn-small" onClick={press(() => tryAgain(r))}>
                Try again
              </button>
              <button type="button" className="btn btn-small btn-ghost" onClick={press(() => dismiss(r.id))}>
                Dismiss
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
