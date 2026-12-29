import { useCallback, useEffect, useState } from 'react'
import type { ReadBody } from '@shared/diff'
import { errorMessage, getApi } from '../../api'

export interface OpenFile {
  body: ReadBody | null
  error: string | null
  /** Shows a large one all the same. */
  showWhole(): void
}

/** The lines of the open file. Read again with each new list (`version`); until then, and when nothing changed, what is shown stays the same object. */
export function useFile(ticketId: string, on: string, path: string | undefined, version: unknown): OpenFile {
  const key = path === undefined ? undefined : `${ticketId}\n${on}\n${path}`
  const [found, setFound] = useState<{ key: string; body: ReadBody | null; error: string | null } | null>(null)
  const [wholeKeys, setWholeKeys] = useState<readonly string[]>([])
  const isWhole = key !== undefined && wholeKeys.includes(key)
  useEffect(() => {
    if (key === undefined || path === undefined) return
    let isOver = false
    getApi()
      .diff.file(ticketId, on, path, isWhole)
      .then(
        (body) => !isOver && setFound((was) => (was?.key === key && was.error === null && JSON.stringify(was.body) === JSON.stringify(body) ? was : { key, body, error: null })),
        (err: unknown) => !isOver && setFound((was) => ({ key, body: was?.key === key ? was.body : null, error: errorMessage(err) }))
      )
    return () => {
      isOver = true
    }
  }, [ticketId, on, path, key, isWhole, version])
  const showWhole = useCallback(() => key !== undefined && setWholeKeys((all) => [...all, key]), [key])
  return { body: found?.key === key ? (found?.body ?? null) : null, error: found?.key === key ? (found?.error ?? null) : null, showWhole }
}
