/** A Claude Code session id is a UUID. Anything else must never reach `claude --resume`, where it could read as a flag or a path. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isSessionId = (s: string): boolean => s.length === 36 && SESSION_ID.test(s)
