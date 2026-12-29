// A throwaway repo, a store and a session manager whose Claude Code is only written down: for what a launch gets, and where one may begin.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StartProblem } from '@shared/ipc'
import { defaultSettings, type RepoSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { git } from '../../src/main/git/git'
import { createSessionManager, type SessionManager, type SessionManagerDeps } from '../../src/main/sessions/sessionManager'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

export const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']

export interface Spawned {
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  pid: number
  print(chunk: string): void
  exit(code: number): void
}

export interface World {
  root: string
  repo: string
  store: TicketStore
  spawned: Spawned[]
  failures: Array<[string, StartProblem]>
  manager(extra?: Partial<SessionManagerDeps>): SessionManager
  settings(repo?: Partial<RepoSettings>): Promise<void>
  ticket(id: string, over?: Partial<Ticket>): Promise<Ticket>
  /** The system prompt that the last launch of this ticket got. */
  prompt(id: string): Promise<string>
  end(): Promise<void>
}

export async function sessionWorld(): Promise<World> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'td-world-')))
  const repo = join(root, 'repo')
  await mkdir(repo)
  await git(repo, ['init', '-b', 'main'])
  await writeFile(join(repo, 'a.txt'), 'a')
  await git(repo, ['add', '.'])
  await git(repo, [...ID, 'commit', '-m', 'init'])
  const store = createTicketStore(join(root, 'data'))
  const spawned: Spawned[] = []
  const failures: World['failures'] = []
  const managers: SessionManager[] = []
  let pid = 90_000
  return {
    root,
    repo,
    store,
    spawned,
    failures,
    manager(extra = {}) {
      const m = createSessionManager({
        store,
        claudeBinary: async () => '/bin/claude',
        caps: async () => detectCapabilities('2.1.358'),
        server: { port: 1, registerSession: () => undefined, revokeSession: () => undefined },
        pluginDir: join(root, 'plugin'),
        promptsDir: join(root, 'prompts'),
        now: () => Date.now(),
        prefillDelayMs: 50,
        pty: (_file, args, opts) => {
          let onData: (d: string) => void = () => undefined
          let onExit: (e: { exitCode: number }) => void = () => undefined
          let isAlive = true
          const exit = (exitCode: number): void => {
            if (!isAlive) return
            isAlive = false
            onExit({ exitCode })
          }
          const its: Spawned = { args, cwd: opts.cwd, env: opts.env, pid: ++pid, print: (d) => onData(d), exit }
          spawned.push(its)
          return { pid: its.pid, onData: (cb) => void (onData = cb), onExit: (cb) => void (onExit = cb), write: () => undefined, resize: () => undefined, kill: () => exit(129) }
        },
        ...extra
      })
      m.onStartFailed((id, problem) => failures.push([id, problem]))
      managers.push(m)
      return m
    },
    settings: (over = {}) => store.writeSettings({ ...defaultSettings, repos: [{ path: repo, jiraProjectKeys: [], branchTemplate: '{key}', ...over }] }),
    async ticket(id, over = {}) {
      const t: Ticket = { id, source: 'manual', key: id.toUpperCase(), title: `Work on ${id}`, repoPath: repo, createdAt: 1, updatedAt: 1, done: false, ...over }
      await store.upsert(t)
      return t
    },
    prompt: (id) => readFile(join(root, 'prompts', `${id}.md`), 'utf8'),
    async end() {
      for (const m of managers) m.stopAll()
      for (const t of await store.listAll()) await store.settled(t.id)
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}
