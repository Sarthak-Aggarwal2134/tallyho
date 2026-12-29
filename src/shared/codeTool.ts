// The tool `code`: what Claude Code in the app's sessions asks the code index (src/main/codeIndex/tell.ts answers, src/main/codeTool/ stands between).
import { APP_TOOL_PREFIX } from './watcherTools'

export const CODE_ASKS = ['find', 'users', 'uses', 'path', 'outline'] as const

export interface CodeAsk {
  ask: (typeof CODE_ASKS)[number]
  /** A name, `Store.load`, a file, a folder, or a place such as `src/a.ts:120`. */
  name: string
  /** For `path`: the other end. */
  to?: string | undefined
  /** Only what is in this folder. */
  in?: string | undefined
}

/** `hasNoCode`: there is nothing in this folder that the index can read. */
export interface Told {
  text: string
  hasNoCode?: true
}

/** By its whole name, the same in every run that has it: a side conversation goes on with what the main session has called. */
export const CODE_TOOL = `${APP_TOOL_PREFIX}code`
/** Where a run gets it without the app's plugin, its server has the name that makes the same of it. */
export const CODE_SERVER = APP_TOOL_PREFIX.slice('mcp__'.length, -'__'.length)
