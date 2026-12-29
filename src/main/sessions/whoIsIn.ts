// Who still works in a folder that is to go without anybody looking at it (git/doneFolder.ts): programs, such as a terminal of the user's or a server
// that a session has left running, and sessions of Claude Code that the app has not started. It only asks, and ends nothing.
import { execFile } from 'node:child_process'
import { sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { plainText } from '@shared/sanitize'
import type { ListSessions } from '../claude/sessionList'
import { realPathOf } from '../git/worktrees'
import { isProcess } from './openElsewhere'

/** Each gives why the folder must stay, in words that can stand behind "Its folder stays:". In doubt it must. Neither rejects. */
export interface WhoIsIn {
  claude(folder: string): Promise<string | undefined>
  programs(folder: string): Promise<string | undefined>
}

const NO_WORD = { claude: 'nobody can tell whether Claude Code is still open in it', programs: 'nobody can tell whether a program still runs in it' }
/** Where there is nobody to ask. */
export const ASKS_NOBODY: WhoIsIn = { claude: async () => NO_WORD.claude, programs: async () => NO_WORD.programs }

const LSOF = '/usr/sbin/lsof'
/** Nobody waits for the answer, and the Mac may be busy. */
const ASK_MS = 10_000
/** After this a program is asked for again: git, or a formatter of an editor, is there for a moment only. */
const AGAIN_MS = 1000

/** The programs of this user with the folder that each works in. Rejects when that is not all of them. */
function allPrograms(lsof: string): Promise<Array<{ pid: number; name: string; cwd: string }>> {
  return new Promise((resolve, reject) => {
    // Without these words for the letters it would write those outside of ASCII in another way.
    const env = { ...process.env, LC_ALL: 'en_US.UTF-8' }
    execFile(lsof, ['+c0', '-nP', '-w', '-a', '-d', 'cwd', '-u', String(process.getuid?.() ?? ''), '-Fpcn'], { env, timeout: ASK_MS, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      const found: Array<{ pid: number; name: string; cwd: string }> = []
      let pid = 0
      let name = ''
      for (const line of stdout.split('\n')) {
        const said = line.slice(1)
        if (line.startsWith('p')) [pid, name] = [Number(said), '']
        else if (line.startsWith('c')) name = said
        else if (line.startsWith('n')) found.push({ pid, name, cwd: said })
      }
      // It ends with an error for a trifle too. An answer without this very program is none.
      if (err?.killed || !found.some((p) => p.pid === process.pid)) reject(err ?? new Error('lsof said nothing'))
      else resolve(found)
    })
  })
}

export function createWhoIsIn({ list, isThere = isProcess, lsof = LSOF, againMs = AGAIN_MS }: { list: ListSessions; isThere?(pid: number): boolean; lsof?: string; againMs?: number }): WhoIsIn {
  const isIn = (cwd: string, root: string): boolean => cwd === root || cwd.startsWith(root + sep)
  return {
    async claude(folder) {
      const root = await realPathOf(folder)
      const all = await list(ASK_MS)
      if (!all.ok) return all.hasNoList ? undefined : NO_WORD.claude
      // One in the background without a process is listed only while it is at work or waits for him.
      const lives = ({ pid }: { pid?: number }): boolean => pid === undefined || isThere(pid)
      for (const s of [...all.sessions, ...all.unnamed.map((u) => ({ ...u, kind: 'interactive' as const }))]) {
        if (lives(s) && isIn(await realPathOf(s.cwd), root)) return s.kind === 'background' ? 'Claude Code works in it in the background' : 'Claude Code is open in it in a terminal'
      }
      return all.isWhole ? undefined : NO_WORD.claude
    },

    async programs(folder) {
      try {
        const root = await realPathOf(folder)
        // Such a letter comes back written in another way.
        if (/[\\\p{C}]/u.test(root)) throw new Error('A name that lsof does not write as it is')
        const inIt = async (): Promise<Map<number, string>> => new Map((await allPrograms(lsof)).filter((p) => isIn(p.cwd, root)).map((p) => [p.pid, p.name]))
        const first = await inIt()
        if (first.size === 0) return undefined
        await sleep(againMs)
        const still = [...(await inIt())].filter(([pid]) => first.has(pid)).map(([, name]) => plainText(name))
        if (still.length === 0) return undefined
        return still.length === 1 ? `${still[0]} still runs in it` : `${still.length} programs still run in it, such as ${still[0]}`
      } catch {
        return NO_WORD.programs
      }
    }
  }
}
