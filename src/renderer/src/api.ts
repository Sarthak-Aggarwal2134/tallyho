import type { TdApi } from '@shared/ipc'

let override: TdApi | null = null

/** The only door to the main process; tests swap in a fake with `setApi`. */
export function getApi(): TdApi {
  return override ?? window.td
}

export function setApi(api: TdApi | null): void {
  override = api
}

/** Errors from IPC arrive as "Error invoking remote method ...: SomeError: message"; show just the message. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const m = /^Error invoking remote method '[^']*': (?:\w*Error: )?([\s\S]*)$/.exec(raw)
  return (m?.[1] ?? raw).trim()
}
