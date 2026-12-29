import { useEffect, useRef, useState, type RefObject } from 'react'
import { MAX_IMAGE_BYTES, MAX_PASTED_IMAGES, PASTE_REFUSED, type PasteResult } from '@shared/ipc'
import { errorMessage, getApi } from '../api'
import { selectRunning, useUi, type UiState } from '../store'
import { ignoreHeldKey } from './presses'

const NOTE_MS = 5000
/** Chromium repeats dragover every few hundred ms, also while the pointer rests: after this long without one, the drag is over. */
const DRAG_GONE_MS = 1000

interface TerminalArea {
  /** Holds the terminals: a paste in one of them comes through here first. */
  hostRef: RefObject<HTMLElement | null>
  /** Where a drop is one on the terminal. */
  bodyRef: RefObject<HTMLElement | null>
  /** The ticket at hand, or null when it can have no terminal. Of several columns it is the active one. */
  ticketId: string | null
  /** The tickets that stand beside each other; empty while one has the page. */
  columns: string[]
  /** The terminal area is on screen: not folded, and not behind the dashboard. */
  open: boolean
  /** Pastes text as xterm does. */
  pasteText(ticketId: string, text: string): void
  /** Gives the terminal of the ticket at hand the keyboard. */
  focus(): void
}

/** It has a session that can take files. Without one a drop only says why. */
export const takesFiles = (s: UiState, id: string): boolean => s.tickets[id]?.sessionId !== undefined && selectRunning(s, id) !== false && s.startProblem[id] === undefined
/** The ticket whose terminal or column holds the element. */
const ticketAt = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest<HTMLElement>('[data-ticket]')?.dataset['ticket'] ?? null) : null)

/** What the terminal says about a paste or a drop. `key` is new each time, so that the same words are announced again. */
interface Note {
  key: number
  text: string
}

/** Main refuses too many or too large ones, after what matters more: it gets just enough of them to see it. */
async function sendImages(ticketId: string, images: File[]): Promise<PasteResult> {
  const some = images.slice(0, MAX_PASTED_IMAGES + 1).map((f) => f.slice(0, MAX_IMAGE_BYTES + 1).arrayBuffer())
  return getApi().terminal.pasteImage(ticketId, ...(await Promise.all(some)).map((b) => new Uint8Array(b)))
}

/** Files copied in Finder. The bridge itself can throw, and then the rule for text and images decides. */
function copiedInFinder(files: File[]): boolean {
  try {
    return files.length > 0 && getApi().terminal.onDisk(files)
  } catch {
    return false
  }
}

/** The refusals that hold for the text behind a paste too. */
const STOPS_TEXT: string[] = [PASTE_REFUSED.trustQuestion, PASTE_REFUSED.notRunning]
const hasEnded = (ticketId: string): boolean => selectRunning(useUi.getState(), ticketId) === false

/** Files, and not a selection of text: only a drop shows which files. */
const filesOf = (e: DragEvent): DataTransfer | null => (e.dataTransfer?.types.includes('Files') ? e.dataTransfer : null)

/** The way of a drop, for the files chosen for this ticket with "Attach" (Attach.tsx). A window has one terminal area, which sets it. */
const chosen: { send?: (ticketId: string, files: File[]) => void } = {}

/**
 * The Mac's window for choosing files. Its input hangs on the page and not beside the button, which can be gone before the person has
 * chosen: what is chosen goes to the ticket whose button was pressed. Each press has a new one, so the same file can be chosen again.
 */
export function chooseFiles(ticketId: string): void {
  document.querySelector('.attach-input')?.remove()
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.hidden = true
  input.className = 'attach-input'
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])]
    input.remove()
    if (files.length > 0) chosen.send?.(ticketId, files)
  })
  input.addEventListener('cancel', () => input.remove())
  document.body.append(input)
  input.click()
}

/**
 * Images and files from the clipboard, and files dropped on the terminal, go to Claude Code by way of main, which pastes
 * their paths, or says why not.
 * Nowhere in the window does a dropped file open. Each goes to the ticket whose terminal it was meant for when it came, whichever is at
 * hand by the time main has it. `over`: the ticket over whose terminal files are being dragged, if it takes them. `notes`: what there
 * is to say, for each ticket on screen.
 */
