import { useEffect, useState } from 'react'
import { selectColumns, useUi } from '../store'
import { columnEdges } from '../terminal/columns'
import { openBeside } from '../terminal/rest'
import { carriedTicket, droppedTicket } from './dragRow'

/** Its place among the columns: before the first one whose middle is right of the pointer. */
function placeAt(x: number, width: number): number {
  const s = useUi.getState()
  const count = Math.max(1, selectColumns(s).length)
  const lines = [0, ...columnEdges(count, s.edges, width, s.minColumn), width]
  const next = lines.slice(1).findIndex((to, i) => x < (lines[i]! + to) / 2)
  return next < 0 ? count : next
}

/** Lies over the page, and not over the list, while a row is dragged, where the window has room for a second column: dropped there, the ticket opens beside. */
export function DropBeside() {
  const [dragged, setDragged] = useState<string | null>(null)
  const [isOver, setOver] = useState(false)
  useEffect(() => {
    const onStart = (e: globalThis.DragEvent): void => {
      const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row-id]') : null
      const { room, selectedId, out } = useUi.getState()
      const id = row?.dataset['rowId']
      // A moment later: a page that changes while the drag begins would end it.
      if (id !== undefined && room > 1 && id !== selectedId && !out.includes(id)) setTimeout(() => setDragged(id), 0)
    }
    const onEnd = (): void => {
      setTimeout(() => setDragged(null), 0)
      setOver(false)
    }
    window.addEventListener('dragstart', onStart)
    window.addEventListener('dragend', onEnd)
    // Dropped on a folder, the row is another element at once, and the browser tells the end of the drag to the one that is gone.
    window.addEventListener('drop', onEnd, true)
    return () => {
      window.removeEventListener('dragstart', onStart)
      window.removeEventListener('dragend', onEnd)
      window.removeEventListener('drop', onEnd, true)
    }
  }, [])
  // A row can go for other reasons too. While something is dragged the pointer tells of no move, so the first one says that it is over.
  useEffect(() => {
    if (dragged === null) return
    const onMove = (): void => setDragged(null)
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [dragged])

  if (dragged === null) return null
  return (
    <div
      className={`drop-beside${isOver ? ' is-over' : ''}`}
      onDragOver={(e) => {
        if (carriedTicket(e) === null) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        const id = droppedTicket(e)
        if (id === null || id !== dragged) return
        e.preventDefault()
        const box = e.currentTarget.getBoundingClientRect()
        openBeside(id, placeAt(e.clientX - box.left, box.width))
        setDragged(null)
      }}
    >
      Drop to open it beside
    </div>
  )
}
