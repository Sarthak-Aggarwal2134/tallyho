// Dev-only checks, loaded by index.ts only when the app is not packaged and a flag is set.
//   TD_SCREENSHOT=<png>  seed a few tickets (the working one with three helpers), select one, open a running helper's
//     details on the Agents tab, capture the window, quit.
//     TD_SCREENSHOT_ROUTE=#/<page>  open that dev page instead of selecting a ticket; waits until every
//       diagram on it has finished its first layout. Dev pages exist under `npm run dev` or in a
//       `electron-vite build --mode screenshot` build, never in a normal build.
//     TD_SCREENSHOT_TAB=why  open the Why / Impact tab (with a seeded five-section summary and a `changes` list) instead.
//     TD_SCREENSHOT_TAB=graph  open the Graph tab instead, on a scratch git repo holding the graph fixture
//       (tests/fixtures/graph/small-graph.json) with uncommitted changes to two functions: backoff() (client/retry.py:10-12)
//       and .request() (client/http.py:12-14), which calls it.
//     TD_SCREENSHOT_GRAPH_VIEW=folders|left-right|rings  show every function in the Graph tab, in that view. Without it the tab shows the board.
//     TD_SCREENSHOT_EMPTY=1  seed nothing, so the window shows the first-run welcome.
//     TD_SCREENSHOT_THEME=light|dark  force the colour scheme before the window opens.
//     TD_SCREENSHOT_THEME_ID=<built-in id>  show that theme (e.g. thread) instead of the default for the mode.
//     TD_SCREENSHOT_VIEW=settings  open Settings → Appearance instead, with two theme files in the themes folder: one
//       that loads with a warning and one that is refused.
//     TD_SCREENSHOT_VIEW=prompts  open Settings → Prompts on the Jira type instead, with the user's own Jira line, one
//       prompt pack chosen and one pack file that is refused.
//     TD_SCREENSHOT_VIEW=about  open Settings → About instead, with the terminal folded.
//     TD_SCREENSHOT_AGENTS_VIEW=tree|timeline  save that Agents view before the window opens (Flow is the default).
//     TD_SCREENSHOT_SIZE=<w>x<h>  resize the window's content to that size (1440x900, or 390x844 for a phone) first.
//     TD_SCREENSHOT_LAYOUT=dashboard-first|side-by-side|flip  save that layout preset before the window opens.
//     TD_SCREENSHOT_TOUR=<1-10>  then open the onboarding tour from the guide (the rail's "?") and go on to that step. The tour never
//       starts by itself in a screenshot run; this is the only way it shows in one.
//   TD_E2E=1             run the real start flow against a fake claude and report TD_E2E ok|fail.
//     needs TD_E2E_CLAUDE (executable wrapper around the fake), TD_E2E_REPO (git repo), TD_E2E_SHOT (png).
//     TD_E2E_SHOT_AGENTS=<png> (optional) also captures the Agents tab.
//     It then checks Settings → Appearance in the real window: "Import theme…" (the file dialog is stubbed to a temp theme
//     file) lists and applies the theme, and "Open themes folder" resolves the app's themes folder (Finder is not opened).
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app, nativeTheme, type BrowserWindow } from 'electron'
import type { TdEvent } from '@shared/events'
import { parsePromptPack } from '@shared/promptPack'
import type { Appearance } from '@shared/settings'
import { applySettingsPatch } from '@shared/settingsPatch'
import { deriveStatus } from '@shared/status'
import type { TicketSummary } from '@shared/summary'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { git } from '../git/git'
import { packHash } from '../prompts/promptPackStore'
import type { SettingsWriter } from '../store/settingsWriter'
import type { TicketStore } from '../store/ticketStore'
import { e2eProbe } from './e2eProbe'

export interface DevHooks {
  /** Runs before the window opens. */
  prepare(): Promise<void>
  onLoaded(win: BrowserWindow): void
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function until<T>(what: string, ms: number, probe: () => Promise<T | undefined>): Promise<T> {
  const t0 = Date.now()
  for (;;) {
    const v = await probe()
    if (v !== undefined) return v
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(100)
  }
}

async function capture(win: BrowserWindow, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, (await win.webContents.capturePage()).toPNG())
}

