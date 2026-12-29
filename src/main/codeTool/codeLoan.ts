// The tool `code` for a run beside the sessions (a side conversation, a drawing of the board): it borrows a token that opens this one tool for one
// folder. The token stands in a file for `--mcp-config` that only the user can read, as a command line is there for everybody on the Mac.
import { randomBytes, randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { CODE_SERVER } from '@shared/codeTool'
import type { EventServer } from '../server/eventServer'
import type { CodeOf } from '../server/mcpTools'
import { writeText } from '../store/files'

export interface CodeLoan {
  configFile: string
  /** The run is gone. Again: nothing. Never rejects. */
  end(): Promise<void>
}
/** Undefined where the tool is not offered, and when it cannot be lent: a run goes on without it. Never rejects. */
export type LendCode = (of: CodeOf) => Promise<CodeLoan | undefined>

/** `dir`: a folder for these files alone. What a crash has left in it is taken away; those tokens have ended with the app. */
export function createCodeLender(d: { dir: string; server: Pick<EventServer, 'port' | 'registerReader' | 'revokeSession'>; isOffered(repo: string): Promise<boolean>; onError(e: unknown): void }): LendCode {
  let ready: Promise<unknown> | undefined
  return async (of) => {
    if (!(await d.isOffered(of.repo))) return undefined
    const token = randomBytes(32).toString('hex')
    const configFile = join(d.dir, `${randomUUID()}.json`)
    const server = { type: 'http', url: `http://127.0.0.1:${d.server.port}/mcp`, headers: { Authorization: `Bearer ${token}` } }
    try {
      await (ready ??= rm(d.dir, { recursive: true, force: true }).catch(d.onError))
      await writeText(configFile, JSON.stringify({ mcpServers: { [CODE_SERVER]: server } }))
    } catch (e) {
      d.onError(e)
      return undefined
    }
    d.server.registerReader(token, of)
    let isOver = false
    return {
      configFile,
      async end() {
        if (isOver) return
        isOver = true
        d.server.revokeSession(token)
        await rm(configFile, { force: true }).catch(d.onError)
      }
    }
  }
}
