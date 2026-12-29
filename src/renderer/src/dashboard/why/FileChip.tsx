import type { JSX } from 'react'
import type { SummaryLink } from '@shared/summary'
import { plainText } from '@shared/sanitize'
import { errorMessage, getApi } from '../../api'
import { isAbsolutePath } from '../agentsGraph'

/**
 * Where a file link opens: an absolute path as it is; a relative one (Claude writes paths from the repository root) inside
 * the ticket's worktree, or its repo for a ticket without one. Main still checks that it stays inside an allowed folder.
 */
export function resolveLinkPath(path: string, base: string | undefined): string | null {
  if (isAbsolutePath(path)) return path
  if (!base) return null
  return `${base.replace(/\/+$/, '')}/${path.replace(/^(\.\/)+/, '')}`
}

/** Opens it in the user's editor (I9), or says why not. */
export function openLinkedFile({ path, line: at }: Pick<SummaryLink, 'path' | 'line'>, base: string | undefined, onError: (message: string | null) => void): void {
  const name = plainText(path)
  onError(null)
  const target = resolveLinkPath(path, base)
  if (target === null) return onError(`Couldn't open ${name}: start the ticket first, so it has a folder`)
  const line = at !== undefined && Number.isInteger(at) && at >= 1 ? at : undefined
  getApi()
    .system.openFile(target, line)
    .catch((err: unknown) => onError(`Couldn't open ${name}: ${errorMessage(err)}`))
}

/** A file the summary points at; clicking opens it. The label is cleaned, the opened path is not. */
export function FileChip({ link, base, onError }: { link: SummaryLink; base: string | undefined; onError(message: string | null): void }): JSX.Element {
  const name = plainText(link.path)
  const label = link.line !== undefined ? `${name}:${link.line}` : name
  const open = (): void => openLinkedFile(link, base, onError)
  return (
    <button type="button" className="chip" title={`Open ${label}`} onClick={open}>
      {label}
    </button>
  )
}