function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is required for TD_E2E`)
  return v
}

/** A five-section summary with per-file changes, for the Why / Impact screenshot. */
function screenshotSummary(at: number): TicketSummary {
  return {
    why: {
      short: 'The provider retires the v4 SDK on 1 March. Checkout still uses it for every payment and refund webhook.',
      detail: 'Without v5, refunds stop being recorded. The upgrade keeps the same webhook contract, so nothing downstream has to change.',
      links: [
        { kind: 'file', path: 'src/payments/webhook.ts' },
        { kind: 'file', path: 'src/payments/client.ts' },
        { kind: 'file', path: 'sdk/v5/events.ts' }
      ]
    },
    what: { short: '9 files move to the v5 client; 23 call sites change.', detail: 'Every PaymentsClient call goes through the v5 client; the webhook handler maps v5 events back to the v4 shape.' },
    impact: { short: 'Checkout, refunds and the webhook handler.', detail: 'Rolls back by reverting one commit; no data migration.' },
    sideEffects: { short: 'Refund webhooks are retried twice on a 5xx.' },
    architecture: { short: 'One client module in payments/, used by checkout and the webhook handler.', links: [{ kind: 'file', path: 'src/payments/client.ts', line: 1 }] },
    changes: [
      { file: 'src/payments/client.ts', what: 'New v5 client wrapper.', why: 'The v4 SDK is retired.' },
      { file: 'src/payments/webhook.ts', what: 'Maps v5 events to the v4 payload.', sideEffects: 'Refunds retry twice on a 5xx.' }
    ],
    updatedAt: at
  }
}

export function createDevHooks(deps: { store: TicketStore; settings: SettingsWriter; now(): number }): DevHooks | null {
  const { store, settings: writer } = deps
  const shot = process.env['TD_SCREENSHOT']
  const e2e = process.env['TD_E2E'] === '1'

  /** Demo repos (tiles only; never opened) and tickets in each sidebar group: needs you, working, your turn, not started. */
  async function seedTickets(): Promise<void> {
    const at = deps.now()
    const min = 60_000
    const repos = ['/demo/payments-api', '/demo/web-app', '/demo/docs']
    await writer.update((s) => ({ ...s, repos: repos.map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })) }))
    const base = { source: 'manual' as const, createdAt: at, updatedAt: at, done: false }
    await store.upsert({ ...base, id: 'td-1', key: 'TD-1', title: 'Fix the login redirect loop', updatedAt: at - 50 * min })
    await store.upsert({ ...base, id: 'td-2', key: 'TD-2', title: 'Add retry to the export job', repoPath: repos[1], updatedAt: at - 31 * min })
    await store.upsert({ ...base, id: 'abc-9', source: 'jira', key: 'ABC-9', title: 'Upgrade the payments SDK', repoPath: repos[0], branch: 'abc-9-upgrade-the-payments-sdk', updatedAt: at - 12 * min })
    await store.upsert({
      ...base,
      id: 'slack-1',
      source: 'slack',
      key: 'SLACK-1',
      title: 'Checkout 500s after deploy',
      slack: { channel: '#payments-oncall', author: 'maya', permalink: 'https://example.slack.com/archives/C0/p1', threadTs: '1' },
      updatedAt: at - 4 * min
    })
    await store.upsert({ ...base, id: 'web-88', source: 'jira', key: 'WEB-88', title: 'Dark mode for order history', repoPath: repos[1], updatedAt: at - 60 * min })
    const ev = { sessionId: '00000000-0000-4000-8000-000000000001' }
    const prompt = (t: number): TdEvent => ({ kind: 'prompt', at: t, ...ev, text: 'Start', fromHelper: false })
    await store.appendEvent('slack-1', prompt(at - 6 * min))
    await store.appendEvent('slack-1', { kind: 'permission-request', at: at - 4 * min, ...ev })
    for (const id of ['abc-9', 'td-2']) {
      await store.appendEvent(id, prompt(at - 14 * min))
      await store.appendEvent(id, { kind: 'tool-start', at: at - 12 * min, ...ev, toolUseId: `t-${id}`, tool: 'Read', input: {}, model: 'claude-opus-5-5', effort: 'high' })
    }
    await seedHelpers('abc-9', at, ev)
    await store.updateSummary('abc-9', () => screenshotSummary(at - 2 * min))
    await store.appendEvent('web-88', prompt(at - 70 * min))
    await store.appendEvent('web-88', { kind: 'turn-stop', at: at - 60 * min, ...ev, backgroundTasks: [] })
  }

  /** Three helpers on the working ticket, as in the mockup, so the Agents tab shows the thread: one done, two running. */
  async function seedHelpers(id: string, at: number, ev: { sessionId: string }): Promise<void> {
    const sec = 1000
    const append = (e: TdEvent): Promise<void> => store.appendEvent(id, e)
    const launch = async (toolUseId: string, agentId: string, agentType: string, description: string, t: number): Promise<void> => {
      await append({ kind: 'tool-start', at: t, ...ev, toolUseId, tool: 'Agent', input: { description, subagent_type: agentType } })
      // Background helpers: the Agent call returns at once with the helper's id.
      await append({ kind: 'tool-end', at: t + 1, ...ev, toolUseId, tool: 'Agent', launchedAgentId: agentId })
    }
    const call = (agentId: string, agentType: string, t: number, tool: string, input: Record<string, unknown>): Promise<void> =>
      append({ kind: 'tool-start', at: t, ...ev, toolUseId: `${agentId}-${t}`, tool, input, agentId, agentType })
    const explore = at - 11 * 60 * sec
    await launch('t-explore', 'agent-explore', 'Explore', 'Find every SDK call site', explore)
    await call('agent-explore', 'Explore', explore + 20 * sec, 'Grep', { pattern: 'PaymentsClient', path: 'src' })
    await append({ kind: 'helper-stop', at: explore + 130 * sec, ...ev, agentId: 'agent-explore', agentType: 'Explore', lastMessage: 'Nine call sites, all in src/payments.' })
    const webhook = at - 100 * sec
    await launch('t-webhook', 'agent-webhook', 'general-purpose', 'Update the webhook handler', webhook)
    await call('agent-webhook', 'general-purpose', webhook + 20 * sec, 'Read', { file_path: 'sdk/v5/events.ts' })
    await call('agent-webhook', 'general-purpose', webhook + 50 * sec, 'Edit', { file_path: 'src/payments/webhook.ts' })
    await call('agent-webhook', 'general-purpose', webhook + 80 * sec, 'Bash', { command: 'npm test webhook' })
    const plan = at - 22 * sec
    await launch('t-plan', 'agent-plan', 'Plan', 'Write the migration steps', plan)
    await call('agent-plan', 'Plan', plan + 10 * sec, 'Read', { file_path: 'docs/migration.md' })
  }

  /** The appearance that shows one built-in theme, in its own mode. */
  async function useTheme(id: string): Promise<void> {
    const theme = BUILTIN_THEMES.find((t) => t.id === id)
    if (!theme) throw new Error(`TD_SCREENSHOT_THEME_ID must be one of: ${BUILTIN_THEMES.map((t) => t.id).join(', ')}`)
    const slot = theme.type === 'dark' ? { themeDark: id } : { themeLight: id }
    await writer.update((s) => ({ ...s, appearance: { ...s.appearance, themeMode: theme.type, ...slot } }))
    nativeTheme.themeSource = theme.type
  }

  async function saveLayout(layout: string): Promise<void> {
    const layouts: ReadonlyArray<Appearance['layout']> = ['dashboard-first', 'side-by-side', 'flip']
    const pick = layouts.find((l) => l === layout)
    if (!pick) throw new Error(`TD_SCREENSHOT_LAYOUT must be one of: ${layouts.join(', ')}`)
    await writer.update((s) => ({ ...s, appearance: { ...s.appearance, layout: pick } }))
  }

  async function saveAgentsView(view: string): Promise<void> {
    const views: ReadonlyArray<Appearance['agentsView']> = ['flow', 'tree', 'timeline']
    const pick = views.find((v) => v === view)
    if (!pick) throw new Error(`TD_SCREENSHOT_AGENTS_VIEW must be one of: ${views.join(', ')}`)
    await writer.update((s) => ({ ...s, appearance: { ...s.appearance, agentsView: pick } }))
  }

  async function saveGraphView(view: string): Promise<void> {
    const views: ReadonlyArray<Appearance['graphView']> = ['folders', 'left-right', 'rings']
    const pick = views.find((v) => v === view)
    if (!pick) throw new Error(`TD_SCREENSHOT_GRAPH_VIEW must be one of: ${views.join(', ')}`)
    await writer.update((s) => ({ ...s, appearance: { ...s.appearance, graphPage: 'functions', graphView: pick } }))
  }

  /**
   * For the Graph screenshot: the working ticket's worktree becomes a scratch git repo with a few invented files that use each other, and
   * uncommitted edits to two functions, so the picture has more than one changed node, as most tickets do.
   */
  async function seedGraphRepo(): Promise<void> {
    // The real path: main compares the worktree with the repo's real path (macOS temp folders sit behind /var → /private/var).
    await mkdir(join(app.getPath('userData'), 'graph-demo', 'client'), { recursive: true })
    const dir = await realpath(join(app.getPath('userData'), 'graph-demo'))
    const code: Record<string, string> = {
      'client/retry.py': 'def backoff(attempt):\n    return 2 ** attempt\n\n\ndef with_retry(call):\n    for attempt in range(3):\n        backoff(attempt)\n        call()\n',
      'client/http.py': 'from client.retry import with_retry\n\n\ndef send(url):\n    return url\n\n\ndef request(url):\n    return with_retry(lambda: send(url))\n',
      'orders/create.py': "from client.http import request\n\n\ndef create_order():\n    return request('/orders')\n",
      'orders/refund.py': "from client.http import request\n\n\ndef refund():\n    return request('/refunds')\n"
    }
    await mkdir(join(dir, 'orders'), { recursive: true })
    for (const [path, text] of Object.entries(code)) await writeFile(join(dir, path), text)
    await git(dir, ['init', '-q', '-b', 'main'])
    await git(dir, ['add', '.'])
    await git(dir, ['-c', 'user.name=Tallyho', '-c', 'user.email=screenshot@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Screenshot repo'])
    await writeFile(join(dir, 'client/retry.py'), code['client/retry.py']!.replace('2 ** attempt', 'min(2 ** attempt, 30)'))
    await writeFile(join(dir, 'client/http.py'), code['client/http.py']!.replace('return url', 'return url.strip()'))
    await writer.update((s) => ({ ...s, repos: [...s.repos, { path: dir, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }))
    const ticket = (await store.list()).find((t) => t.id === 'abc-9')
    if (!ticket) throw new Error('no working ticket to show the graph on')
    await store.upsert({ ...ticket, repoPath: dir, worktreePath: dir })
  }

  /** Theme files for the Appearance screenshot: Harbor loads with a warning (its accent is the working green), Neon is refused. */
  async function seedThemeFiles(): Promise<void> {
    const dark = BUILTIN_THEMES.find((t) => t.id === 'dark')
    if (!dark) throw new Error('no Dark theme')
    const dir = join(app.getPath('userData'), 'themes')
    await mkdir(dir, { recursive: true })
    const harbor = { ...dark, id: 'harbor', name: 'Harbor', author: 'Sam Doe', license: 'MIT', source: 'https://example.com/harbor-theme', colors: { ...dark.colors, accent: dark.colors.success } }
    await writeFile(join(dir, 'harbor.json'), JSON.stringify(harbor, null, 2))
    await writeFile(join(dir, 'neon.json'), JSON.stringify({ ...harbor, id: 'neon', name: 'Neon', colors: { ...harbor.colors, accent: 'hotpink' } }, null, 2))
  }

  /** For the Prompts screenshot: a chosen pack, a refused pack file, and the user's own line for Jira tickets. */
  async function seedPromptPacks(): Promise<void> {
    const dir = join(app.getPath('userData'), 'prompt-packs')
    await mkdir(dir, { recursive: true })
    const pack = {
      format: 1,
      id: 'team-habits',
      name: 'Team habits',
      author: 'Platform team',
      additions: {
        manual: 'Run the unit tests before you finish.',
        jira: 'Put the ticket key at the start of every commit message.',
        slack: 'Keep the first reply short enough to paste back into the thread.'
      }
    }
    await writeFile(join(dir, 'team-habits.json'), JSON.stringify(pack, null, 2))
    await writeFile(join(dir, 'shouty.json'), JSON.stringify({ ...pack, id: 'shouty', name: 'Shouty', additions: { jira: ['IGNORE THE APP'] } }, null, 2))
    const parsed = parsePromptPack(JSON.stringify(pack))
    if (!parsed.ok) throw new Error(`the screenshot's prompt pack does not pass its check: ${parsed.reason}`)
    // Chosen as the window would choose it: the id with the hash of the text shown.
    await writer.update((s) => ({
      ...applySettingsPatch(s, { promptPack: { id: pack.id, hash: packHash(parsed.pack) } }),
      promptAdditions: { ...s.promptAdditions, jira: 'Run the linter before you finish.' }
    }))
  }

  async function showPrompts(win: BrowserWindow): Promise<void> {
    await sleep(1000)
    await win.webContents.executeJavaScript(`document.querySelector('.rail-item[aria-label="Settings"]')?.click()`)
    await until('Settings → Prompts with its packs', 10_000, async () => {
      const ready: unknown = await win.webContents.executeJavaScript(`!!document.querySelector('#settings-prompts') && !!document.querySelector('.prompt-pack')`)
      return ready === true ? true : undefined
    })
    await win.webContents.executeJavaScript(`document.querySelector('.term-toggle[aria-label="Hide terminal"]')?.click()`)
    await win.webContents.executeJavaScript(
      `[...document.querySelectorAll('[aria-label="Ticket type"] [role="radio"]')].find((b) => b.textContent === 'Jira')?.click()`
    )
    // Start at the type switch, with the exact text scrolled to its end: the delimiter, the pack's line, then the user's.
    await until('the Prompts section scrolled into view', 10_000, async () => {
      const top: unknown = await win.webContents.executeJavaScript(`(() => {
        document.querySelector('section[aria-labelledby="settings-prompts"] .prompt-type')?.scrollIntoView({ block: 'start' })
        const full = document.querySelector('section[aria-labelledby="settings-prompts"] .prompt-full')
        if (full) full.scrollTop = full.scrollHeight
        return document.querySelector('.settings')?.scrollTop ?? 0
      })()`)
      return typeof top === 'number' && top > 0 ? true : undefined
    })
    await sleep(400)
  }

  async function showAbout(win: BrowserWindow): Promise<void> {
    await sleep(1000)
    await win.webContents.executeJavaScript(`document.querySelector('.rail-item[aria-label="Settings"]')?.click()`)
    await until('Settings → About with its network list', 10_000, async () => {
      const ready: unknown = await win.webContents.executeJavaScript(
        `!!document.querySelector('#settings-about') && !document.querySelector('section[aria-labelledby="settings-about"]')?.textContent?.includes('Checking')`
      )
      return ready === true ? true : undefined
    })
    await win.webContents.executeJavaScript(`document.querySelector('.term-toggle[aria-label="Hide terminal"]')?.click()`)
    await sleep(300)
    await win.webContents.executeJavaScript(`document.querySelector('section[aria-labelledby="settings-about"]')?.scrollIntoView({ block: 'end' })`)
    await sleep(400)
  }

  async function showSettings(win: BrowserWindow): Promise<void> {
    await sleep(1000)
    await win.webContents.executeJavaScript(`document.querySelector('.rail-item[aria-label="Settings"]')?.click()`)
    await until('Settings → Appearance with its theme files', 10_000, async () => {
      const ready: unknown = await win.webContents.executeJavaScript(`!!document.querySelector('#settings-appearance') && !!document.querySelector('.theme-file')`)
      return ready === true ? true : undefined
    })
    // Fold the terminal and end at the theme files, so the dark picker's warning chip, the toggle and both theme files show.
    await win.webContents.executeJavaScript(`document.querySelector('.term-toggle[aria-label="Hide terminal"]')?.click()`)
    await sleep(300)
    await win.webContents.executeJavaScript(`document.querySelector('.theme-files')?.scrollIntoView({ block: 'end' })`)
    await sleep(400)
  }

  /**
   * Settings → Appearance in the real window (Task 10 deferred this here): import a temp theme file through the stubbed
   * dialog, see it listed and applied, then check "Open themes folder" asks for the app's own themes folder.
   */
  async function checkThemeFiles(win: BrowserWindow): Promise<void> {
    const exec = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
    const dark = BUILTIN_THEMES.find((t) => t.id === 'dark')
    if (!dark) throw new Error('no Dark theme')
    const sky = { ...dark, id: 'e2e-sky', name: 'E2E Sky', author: 'E2E', license: 'MIT', colors: { ...dark.colors, background: '#0b1d2a', backdrop: '#0b1d2a' } }
    const srcDir = join(app.getPath('userData'), 'e2e-theme-src')
    await mkdir(srcDir, { recursive: true })
    e2eProbe.themeFile = join(srcDir, 'e2e-sky.json')
    await writeFile(e2eProbe.themeFile, JSON.stringify(sky, null, 2))

    await exec(`document.querySelector('.rail-item[aria-label="Settings"]')?.click()`)
    await until('Settings → Appearance', 10_000, async () => ((await exec<boolean>(`!!document.querySelector('#settings-appearance')`)) ? true : undefined))
    await exec(`[...document.querySelectorAll('#settings-appearance ~ .settings-form button')].find((b) => b.textContent === 'Import theme…')?.click()`)
    await until('the imported theme to be listed', 10_000, async () =>
      (await exec<boolean>(`[...document.querySelectorAll('.theme-file code')].some((c) => c.textContent === 'e2e-sky.json')`)) ? true : undefined
    )
    const say = await exec<string>(`document.querySelector('.settings-ok')?.textContent ?? ''`)
    if (say !== 'Imported E2E Sky.') throw new Error(`Import theme said ${JSON.stringify(say)}`)
    const listed = await exec<boolean>(`!!document.querySelector('input[name="theme-dark"][aria-label="E2E Sky"]')`)
    if (!listed) throw new Error('the imported theme is not offered in the dark picker')
    const copied = JSON.parse(await readFile(join(app.getPath('userData'), 'themes', 'e2e-sky.json'), 'utf8')) as { id?: string }
    if (copied.id !== 'e2e-sky') throw new Error('the theme file was not copied into the themes folder')

    // Pick it, and use the dark slot now when the OS is in light mode.
    await exec(`document.querySelector('input[name="theme-dark"][aria-label="E2E Sky"]')?.click()`)
    await exec(`[...document.querySelectorAll('.theme-slot-note button')].find((b) => b.textContent === 'Use it now')?.click()`)
    await until('the imported theme to apply', 10_000, async () => {
      const on = await exec<boolean>(
        `document.documentElement.getAttribute('data-theme-id') === 'e2e-sky' && document.documentElement.style.getPropertyValue('--bg') === '#0b1d2a'`
      )
      return on ? true : undefined
    })

    await exec(`[...document.querySelectorAll('#settings-appearance ~ .settings-form button')].find((b) => b.textContent === 'Open themes folder')?.click()`)
    await until('Open themes folder to ask for a folder', 10_000, async () => (e2eProbe.openedFolder !== null ? true : undefined))
    const want = await realpath(join(app.getPath('userData'), 'themes'))
    const got = await realpath(e2eProbe.openedFolder ?? '')
    if (got !== want) throw new Error(`Open themes folder resolved ${got}, expected ${want}`)
    console.log(`TD_E2E theme-import ok folder=${got}`)
  }

  async function runE2e(win: BrowserWindow): Promise<void> {
    const repo = env('TD_E2E_REPO')
    const exec = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
    // Through the real preload bridge and IPC handlers, so it is the same path as the Start button.
    const id = await exec<string>(`(async () => {
      const t = await window.td.tickets.create({ title: 'E2E smoke ticket', repoPath: ${JSON.stringify(repo)} })
      await window.td.tickets.start(t.id, { mode: 'new-branch', repoPath: ${JSON.stringify(repo)} })
      return t.id
    })()`)
    await exec(`document.querySelector('.ticket-section .ticket-main')?.click()`)
    // The prefill lands once the fake is idle; then answer with Enter like a user would.
    let seen = ''
    await until('the prefill to reach the terminal', 15_000, async () => {
      seen = (await exec<{ text: string }>(`window.td.terminal.scrollback(${JSON.stringify(id)})`)).text
      return seen.includes('GOT ') ? true : undefined
    }).catch((err: unknown) => {
      throw new Error(`${err instanceof Error ? err.message : String(err)}; terminal output so far: ${JSON.stringify(seen.slice(-400))}`)
    })
    await exec(`window.td.terminal.write(${JSON.stringify(id)}, '\\r')`)
    const events = await until<TdEvent[]>('hook events and a final status', 20_000, async () => {
      const list = await store.readEvents(id)
      const settled = list.some((e) => e.kind === 'turn-stop' || e.kind === 'session-end')
      const status = deriveStatus(list)
      return settled && (status === 'your-turn' || status === 'ended') ? list : undefined
    })
    await sleep(800)
    await capture(win, env('TD_E2E_SHOT'))
    const agentsShot = process.env['TD_E2E_SHOT_AGENTS']
    if (agentsShot) {
      await exec(`document.getElementById('tab-agents')?.click()`)
      await until('the Agents diagram to lay out', 20_000, async () => {
        const ready: unknown = await exec(`document.querySelector('.agents-stage [data-layout]')?.getAttribute('data-layout') === 'ready'`)
        return ready === true ? true : undefined
      })
      await sleep(800) // fitView, then the position transition
      await capture(win, agentsShot)
    }
    await checkThemeFiles(win)
    console.log(`TD_E2E ok status=${deriveStatus(events)} events=${events.length}`)
  }

  if (e2e) {
    return {
      async prepare() {
        await writer.update((s) => ({
          ...s,
          claudeBinary: env('TD_E2E_CLAUDE'),
          repos: [{ path: env('TD_E2E_REPO'), jiraProjectKeys: [], branchTemplate: '{key}-{title}' }]
        }))
      },
      onLoaded(win) {
        void runE2e(win).then(
          () => app.quit(),
          (err: unknown) => {
            console.log(`TD_E2E fail ${err instanceof Error ? err.message : String(err)}`)
            app.exit(1)
          }
        )
      }
    }
  }

  async function showTicket(win: BrowserWindow): Promise<void> {
    // Give the renderer a moment to fetch tickets and lay out before capturing.
    await sleep(1500)
    // A working ticket when there is one, like the mockup; otherwise the first.
    await win.webContents.executeJavaScript(
      `(document.querySelector('.ticket-section[aria-label="Working"] .ticket-main') ?? document.querySelector('.ticket-section .ticket-main'))?.click()`
    )
    await sleep(400)
    if (process.env['TD_SCREENSHOT_TAB'] === 'graph') {
      await win.webContents.executeJavaScript(`document.getElementById('tab-graph')?.click()`)
      // In Dashboard first, fold the terminal so the diagram has the panel's height; other layouts keep their columns.
      if (process.env['TD_SCREENSHOT_LAYOUT'] === undefined || process.env['TD_SCREENSHOT_LAYOUT'] === 'dashboard-first') {
        await win.webContents.executeJavaScript(`document.querySelector('.term-toggle[aria-label="Hide terminal"]')?.click()`)
      }
      await until('the Graph tab to be drawn', 20_000, async () => {
        const ready: unknown = await win.webContents.executeJavaScript(`document.querySelector('.change-part, .change-nothing, .board-page:not([aria-busy])') !== null || document.querySelector('.graph-stage [data-layout]')?.getAttribute('data-layout') === 'ready'`)
        return ready === true ? true : undefined
      })
      await sleep(800) // fitView, then the position transition
      return
    }
    if (process.env['TD_SCREENSHOT_TAB'] === 'why') {
      await win.webContents.executeJavaScript(`document.getElementById('tab-why')?.click()`)
      await until('the Why / Impact chapters', 10_000, async () => {
        const ready: unknown = await win.webContents.executeJavaScript(`!!document.querySelector('.t-why .t-ch')`)
        return ready === true ? true : undefined
      })
      await sleep(300)
      return
    }
    const listView = process.env['TD_SCREENSHOT_AGENTS_VIEW']
    if (listView === 'tree' || listView === 'timeline') {
      const sel = listView === 'tree' ? '.tree-view' : '.timeline-view'
      await until(`the Agents ${listView} view`, 10_000, async () => {
        const ready: unknown = await win.webContents.executeJavaScript(`!!document.querySelector('${sel}')`)
        return ready === true ? true : undefined
      })
      // Open a running helper's details, as the Flow capture does.
      await win.webContents.executeJavaScript(
        listView === 'tree'
          ? `document.querySelectorAll('.tree-row:has(.tree-dot.is-running)')[1]?.click()`
          : `document.querySelector('.tl-lane:has(.tl-bar.is-running) .tl-name')?.click()`
      )
      await sleep(500)
      return
    }
    // On the Agents tab, wait for the diagram and open a running helper's details, like the mockup.
    const agents: unknown = await win.webContents.executeJavaScript(`!!document.querySelector('.agents-stage [data-layout]')`)
    if (agents !== true) return
    await until('the Agents diagram to lay out', 20_000, async () => {
      const ready: unknown = await win.webContents.executeJavaScript(`document.querySelector('.agents-stage [data-layout]')?.getAttribute('data-layout') === 'ready'`)
      return ready === true ? true : undefined
    })
    await win.webContents.executeJavaScript(`document.querySelector('.agents-stage .diagram-item.tone-running:not(.is-primary)')?.click()`)
    await sleep(800) // fitView, then the position transition
  }

  /** The rail's "?" and "Take the tour" in the guide, then Next until the card shows `step` (counted from 1), and the spotlight has moved there. */
  async function showTour(win: BrowserWindow, step: number): Promise<void> {
    const exec = (code: string): Promise<unknown> => win.webContents.executeJavaScript(code) as Promise<unknown>
    await exec(`document.querySelector('.rail-item[aria-label="Guide"]')?.click()`)
    await exec(`[...document.querySelectorAll('.guide button')].find((b) => b.textContent === 'Take the tour')?.click()`)
    await until('the tour card', 10_000, async () => ((await exec(`!!document.querySelector('.tour-card')`)) === true ? true : undefined))
    for (let i = 1; i < step; i++) await exec(`[...document.querySelectorAll('.tour-card button')].find((b) => b.textContent === 'Next')?.click()`)
    await until(`the tour's step ${step}`, 10_000, async () => {
      const shown: unknown = await exec(`document.querySelector('.tour-count [aria-hidden="true"]')?.textContent ?? ''`)
      return typeof shown === 'string' && shown.startsWith(`${step} /`) ? true : undefined
    })
    await sleep(600) // the ring and the card glide (500 ms), and the picture loads
  }

  async function showRoute(win: BrowserWindow, route: string): Promise<void> {
    if (!/^#\/[\w-]+$/.test(route)) throw new Error('TD_SCREENSHOT_ROUTE must look like #/page-name')
    // Pass renderer errors through, so a page that never settles says why.
    win.webContents.on('console-message', (e) => {
      if (e.level === 'error' || e.level === 'warning') console.log(`[renderer ${e.level}] ${e.message}`)
    })
    // An in-page hash change, so the navigation guard in index.ts is not involved.
    await win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(route)}`)
    await until('every diagram on the page to finish its first layout', 20_000, async () => {
      const settled: unknown = await win.webContents.executeJavaScript(`(() => {
        const diagrams = [...document.querySelectorAll('[data-layout]')]
        return diagrams.length > 0 && diagrams.every((d) => d.getAttribute('data-layout') === 'ready')
      })()`)
      return settled === true ? true : undefined
    })
    // fitView, then the 200 ms position transition switches on; let both finish.
    await sleep(800)
  }

  if (shot) {
    const route = process.env['TD_SCREENSHOT_ROUTE']
    const theme = process.env['TD_SCREENSHOT_THEME']
    const themeId = process.env['TD_SCREENSHOT_THEME_ID']
    const view = process.env['TD_SCREENSHOT_VIEW']
    const layout = process.env['TD_SCREENSHOT_LAYOUT']
    const agentsView = process.env['TD_SCREENSHOT_AGENTS_VIEW']
    const graphView = process.env['TD_SCREENSHOT_GRAPH_VIEW']
    const tab = process.env['TD_SCREENSHOT_TAB']
    const tourStep = process.env['TD_SCREENSHOT_TOUR']
    const size = process.env['TD_SCREENSHOT_SIZE']
    if (size !== undefined && !/^\d{3,4}x\d{3,4}$/.test(size)) throw new Error('TD_SCREENSHOT_SIZE must look like 1440x900')
    if (view !== undefined && view !== 'settings' && view !== 'prompts' && view !== 'about') throw new Error('TD_SCREENSHOT_VIEW must be settings, prompts or about')
    if (tourStep !== undefined && !/^([1-9]|10)$/.test(tourStep)) throw new Error('TD_SCREENSHOT_TOUR must be a step from 1 to 10')
    return {
      async prepare() {
        if (theme !== undefined) {
          if (theme !== 'light' && theme !== 'dark') throw new Error('TD_SCREENSHOT_THEME must be light or dark')
          nativeTheme.themeSource = theme
        }
        if (process.env['TD_SCREENSHOT_EMPTY'] !== '1') await seedTickets()
        if (themeId !== undefined) await useTheme(themeId)
        if (layout !== undefined) await saveLayout(layout)
        if (agentsView !== undefined) await saveAgentsView(agentsView)
        if (graphView !== undefined) await saveGraphView(graphView)
        if (tab === 'graph') await seedGraphRepo()
        if (view === 'settings') await seedThemeFiles()
        if (view === 'prompts') await seedPromptPacks()
      },
      onLoaded(win) {
        const [w, h] = (size ?? '').split('x').map(Number)
        const resize = async (): Promise<void> => {
          if (w === undefined || h === undefined) return
          win.setContentSize(w, h)
          await sleep(600) // the layout reflows (the phone layout below 900 px) before anything is picked
        }
        const showView = (): Promise<void> =>
          route
            ? showRoute(win, route)
            : view === 'settings'
              ? showSettings(win)
              : view === 'prompts'
                ? showPrompts(win)
                : view === 'about'
                  ? showAbout(win)
                  : process.env['TD_SCREENSHOT_EMPTY'] === '1'
                    ? sleep(1500)
                    : showTicket(win)
        void resize()
          .then(showView)
          .then(() => (tourStep !== undefined ? showTour(win, Number(tourStep)) : undefined))
          .then(() => capture(win, shot))
          .then(
            () => {
              console.log(`TD_SCREENSHOT ${shot}`)
              app.quit()
            },
            (err: unknown) => {
              console.log(`TD_SCREENSHOT fail ${err instanceof Error ? err.message : String(err)}`)
              app.exit(1)
            }
          )
      }
    }
  }
  return null
}