export function useDropAndPaste(area: TerminalArea): { over: string | null; notes: Record<string, Note> } {
  const now = useRef(area)
  now.current = area
  const [over, setOver] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, Note>>({})

  useEffect(() => {
    const host = now.current.hostRef.current
    if (!host) return
    /**
     * Each terminal's last paste that is still on its way; the next one waits for it, so they arrive in the order in which
     * they were made. It resolves to why text behind it must stay out, which holds until a paste goes in again.
     */
    const last = new Map<string, Promise<string | undefined>>()
    let told = 0
    let dragGone: ReturnType<typeof setTimeout> | undefined

    const tell = (ticketId: string, text: string): void => {
      const key = ++told
      setNotes((all) => ({ ...all, [ticketId]: { key, text } }))
    }

    function inTurn(ticketId: string, paste: (stopped: string | undefined) => Promise<string | undefined>): void {
      const turn = (last.get(ticketId) ?? Promise.resolve(undefined)).then((stopped) =>
        paste(stopped).catch((err: unknown) => {
          tell(ticketId, errorMessage(err))
          return stopped
        })
      )
      last.set(ticketId, turn)
      void turn.then(() => {
        if (last.get(ticketId) === turn) last.delete(ticketId)
      })
    }

    const sendInTurn = (ticketId: string, send: () => Promise<PasteResult>): void =>
      inTurn(ticketId, async (stopped) => {
        const result = await send()
        if (result.ok) return undefined
        tell(ticketId, result.reason)
        return STOPS_TEXT.includes(result.reason) ? result.reason : stopped
      })
    const sendFiles = (ticketId: string, files: File[]): void => sendInTurn(ticketId, () => getApi().terminal.dropFiles(ticketId, files))

    chosen.send = (ticketId, files) => {
      sendFiles(ticketId, files)
      if (ticketId !== now.current.ticketId || !takesFiles(useUi.getState(), ticketId)) return
      // An Enter that is still down from the Mac's window must not send the draft.
      ignoreHeldKey()
      now.current.focus()
    }

    // Before xterm, whose own listener stops the event. The clipboard can only be read during the event.
    const onPaste = (e: ClipboardEvent): void => {
      const { ticketId: atHand, pasteText } = now.current
      const ticketId = ticketAt(e.target) ?? atHand
      if (ticketId === null || !e.clipboardData) return
      const files = [...e.clipboardData.files]
      // These have their names beside them as text. No picture that comes along with copied text is on disk.
      const copied = copiedInFinder(files)
      // Text is what xterm would paste. A cell or a piece of a page often brings a picture along.
      const text = e.clipboardData.getData('text/plain')
      const images = text === '' ? files.filter((f) => f.type.startsWith('image/')) : []
      if (!copied && images.length === 0 && (text === '' || !last.has(ticketId) || hasEnded(ticketId))) return
      e.preventDefault()
      e.stopPropagation()
      if (copied) sendFiles(ticketId, files)
      else if (images.length > 0) sendInTurn(ticketId, () => sendImages(ticketId, images))
      else {
        inTurn(ticketId, async (stopped) => {
          if (stopped === PASTE_REFUSED.notRunning || hasEnded(ticketId)) tell(ticketId, PASTE_REFUSED.textLost)
          else if (stopped === undefined) pasteText(ticketId, text)
          return stopped
        })
      }
    }

    /** The ticket whose terminal the pointer is on. On a line between two columns it is on none. */
    const under = (e: DragEvent): string | null => {
      const { open, bodyRef, ticketId, columns } = now.current
      if (!open || !(e.target instanceof Node) || !bodyRef.current?.contains(e.target)) return null
      return columns.length > 0 ? ticketAt(e.target) : ticketId
    }
    const showOver = (ticketId: string | null): void => {
      clearTimeout(dragGone)
      // A drag that is cancelled need not send a last event.
      if (ticketId !== null) dragGone = setTimeout(() => setOver(null), DRAG_GONE_MS)
      setOver(ticketId)
    }
    /** Over a new place Chromium first sends a dragenter alone. */
    const onDragOver = (e: DragEvent): void => {
      const data = filesOf(e)
      if (!data) return
      e.preventDefault()
      const ticketId = under(e)
      data.dropEffect = ticketId !== null ? 'copy' : 'none'
      showOver(ticketId)
    }
    /** Out of the window. Within it, the new place has had its dragenter by now. */
    const onDragLeave = (e: DragEvent): void => {
      if (!e.relatedTarget) showOver(null)
    }
    const onDrop = (e: DragEvent): void => {
      const data = filesOf(e)
      if (!data) return
      e.preventDefault()
      showOver(null)
      const ticketId = under(e)
      if (ticketId === null) return
      sendFiles(ticketId, [...data.files])
      // Now, and not when main has answered: by then the person may type somewhere else. A file for another column leaves the keyboard
      // where it is.
      if (ticketId === now.current.ticketId && takesFiles(useUi.getState(), ticketId)) now.current.focus()
    }

    host.addEventListener('paste', onPaste, true)
    window.addEventListener('dragenter', onDragOver)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      clearTimeout(dragGone)
      delete chosen.send
      host.removeEventListener('paste', onPaste, true)
      window.removeEventListener('dragenter', onDragOver)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  // A note is its ticket's own, and its time begins when it is on screen: the answer can come after a switch to another one.
  const { ticketId, columns, open } = area
  const onScreen = !open ? [] : columns.length > 0 ? columns : ticketId !== null ? [ticketId] : []
  const shown = Object.fromEntries(onScreen.flatMap((id) => (notes[id] ? [[id, notes[id]] as const] : [])))
  const keys = Object.values(shown)
    .map((n) => n.key)
    .join(' ')
  const timed = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const now = new Set(keys.split(' ').filter(Boolean).map(Number))
    for (const [key, timer] of timed.current) {
      if (now.has(key)) continue
      clearTimeout(timer)
      timed.current.delete(key)
    }
    for (const key of now) {
      if (timed.current.has(key)) continue
      const end = (): void => setNotes((all) => Object.fromEntries(Object.entries(all).filter(([, n]) => n.key !== key)))
      timed.current.set(key, setTimeout(end, NOTE_MS))
    }
  }, [keys])
  useEffect(() => {
    const timers = timed.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const canTake = useUi((s) => over !== null && takesFiles(s, over))
  return { over: open && canTake && onScreen.includes(over ?? '') ? over : null, notes: shown }
}
