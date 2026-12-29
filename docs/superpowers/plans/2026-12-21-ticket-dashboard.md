# Ticket Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A desktop app that wraps the user's real local Claude Code. Every ticket (manual, Jira or Slack) gets its own worktree and a live Claude Code session in a terminal drawer, and a dashboard (Agents flow, folder-grouped impact Graph, Why/Impact cards) is fed by Claude Code hooks.

**Architecture:**
- **One event pipeline.** Claude Code HTTP hooks POST to the app's local server → `parseHookEvent` gives a typed `TdEvent` → it's appended to the ticket's `events.jsonl` → it's broadcast over IPC. Every view is a pure function of the ticket's event list.
- **One diagram kit.** React Flow 13 for drawing and elkjs in a worker for layout, with one `DiagramGraph` type. The Agents and Graph tabs both use it.
- **Seams with fakes:** `PtyFactory`, `TicketSource`, `GraphProvider` and `Presence`. Tests never start a real Claude Code; they use `tests/fake-claude/fake-claude.mjs`, which replays the spike fixtures.

**Tech Stack:**
- electron 45.8.2, electron-vite 6.0.0, react 19.3.1, typescript 6.0.3 (typescript-eslint supports <6.1), zustand 5.1.0
- @xyflow/react 13.1.0, elkjs 0.12.2
- @xterm/xterm 6.0.0, @xterm/addon-fit 0.11.0, node-pty 1.1.0
- @modelcontextprotocol/server 2.6.0, @modelcontextprotocol/node 2.1.3, @modelcontextprotocol/client 2.6.0 (tests), zod 4.6.7
- vitest 5.1.2, @testing-library/react 16.3.3, jsdom 31.3.0, eslint 10.17.0, typescript-eslint 8.76.0

**Spec:** `docs/specs/2026-12-21-ticket-dashboard-design.md`. Read §7.3, §7.4, §7.5, §7.9 and §7.10 before any task. Also read `docs/OVERNIGHT.md`.

## Global Constraints

- **Never modify Claude Code** and never answer its trust or permission prompts. The app spawns the user's own `claude` binary and the user answers in the drawer.
- **Local server:** listens on `127.0.0.1` only. Every request needs `Authorization: Bearer <per-launch token>`; otherwise 401.
- **Hooks:** `type: "http"` with `timeout: 5`, header `Authorization: Bearer $TD_TOKEN` and `allowedEnvVars: ["TD_TOKEN"]`. Hook handlers answer `{}` right away and never block Claude.
- **Plugin:** name `ticket-dashboard`, MCP server name `ticket-dashboard`. The app's tool names are `mcp__plugin_ticket-dashboard_ticket-dashboard__<tool>`. The MCP headers are `Authorization: Bearer ${TD_TOKEN}` and `X-TD-Session: ${TD_SESSION_ID}`, and both env vars are set per spawned process.
- **Hook events registered:** `SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, SubagentStop, Stop, PermissionRequest, Notification, SessionEnd`. Don't rely on `SessionStart` (it never arrived in the spike).
- **Worktree path** `<repo>/.claude/worktrees/<ticket-key>`. **Branch** `<ticket-key>-<short-title>`, lower-cased, non-alphanumerics → `-`, at most 60 chars.
- **Graph defaults:** depth 2, node cap 60. Relations used: `calls`, `imports`, `imports_from`, `inherits`, `uses`.
- **Watcher defaults:** interval 20 min (allowed 15–30), idle threshold 30 min, restart with fresh context every 6 h.
- **Prefill** uses bracketed paste: `\x1b[200~` + text + `\x1b[201~`, with no trailing `\r`.
- **Slack-sourced tickets** start with `--permission-mode plan` (§8).
- **Validation:** strict TypeScript (`strict`, `noUncheckedIndexedAccess`). zod validates everything at process and network boundaries (HTTP bodies, MCP inputs, IPC payloads, files read from disk). No `any` crosses a module boundary.
- **Repo layout:** `src/shared` holds pure, side-effect-free code, importable by main and renderer. `src/main` may use Node/Electron. `src/renderer` must not import Node.
- **Documentation for libraries:** use Context7 for any library API before using it; React Flow 13 and MCP SDK v2 differ from older examples.

## Review Focus

1. **Claude Code missing, too old or not signed in.**
   - Expected: Start is disabled with a plain message ("Install Claude Code" / "Update Claude Code to ≥ X"); no crash.
   - Tests: Task 5 (`findClaudeBinary` returns null; `detectCapabilities` below the floor gives `supported: false`) and Task 8 (`tickets:start` rejects with that message).
2. **Starting a ticket on a branch that is already checked out in another worktree, or a repo with uncommitted changes.**
   - Expected: reuse the existing worktree, or refuse with a reason; never `--force`.
   - Tests: Task 6.
3. **App restart while sessions were open** (pty processes die with the app).
   - Expected: tickets keep their folder and session id; reopening shows "Resume" and the event history is intact.
   - Tests: Task 3 (events survive a new store instance) and Task 7 (resume builds `--resume <id>` with the stored cwd).
4. **The hook server port changes between launches.**
   - Expected: the plugin dir is rewritten on every launch, so resumed sessions post to the new port.
   - Tests: Task 5 (`writePlugin` overwrites the old port).
5. **Long sessions (≥10k events).**
   - Expected: the board and tabs stay responsive.
   - Tests: Task 2 (`deriveStatus` and `deriveAgentTree` on 10k synthetic events finish under 50 ms).

---

## File structure

```
package.json, electron.vite.config.ts, tsconfig*.json, eslint.config.mjs, vitest.config.ts, scripts/postinstall.mjs
src/shared/        events.ts, status.ts, agents.ts, summary.ts, ticket.ts, ipc.ts, settings.ts
src/shared/diagram/ types.ts, visible.ts, structureKey.ts
src/main/          index.ts (composition root), ipc.ts, paths.ts
src/main/store/    ticketStore.ts
src/main/server/   eventServer.ts, mcpTools.ts
src/main/claude/   binary.ts, capabilities.ts, plugin.ts, args.ts, prompts.ts
src/main/git/      worktrees.ts, git.ts
src/main/sessions/ sessionManager.ts, pty.ts
src/main/graph/    graphifyProvider.ts, changes.ts, impact.ts
src/main/watcher/  watcher.ts, presence.ts, inbox.ts
src/main/jira/     jiraCloud.ts
src/preload/index.ts
src/renderer/index.html, src/renderer/src/{main.tsx, App.tsx, api.ts, store.ts, theme.css}
src/renderer/src/tickets/   TicketList.tsx, NewTicketDialog.tsx, StartDialog.tsx
src/renderer/src/terminal/  TerminalDrawer.tsx
src/renderer/src/diagram/   DiagramCanvas.tsx, nodes.tsx, elkEngine.ts, layout.worker.ts
src/renderer/src/dashboard/ AgentsTab.tsx, agentsGraph.ts, GraphTab.tsx, WhyImpactTab.tsx, staleness.ts
src/renderer/src/worktrees/ WorktreesView.tsx
src/renderer/src/settings/  SettingsView.tsx
tests/fixtures/hooks/spike-2026-12-21.jsonl (exists), tests/fixtures/graph/small-graph.json
tests/fake-claude/fake-claude.mjs
tests/**  mirrors src/** (e.g. tests/shared/events.test.ts)
THIRD_PARTY_NOTICES.md, README.md
```

---

### Task 1: Scaffold the app, toolchain and test runner

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `eslint.config.mjs`, `vitest.config.ts`, `scripts/postinstall.mjs`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/src/main.tsx`, `src/renderer/src/App.tsx`, `src/renderer/src/theme.css`
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Produces scripts `npm run dev | build | test | typecheck | lint`.
- Produces `App.tsx` with layout B regions as empty components: `<aside data-region="tickets">`, `<main data-region="dashboard">` and `<section data-region="drawer">`.

- [ ] **Step 1:** Write `tests/smoke.test.ts`, which asserts that `1 + 1 === 2` and that importing `src/shared` (an empty `index.ts`) works. Run `npm test` → FAIL (no package yet).
- [ ] **Step 2:** Create the project with the pinned versions above. Use electron-vite's default layout (`src/main`, `src/preload`, `src/renderer`); `build.externalizeDeps` is on by default in v5+. Mark `node-pty` external for main.
  - `scripts/postinstall.mjs` runs `chmod +x` on `node_modules/node-pty/prebuilds/*/spawn-helper` (spike finding §7.10).
  - Vitest uses environment `node` by default, and `jsdom` for `tests/renderer/**`.
  - Renderer CSS defines tokens on `:root` with light/dark through `prefers-color-scheme` and `[data-theme]`.
- [ ] **Step 3:** Run `npm install && npm test && npm run typecheck && npm run lint && npm run build` → all pass.
- [ ] **Step 4:** Check that node-pty loads inside Electron. Add a temporary log in main, `require('node-pty').spawn('/bin/echo',['ok'])`, then run `npx electron-vite build && npx electron out/main/index.js`; expect `ok` in the log. node-pty uses node-addon-api, so no rebuild should be needed. If it fails, add `@electron/rebuild` to postinstall. Remove the temporary log afterwards.
- [ ] **Step 5:** Commit `chore: scaffold electron-vite app with tests, lint and typecheck`.

### Task 2: Shared event model, status and agent tree (pure)

**Files:**
- Create: `src/shared/events.ts`, `src/shared/status.ts`, `src/shared/agents.ts`
- Test: `tests/shared/events.test.ts`, `tests/shared/status.test.ts`, `tests/shared/agents.test.ts`

**Interfaces:**
- Produces:
```ts
export interface BackgroundTask { id: string; type: string; status: string; description?: string; agentType?: string }
export type TdEvent =
  | { kind: 'session-launched'; at: number; sessionId: string; mode: 'new' | 'resume' }
  | { kind: 'prompt'; at: number; sessionId: string; text: string; fromHelper: boolean }
  | { kind: 'tool-start'; at: number; sessionId: string; toolUseId: string; tool: string; input: Record<string, unknown>; agentId?: string; agentType?: string; model?: string }
  | { kind: 'tool-end'; at: number; sessionId: string; toolUseId: string; tool: string; agentId?: string; agentType?: string; launchedAgentId?: string; durationMs?: number }
  | { kind: 'helper-stop'; at: number; sessionId: string; agentId: string; agentType: string; lastMessage?: string }
  | { kind: 'turn-stop'; at: number; sessionId: string; lastMessage?: string; backgroundTasks: BackgroundTask[] }
  | { kind: 'permission-request'; at: number; sessionId: string; tool?: string }
  | { kind: 'notification'; at: number; sessionId: string; notificationType?: string; message?: string }
  | { kind: 'session-end'; at: number; sessionId: string; reason?: string }
  | { kind: 'summary-updated'; at: number; sessionId: string }
export function parseHookEvent(hookEventName: string, body: unknown, at: number): TdEvent | null
export type TicketStatus = 'not-started' | 'working' | 'helpers-running' | 'needs-you' | 'your-turn' | 'ended'
export function deriveStatus(events: readonly TdEvent[]): TicketStatus
export interface AgentNode { id: string; parentId: string | null; agentType: string; description: string; prompt?: string; model?: string; status: 'running' | 'done'; lastActivity?: string; startedAt: number; endedAt?: number; lastMessage?: string; filesTouched: string[] }
export function deriveAgentTree(events: readonly TdEvent[]): AgentNode[] // first element is the root, id 'main'
```

**Rules:**
- **Parsing:**
  - Field names come from `tests/fixtures/hooks/spike-2026-12-21.jsonl`, which uses `{t, event, body}` lines.
  - `parseHookEvent` validates with zod and returns `null` for unknown events or bad bodies; it never throws.
  - A `UserPromptSubmit` whose prompt starts with `<agent-message` gives `fromHelper: true`.
  - `PostToolUse` for `Agent` takes `launchedAgentId` from `tool_response.agentId`.
- **Status** (based on the last relevant event):
  - `permission-request`, or `notification` with type `permission_prompt` → `needs-you`, until the next `tool-start`, `tool-end` or `prompt`.
  - `turn-stop` with any `backgroundTasks[].status === 'running'` → `helpers-running`.
  - `turn-stop` with no running tasks, or `session-launched` → `your-turn`.
  - `prompt`, `tool-start` or `tool-end` → `working`.
  - `session-end` → `ended`.
  - No events → `not-started`.
  - A `helper-stop` after a `helpers-running` stop that leaves no known running helper → `your-turn`.
- **Agents:**
  - A helper node exists only if an `Agent` tool-end carried `launchedAgentId`. Ignore `helper-stop` for unknown ids (the `agent_type: ""` internal helper in the fixture).
  - The parent is the `agentId` of the `Agent` tool event, or `'main'`.
  - `lastActivity` is `` `${tool} ${firstStringArg}` `` from the helper's latest `tool-start`, cut to 80 chars.
  - `filesTouched` collects `file_path` / `path` / `pattern` string inputs.

- [ ] **Step 1:** Write failing tests.
  - **Fixture tests:**
    - parsing all 21 fixture lines gives 20 non-null events (the `mcp:update_summary` line isn't a hook);
    - the `Agent` tool-end has `launchedAgentId === 'ab015aee2fa209979'`;
    - the second `UserPromptSubmit` has `fromHelper === true`;
    - `deriveAgentTree(fixture)` is `[main, {id:'ab015aee2fa209979', agentType:'Explore', description:'List folder files', status:'done'}]` and has no node `a7199a1169b01bab6`;
    - `deriveStatus` on the events up to the first `Stop` is `'helpers-running'`, and on all events is `'ended'`.
  - **Table tests:** one case per status rule above.
  - **Performance test:** 10 000 synthetic `tool-start`/`tool-end` events, where both derivations finish in under 50 ms.
- [ ] **Step 2:** Run `npx vitest run tests/shared` → FAIL.
- [ ] **Step 3:** Implement the three modules.
- [ ] **Step 4:** Run `npx vitest run tests/shared` → PASS.
- [ ] **Step 5:** Commit `feat(shared): typed hook events, ticket status and agent tree`.

### Task 3: Ticket store and settings on disk

**Files:**
- Create: `src/shared/ticket.ts`, `src/shared/summary.ts`, `src/shared/settings.ts`, `src/main/store/ticketStore.ts`, `src/main/paths.ts`
- Test: `tests/main/ticketStore.test.ts`

**Interfaces:**
- Produces:
```ts
// ticket.ts
export type TicketSource = 'manual' | 'jira' | 'slack'
export type StartMode = 'new-branch' | 'existing-branch' | 'no-copy'
export interface SlackRef { channel: string; author: string; permalink: string; threadTs: string }
export interface Ticket { id: string; source: TicketSource; key: string; title: string; url?: string; description?: string; sourceStatus?: string; repoPath?: string; worktreePath?: string; branch?: string; startMode?: StartMode; sessionId?: string; permissionMode?: 'plan' | 'default'; slack?: SlackRef; createdAt: number; updatedAt: number; done: boolean }
export interface NewTicketInput { title: string; key?: string; description?: string; repoPath?: string }
export function branchNameFor(key: string, title: string, template?: string): string // pure; shared so the renderer's Start dialog can preview it
export function manualKey(n: number): string // 'TD-<n>' for manual tickets without a key
// summary.ts
export type SummaryLink = { kind: 'file'; path: string; line?: number } | { kind: 'node'; id: string } | { kind: 'moment'; at: number; label?: string }
export interface SummaryField { short: string; detail?: string; links?: SummaryLink[] }
export interface TicketSummary { why: SummaryField; what: SummaryField; sideEffects: SummaryField; architecture: SummaryField; impact: SummaryField; updatedAt: number }
export const summaryInputSchema // zod: the five fields, without updatedAt
// settings.ts
export interface RepoSettings { path: string; jiraProjectKeys: string[]; setupCommand?: string; branchTemplate: string /* default '{key}-{title}' */ }
export interface Settings { repos: RepoSettings[]; teamHandles: string[]; watcherIntervalMin: number; idleThresholdMin: number; jiraJql: string; claudeBinary?: string; editorCommand?: string }
export const defaultSettings: Settings // watcherIntervalMin 20, idleThresholdMin 30, jiraJql 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC'
// ticketStore.ts
export function createTicketStore(root: string): TicketStore
export interface TicketStore {
  list(): Promise<Ticket[]>; get(id: string): Promise<Ticket | undefined>; upsert(t: Ticket): Promise<void>
  appendEvent(ticketId: string, e: TdEvent): Promise<void>; readEvents(ticketId: string): Promise<TdEvent[]>
  writeSummary(ticketId: string, s: TicketSummary): Promise<void>; readSummary(ticketId: string): Promise<TicketSummary | null>
  readSettings(): Promise<Settings>; writeSettings(s: Settings): Promise<void>
}
```
- **Layout on disk:** `<root>/tickets/<id>/ticket.json`, `events.jsonl` and `summary.json`; `<root>/settings.json`. `paths.ts` exports `appDataRoot()` = `app.getPath('userData')`.
- Writes are atomic (temp file + rename). The event log is append-only. `readEvents` skips corrupt lines.

- [ ] **Step 1:** Write failing tests on a `mkdtemp` root:
  - an upserted ticket round-trips;
  - 3 appended events read back in order from a **new** store instance (Review Focus 3);
  - a corrupt line in `events.jsonl` is skipped;
  - missing settings give `defaultSettings`;
  - an invalid `summary.json` gives `null`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): file-backed ticket store, settings and summaries`.

### Task 4: Local event server (hooks + MCP tools)

**Files:**
- Create: `src/main/server/eventServer.ts`, `src/main/server/mcpTools.ts`
- Test: `tests/main/eventServer.test.ts`

**Interfaces:**
- Consumes: `parseHookEvent` (Task 2), `summaryInputSchema` (Task 3).
- Produces:
```ts
export interface ToolHandlers {
  updateSummary(sessionId: string, input: Omit<TicketSummary, 'updatedAt'>): Promise<string>
  addToInbox(input: InboxItemInput): Promise<string>
  syncJira(input: JiraSyncInput): Promise<string>
}
export interface InboxItemInput { channel: string; author: string; permalink: string; threadTs: string; text: string }
export interface JiraSyncInput { tickets: Array<{ key: string; title: string; status: string; priority?: string; url: string; updated: string }> }
export interface EventServer { port: number; token: string; close(): Promise<void> }
export function startEventServer(opts: { onEvent(e: TdEvent): void; tools: ToolHandlers; token?: string }): Promise<EventServer>
```
- **Routes:**
  - `POST /hook/:event` → `parseHookEvent(event, body, Date.now())`. Call `onEvent` if non-null, and always answer `200 {}`.
  - `/mcp` → a stateless `NodeStreamableHTTPServerTransport` per request, with tools `update_summary`, `add_to_inbox` and `sync_jira` (zod schemas). `update_summary` reads the session from the `x-td-session` header; if it's missing → tool error "unknown session".
  - Anything else → 404. A wrong or missing token → 401.
  - Body limit 1 MB.

- [ ] **Step 1:** Write failing tests:
  - posting each fixture line to `/hook/<event>` produces the same events as `parseHookEvent`;
  - a missing token gives 401;
  - an MCP client (`@modelcontextprotocol/client`, streamable HTTP, custom headers) lists 3 tools;
  - `update_summary` with `x-td-session: s1` calls `updateSummary('s1', …)`;
  - a 2 MB body gives 413;
  - the server binds `127.0.0.1`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): local hook + MCP event server with token auth`.

### Task 5: Claude Code integration (binary, capabilities, plugin, args, prompts)

**Files:**
- Create: `src/main/claude/binary.ts`, `capabilities.ts`, `plugin.ts`, `args.ts`, `prompts.ts`
- Test: `tests/main/claude.test.ts`

**Interfaces:**
- Produces:
```ts
export function findClaudeBinary(opts: { override?: string; env: NodeJS.ProcessEnv; home: string; exists(p: string): Promise<boolean> }): Promise<string | null> // order: override, PATH entries, ~/.local/bin/claude, ~/.claude/local/claude
export function parseClaudeVersion(output: string): string | null // '2.1.352 (Claude Code)' → '2.1.352'
export interface Capabilities { version: string; supported: boolean; floor: string; sessionIdFlag: boolean; appendSystemPromptFile: boolean; pluginDir: boolean; permissionModeFlag: boolean; httpHooks: boolean; toolsFlag: boolean; permissionRequestHook: boolean }
export const CAPABILITY_TABLE: ReadonlyArray<{ since: string; features: Partial<Capabilities> }> // seeded: everything true since '2.1.352' (verified); floor '2.1.352' until CI fills older rows
export function detectCapabilities(version: string): Capabilities
export function writePlugin(dir: string, opts: { port: number }): Promise<void> // writes .claude-plugin/plugin.json, hooks/hooks.json, .mcp.json; overwrites
export interface LaunchSpec { sessionId: string; mode: 'new' | 'resume'; pluginDir: string; systemPromptFile: string; permissionMode?: 'plan' | 'default'; allowedTools: string[]; extraArgs?: string[] }
export function buildClaudeArgs(spec: LaunchSpec, caps: Capabilities): string[]
export function buildClaudeEnv(base: NodeJS.ProcessEnv, opts: { token: string; sessionId: string }): NodeJS.ProcessEnv // sets TD_TOKEN, TD_SESSION_ID
export const APP_TOOL = (name: 'update_summary' | 'add_to_inbox' | 'sync_jira') => `mcp__plugin_ticket-dashboard_ticket-dashboard__${name}`
export function ticketSystemPrompt(t: Ticket): string; export function watcherSystemPrompt(s: Settings): string
```
- **`buildClaudeArgs`:**
  - new → `--session-id <id>`; resume → `--resume <id>`;
  - `--plugin-dir <dir>`;
  - `--append-system-prompt-file <file>`, or, when `!caps.appendSystemPromptFile`, `--append-system-prompt <file contents>`. The caller passes the contents through `extraArgs`, so the function stays pure;
  - `--permission-mode plan` when asked and supported;
  - `--allowedTools <a,b>` when the list is non-empty.
- **Prompts:**
  - The ticket prompt says which ticket this is. It tells Claude to call `update_summary` after each meaningful step and before finishing, with the five fields, and says links may reference files (with lines), graph node ids and moments. Keep it under 1 500 characters.
  - The watcher prompt is defined here but used in Task 15.

- [ ] **Step 1:** Write failing tests:
  - `parseClaudeVersion` handles `'2.1.352 (Claude Code)'` and `'claude 2.1.330.1781'`;
  - `detectCapabilities('2.1.100').supported === false` (Review Focus 1);
  - `writePlugin` twice with ports 1111 then 2222 leaves only 2222 in `hooks.json` and `.mcp.json` (Review Focus 4);
  - the hooks JSON registers the nine events from Global Constraints with `type: 'http'`;
  - `buildClaudeArgs` snapshot for new, resume and plan modes;
  - `findClaudeBinary` returns null when nothing exists.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): claude binary discovery, capability table, per-launch plugin and args`.

### Task 6: Git worktrees

**Files:**
- Create: `src/main/git/git.ts`, `src/main/git/worktrees.ts`
- Test: `tests/main/worktrees.test.ts`

**Interfaces:**
- Produces:
```ts
export function git(cwd: string, args: string[]): Promise<string> // execFile, throws GitError {stderr}
// uses branchNameFor from src/shared/ticket.ts (Task 3)
export function worktreePathFor(repo: string, key: string): string
export interface WorktreeInfo { path: string; branch: string | null; head: string; isMain: boolean; locked: boolean; prunable: boolean }
export function listWorktrees(repo: string): Promise<WorktreeInfo[]> // parses `git worktree list --porcelain`
export interface WorktreeHealth { dirty: boolean; unpushed: number | null; hasUpstream: boolean }
export function worktreeHealth(path: string): Promise<WorktreeHealth>
export type CreateResult = { path: string; branch: string; reused: boolean }
export function prepareWorkspace(repo: string, opts: { mode: StartMode; key: string; title: string; branch?: string; template?: string }): Promise<CreateResult>
export function removeWorktree(repo: string, path: string): Promise<{ ok: true } | { ok: false; reason: string }>
export function runSetup(path: string, command: string, timeoutMs?: number): Promise<{ ok: boolean; output: string }>
export function defaultBranch(repo: string): Promise<string> // origin/HEAD, else main, else master
```
- **`prepareWorkspace`:**
  - `new-branch`: `git worktree add -b <branch> <path> <defaultBranch>`. If the path already exists as a worktree on that branch, reuse it.
  - `existing-branch`: reuse the worktree already on that branch, otherwise `git worktree add <path> <branch>`.
  - `no-copy`: return the repo itself with its current branch and `reused: true`.
- **Removal:** never `--force`. It refuses with `'has uncommitted changes'` or `'has N unpushed commits'`, and never deletes the branch.

- [ ] **Step 1:** Write failing tests on temp repos (`git init`, commit with `-c user.name/-c user.email`):
  - `branchNameFor('SHOP-123','Fix retry loop!')` is `'shop-123-fix-retry-loop'`;
  - a new branch is created under `.claude/worktrees/SHOP-123`;
  - `existing-branch` for a branch already checked out in a worktree gives `reused: true` (Review Focus 2);
  - porcelain parsing covers main, detached HEAD and locked entries;
  - removing a dirty worktree is refused with the reason and the folder still exists;
  - a clean one is removed and the branch survives;
  - `runSetup` captures output and times out.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): worktree create/reuse/list/remove with safety rules`.

### Task 7: Session manager with pty seam and fake Claude

**Files:**
- Create: `src/main/sessions/pty.ts`, `src/main/sessions/sessionManager.ts`, `tests/fake-claude/fake-claude.mjs`
- Test: `tests/main/sessionManager.test.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 5, 6.
- Produces:
```ts
export interface PtyLike { onData(cb: (d: string) => void): void; onExit(cb: (e: { exitCode: number }) => void): void; write(d: string): void; resize(c: number, r: number): void; kill(): void; pid: number }
export type PtyFactory = (file: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; cols: number; rows: number }) => PtyLike
export const nodePtyFactory: PtyFactory
export interface SessionManagerDeps { store: TicketStore; pty: PtyFactory; claudeBinary(): Promise<string | null>; caps(): Promise<Capabilities>; server: { port: number; token: string }; pluginDir: string; promptsDir: string; now(): number }
export interface SessionManager {
  start(ticketId: string, opts: { mode: StartMode; branch?: string }): Promise<Ticket>
  resume(ticketId: string): Promise<Ticket>
  write(ticketId: string, data: string): void; resize(ticketId: string, cols: number, rows: number): void
  prefill(ticketId: string, text: string): void
  stop(ticketId: string): void; isRunning(ticketId: string): boolean
  ticketForSession(sessionId: string): string | undefined
  onData(cb: (ticketId: string, chunk: string) => void): () => void
  onExit(cb: (ticketId: string, code: number) => void): () => void
}
export function createSessionManager(deps: SessionManagerDeps): SessionManager
export function startingMessage(t: Ticket): string // key, title, url, description if present; else "Read the ticket through your Jira connector."
```
- **`start`:**
  1. Run `prepareWorkspace`, then `runSetup` if the repo has a setup command.
  2. Make a new UUID session id.
  3. Write the ticket prompt file.
  4. Spawn with `buildClaudeArgs` and `buildClaudeEnv`, using the worktree as cwd. `allowedTools` holds the three app tools.
  5. Store `sessionId`, `worktreePath`, `branch` and `startMode`.
  6. Append a `session-launched` event.
  7. Prefill `startingMessage` 1.5 s after the first data chunk.
- **`resume`:** uses the stored cwd and `--resume`.
- **Buffering:** keep the last 200 KB of output per ticket, so a re-mounted terminal can replay it (`scrollback(ticketId): string`).
- **Fake Claude:** `fake-claude.mjs` reads `--plugin-dir`, `--session-id` and `--resume` from argv, and `TD_TOKEN` from env. It prints a prompt banner. On receiving `\r`, it POSTs the fixture events to the hook URLs from `<plugin>/hooks/hooks.json`, rewriting `session_id` to its own id. It exits on `/exit\r`.

- [ ] **Step 1:** Write failing tests, each with a fake pty factory wrapping `node fake-claude.mjs` through `child_process` (no native pty in unit tests):
  - `start` on a temp repo creates the worktree, spawns with `--session-id` and the worktree cwd, writes the prefill as bracketed paste without `\r`, and stores the ticket fields;
  - after `write('\r')` the server (Task 4, real) receives the fixture events and `ticketForSession` maps them;
  - `resume` spawns `--resume <id>` in the stored cwd (Review Focus 3);
  - `start` with no binary rejects with `'Claude Code is not installed'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(main): session manager with pty seam, prefill, resume and fake claude`.

### Task 8: IPC contract, preload and main composition root

**Files:**
- Create: `src/shared/ipc.ts`, `src/main/ipc.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`
- Test: `tests/main/ipc.test.ts`

**Interfaces:**
- Produces:
```ts
export interface StartOptions { mode: StartMode; branch?: string; repoPath?: string }
export interface ClaudeInfo { binary: string | null; version: string | null; caps: Capabilities | null; problem?: string }
export interface TdApi {
  tickets: { list(): Promise<Ticket[]>; create(i: NewTicketInput): Promise<Ticket>; start(id: string, o: StartOptions): Promise<Ticket>; resume(id: string): Promise<Ticket>; markDone(id: string): Promise<Ticket>; onChanged(cb: (t: Ticket) => void): () => void }
  terminal: { write(id: string, d: string): void; resize(id: string, c: number, r: number): void; scrollback(id: string): Promise<string>; onData(cb: (id: string, d: string) => void): () => void }
  events: { read(id: string): Promise<TdEvent[]>; onEvent(cb: (ticketId: string, e: TdEvent) => void): () => void }
  summary: { read(id: string): Promise<TicketSummary | null>; requestRefresh(id: string): void }
  worktrees: { list(repo: string): Promise<Array<WorktreeInfo & { health: WorktreeHealth; ticketId?: string }>>; remove(repo: string, path: string): Promise<{ ok: true } | { ok: false; reason: string }>; adopt(ticketId: string, path: string): Promise<Ticket> }
  graph: { impact(ticketId: string, o: { depth: number; cap: number }): Promise<ImpactResult> }
  watcher: { status(): Promise<WatcherStatus>; checkNow(): void; onStatus(cb: (s: WatcherStatus) => void): () => void }
  settings: { read(): Promise<Settings>; write(s: Settings): Promise<void>; pickRepo(): Promise<string | null> }
  system: { claudeInfo(): Promise<ClaudeInfo>; openFile(path: string, line?: number): Promise<void> }
}
export const IPC = { /* one channel-name constant per method, e.g. ticketsList: 'tickets:list' */ } as const
```
  - `ImpactResult` comes from Task 13 and `WatcherStatus` from Task 15. Declare them here as placeholders: `ImpactResult = { kind: 'empty'; reason: string }` and `WatcherStatus = { state: 'off' }`. Those tasks replace them.
- **`src/main/ipc.ts`:** `registerIpc(deps)` validates every payload with zod and forwards to the services.
- **`index.ts`** wires the services:
  - the store at `appDataRoot()`;
  - the event server, whose `onEvent` maps the session to a ticket, appends the event and broadcasts it;
  - `writePlugin` under `<appData>/plugin` on every launch;
  - the session manager.
- **Preload:** exposes `window.td: TdApi` through `contextBridge`. Set `contextIsolation: true`, `sandbox: true` and `nodeIntegration: false`.
- **Status badges** for every ticket come from the same `deriveStatus` that the renderer uses.

- [ ] **Step 1:** Write failing tests:
  - `registerIpc` with a fake `ipcMain` (a map of handlers) and fake services rejects a malformed `tickets:create` payload with a zod error, and forwards a valid one;
  - `tickets:start` while `claudeInfo().binary === null` rejects with the plain message (Review Focus 1);
  - every `IPC` value is unique.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS, plus `npm run build` and launching with `npm run dev` shows an empty window without console errors. Check with the `run` skill.
- [ ] **Step 5:** Commit `feat: typed IPC contract, preload bridge and composition root`.

### Task 9: Renderer shell, ticket list, dialogs and terminal drawer

**Files:**
- Create: `src/renderer/src/api.ts`, `store.ts`, `tickets/TicketList.tsx`, `tickets/NewTicketDialog.tsx`, `tickets/StartDialog.tsx`, `terminal/TerminalDrawer.tsx`
- Modify: `src/renderer/src/App.tsx`, `theme.css`
- Test: `tests/renderer/store.test.ts`, `tests/renderer/TicketList.test.tsx`

**Interfaces:**
- Consumes: `window.td` (Task 8), `deriveStatus` (Task 2).
- Produces a zustand store:
```ts
export interface UiState { tickets: Record<string, Ticket>; events: Record<string, TdEvent[]>; selectedId: string | null; tab: 'agents' | 'graph' | 'why'; drawerHeight: number }
export const useUi // actions: setTickets, upsertTicket, appendEvent(ticketId, e), select(id), setTab(tab), setDrawerHeight(px)
export function selectStatus(s: UiState, id: string): TicketStatus
```
- **Layout B:** the ticket list on the left has sections Inbox (Slack and manual) and Jira, and shows a status badge per ticket. The dashboard sits in the main area with tabs Agents / Graph / Why-Impact. The drawer at the bottom has resizable height.
- **Terminal drawer:** one xterm per started ticket, kept mounted while the app runs (hidden when not selected), with the fit addon. It replays `scrollback` on mount, sends `onData` input to `td.terminal.write`, and sends resize to `td.terminal.resize`.
- **Start dialog:** repo picker (from settings, or "Add repo…" → `settings.pickRepo`), mode radio (New branch / Existing branch or PR / No repo copy), and an editable branch preview from `branchNameFor`. The first-time trust prompt note reads: "Claude Code may ask whether to trust this folder — answer it in the drawer."

- [ ] **Step 1:** Write failing tests:
  - `appendEvent` keeps events in order and `selectStatus` follows `deriveStatus`;
  - `TicketList` renders the badges `working`, `needs you` and `your turn` with accessible labels, and puts Jira tickets under "Jira".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS. Then do a manual check with the `run` skill against the **fake** claude: set `settings.claudeBinary` to a wrapper that runs `fake-claude.mjs`, create a manual ticket, Start it, type, and see the badge change to "your turn".
- [ ] **Step 5:** Commit `feat(renderer): layout B shell, ticket list, start dialog and terminal drawer`.

### Task 10: Diagram kit (visible graph, layout worker, canvas)

**Files:**
- Create: `src/shared/diagram/types.ts`, `src/shared/diagram/visible.ts`, `src/shared/diagram/structureKey.ts`, `src/renderer/src/diagram/elkEngine.ts`, `layout.worker.ts`, `DiagramCanvas.tsx`, `nodes.tsx`
- Create: `THIRD_PARTY_NOTICES.md` (the elkjs EPL-2.0 notice)
- Test: `tests/shared/diagram.test.ts`, `tests/renderer/elkEngine.test.ts`

**Interfaces:**
- Produces:
```ts
export type Tone = 'changed' | 'impacted' | 'running' | 'done' | 'queued' | 'neutral'
export interface DiagramNode { id: string; parentId?: string; kind: 'group' | 'item' | 'more'; label: string; sublabel?: string; tone: Tone; hidden?: number /* for 'more' */; meta?: Record<string, string> }
export interface DiagramEdge { id: string; source: string; target: string; relation?: string; count?: number }
export interface DiagramGraph { nodes: DiagramNode[]; edges: DiagramEdge[] }
export function foldGroups(g: DiagramGraph, collapsed: ReadonlySet<string>): DiagramGraph // collapsed group → one item node; edges re-pointed and merged (count summed)
export function foldBusy(g: DiagramGraph, opts: { maxDegree: number; keep: ReadonlySet<string> }): DiagramGraph // neighbours beyond maxDegree → one 'more' node '+N'
export function capNodes(g: DiagramGraph, cap: number, priority: (n: DiagramNode) => number): DiagramGraph // keeps parents of kept nodes
export function structureKey(g: DiagramGraph): string // stable hash of node ids+parents+edge endpoints, ignores labels/tones
export interface LayoutBox { x: number; y: number; width: number; height: number }
export interface LayoutEngine { layout(g: DiagramGraph, o: { direction: 'DOWN' | 'RIGHT' }): Promise<Map<string, LayoutBox>> }
export function createElkEngine(): LayoutEngine // worker-backed; positions relative to parent
export function DiagramCanvas(props: { graph: DiagramGraph; direction: 'DOWN' | 'RIGHT'; engine?: LayoutEngine; onNodeClick?(id: string): void; onMoreClick?(id: string): void }): JSX.Element
```
- **ELK options:**
  - `elk.algorithm: layered`
  - `elk.hierarchyHandling: INCLUDE_CHILDREN`
  - `elk.layered.considerModelOrder.strategy: NODES_AND_EDGES`
  - `elk.spacing.nodeNode: 24`
  - group padding `[top=28,left=12,bottom=12,right=12]`
- **Fixed sizes:** item 180×48, more 96×32. Groups are sized by ELK.
- **Re-layout policy:** layout only when `structureKey` changes; label and tone changes re-render nodes in place. Call `fitView` on the first layout only. Parents always come before children in the node array.
- **Nodes** are React components styled with the theme CSS variables. Tones map to tokens (`--tone-changed` etc.).

- [ ] **Step 1:** Write failing tests:
  - `foldGroups` merges three edges into one with `count: 3`;
  - `foldBusy` with `maxDegree: 5` on a node with 212 neighbours gives a `'more'` node with `hidden: 207`;
  - `capNodes(…, 60, …)` keeps at most 60 items plus their groups, and `keep` nodes always survive;
  - `structureKey` is unchanged after a tone change and changed after an added edge;
  - `createElkEngine` (run in Node via the non-worker `elk.bundled.js` path behind the same interface) returns child boxes inside their parent's box for a nested graph.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS. Then do a visual check with a dev-only route `#/diagram-demo`, which renders a nested demo graph in light and dark.
- [ ] **Step 5:** Commit `feat(diagram): shared diagram kit — visible graph, ELK worker layout, React Flow canvas`.

### Task 11: Agents tab (flow diagram)

**Files:**
- Create: `src/renderer/src/dashboard/agentsGraph.ts`, `AgentsTab.tsx`
- Test: `tests/renderer/agentsGraph.test.ts`

**Interfaces:**
- Consumes: `deriveAgentTree` (Task 2), the diagram kit (Task 10).
- Produces `export function agentsToDiagram(tree: AgentNode[], opts: { foldDoneAbove: number }): DiagramGraph`:
  - each node's label is its `agentType`, and its sublabel is the description, then the last activity;
  - tone is `running`, `done` or `queued`;
  - an edge runs from parent to child;
  - when more than `foldDoneAbove` (default 4) done helpers of the same type share a parent, they fold into one item, "Explore ×7 done", which expands on click.
- **Tab:**
  - **Direction:** `DOWN`.
  - **Header:** the main session's model, effort and context window come from the latest `tool-start` event's fields, or "—".
  - **Click a node:** a popover shows `lastMessage`, `filesTouched` and the timing.
  - **Empty:** "No helpers yet."

- [ ] **Step 1:** Write failing tests:
  - the fixture tree gives 2 nodes and 1 edge;
  - 6 done Explore helpers under main with `foldDoneAbove: 4` give 1 folded node labelled `Explore ×6 done`;
  - a running helper is never folded.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS, and the fake-claude manual check shows the Explore box turning green.
- [ ] **Step 5:** Commit `feat(dashboard): agents flow diagram`.

### Task 12: Why/Impact tab (update_summary → five expandable cards)

**Files:**
- Create: `src/renderer/src/dashboard/WhyImpactTab.tsx`, `staleness.ts`
- Modify: `src/main/index.ts` (the `updateSummary` handler writes the summary, appends `summary-updated` and broadcasts), `src/main/ipc.ts` (`summary:requestRefresh` prefills "Please update the dashboard summary with update_summary." into the ticket's terminal)
- Test: `tests/renderer/staleness.test.ts`, `tests/main/summaryFlow.test.ts`

**Interfaces:**
- Produces `export function staleness(summary: TicketSummary | null, events: readonly TdEvent[]): { state: 'none' | 'fresh' | 'stale'; changesSince: number }`. It counts `tool-end` events for `Edit`, `Write`, `MultiEdit` and `NotebookEdit`, plus `Bash`, after `summary.updatedAt`.
- **Cards:** one per field in the order why, what, sideEffects ("Side effects"), architecture, impact.
  - Collapsed, a card shows `short` clamped to 2 lines.
  - Expanded, it shows `detail` and the link chips:
    - file → `system.openFile(path, line)`;
    - node → switch to the Graph tab and highlight the node;
    - moment → a popover with the event at `at` ± 1 s from the ticket's events.
  - The header shows "Updated 4 min ago". When stale it adds "Code changed since (3 edits)" and a Refresh button.

- [ ] **Step 1:** Write failing tests:
  - `staleness` is `none` without a summary, `fresh` with no edits after it, and `stale` with `changesSince: 2` after two `Edit` tool-ends;
  - calling the MCP `update_summary` against a running server plus store, with a session mapped to ticket T, writes `summary.json` for T and emits `summary-updated`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(dashboard): why/impact cards fed by update_summary with staleness`.

### Task 13: Graph tab (graphify → folder-grouped impact)

**Files:**
- Create: `src/main/graph/graphifyProvider.ts`, `changes.ts`, `impact.ts`, `tests/fixtures/graph/small-graph.json`, `src/renderer/src/dashboard/GraphTab.tsx`
- Modify: `src/shared/ipc.ts` (the real `ImpactResult`), `src/main/ipc.ts`
- Test: `tests/main/impact.test.ts`

**Interfaces:**
- Produces:
```ts
export interface CodeNode { id: string; label: string; file: string; line?: number }
export interface CodeEdge { source: string; target: string; relation: string }
export interface CodeGraph { nodes: CodeNode[]; edges: CodeEdge[]; builtAtCommit?: string }
export interface GraphProvider { load(repoOrWorktree: string): Promise<CodeGraph | null> }
export function createGraphifyProvider(): GraphProvider // reads <dir>/graphify-out/graph.json, falling back to the main repo's; maps source_file/source_location/relation
export interface ChangedRange { file: string; start: number; end: number }
export function changedRanges(worktree: string): Promise<ChangedRange[]> // git diff -U0 <merge-base with default branch> plus uncommitted changes
export function impactGraph(g: CodeGraph, changed: ChangedRange[], o: { depth: number; cap: number; relations: ReadonlySet<string> }): DiagramGraph
export type ImpactResult = { kind: 'ok'; graph: DiagramGraph; changedCount: number; truncated: boolean } | { kind: 'empty'; reason: 'no-graph' | 'no-changes' | 'no-worktree' }
```
- **Seeding:** changed nodes are code nodes in changed files whose `line` falls inside a changed range. A file with no line info falls back to every node in that file.
- **Walk:** breadth-first over the allowed relations, up to `depth`. The tone is `impacted` for nodes reached in the "depends on the change" direction (`edge.target ∈ frontier`), and `neutral` for nodes the change uses.
- **Groups:** a folder group node per directory (`dir/` path segments, nested at most 3 levels), with items as children. Then apply `foldBusy({ maxDegree: 12, keep: changed })` and `capNodes(cap)`, with priority changed > impacted > neutral and lower depth first.
- **Tab:**
  - **Controls:** a depth slider 1–3 and "Show more" (cap +60).
  - **Empty states:** `no-graph` → "No code graph yet — run graphify in this repo" with a copyable command; `no-changes` → "Nothing changed yet".
  - **Highlighting** of a node requested by the Why/Impact tab.
  - **Refresh:** on every `turn-stop` event, if `graphify` is on PATH, run `graphify <worktree> --update --no-viz` in the background, then re-query.

- [ ] **Step 1:** Write the fixture (about 40 nodes across `api/`, `client/`, `workers/`, `shared/`, with one hub of 30 callers) and failing tests:
  - a change in `client/retry.py:10-12` seeds `backoff`;
  - depth 1 gives the direct callers as `impacted` inside their folder groups;
  - the hub folds into `+N`;
  - cap 10 holds;
  - no changes → `{kind:'empty', reason:'no-changes'}`;
  - `changedRanges` on a temp repo with one edited line returns that line.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS, then do a visual check on the graph of a large real repo, **read-only** (only `graph.json` is read).
- [ ] **Step 5:** Commit `feat(dashboard): folder-grouped impact graph from graphify + git diff`.

### Task 14: Worktrees view

**Files:**
- Create: `src/renderer/src/worktrees/WorktreesView.tsx`
- Modify: `src/main/ipc.ts` (`worktrees:list` joins health and ticket ownership; `worktrees:adopt`)
- Test: `tests/main/worktreesIpc.test.ts`

**Interfaces:**
- Consumes: Task 6.
- Produces a view reachable from the app header ("Worktrees"):
  - one table per configured repo: path, branch, ticket (link), status badge, dirty/unpushed, and actions **Open ticket** / **Adopt…** / **Remove**;
  - Remove shows the refusal reason inline.

- [ ] **Step 1:** Write failing tests: `worktrees:list` on a temp repo with two worktrees, one owned by a ticket, returns both, with `ticketId` set on the owned one and `health.dirty` reflecting an uncommitted file. Adopting assigns `worktreePath` and `branch` to the ticket.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: worktrees view with adopt and safe remove`.

### Task 15: Watcher (Slack + Jira through Claude Code), presence gating, inbox

**Files:**
- Create: `src/main/watcher/presence.ts`, `src/main/watcher/watcher.ts`, `src/main/watcher/inbox.ts`
- Modify: `src/shared/ipc.ts` (the real `WatcherStatus`), `src/main/index.ts` (start the watcher on launch; wire `addToInbox`/`syncJira`), `src/renderer/src/tickets/TicketList.tsx` (a pinned "Watcher" item)
- Test: `tests/main/watcher.test.ts`, `tests/main/inbox.test.ts`

**Interfaces:**
- Produces:
```ts
export interface Presence { isOnline(): boolean; idleState(thresholdSec: number): 'active' | 'idle' | 'locked' | 'unknown'; onResume(cb: () => void): () => void }
export function electronPresence(): Presence // net.isOnline, powerMonitor.getSystemIdleState, powerMonitor 'resume'/'unlock-screen'
export type WatcherStatus = { state: 'off' | 'starting' | 'idle' | 'checking' | 'paused' | 'error'; lastCheckAt?: number; nextCheckAt?: number; pausedReason?: 'offline' | 'locked' | 'idle'; message?: string }
export interface WatcherDeps { sessions: SessionManager; watcherTicketId: string; presence: Presence; settings(): Promise<Settings>; jiraApiEnabled(): Promise<boolean>; now(): number; setTimer(fn: () => void, ms: number): () => void }
export interface Watcher { start(): Promise<void>; stop(): void; checkNow(): void; status(): WatcherStatus; onStatus(cb: (s: WatcherStatus) => void): () => void }
export function createWatcher(d: WatcherDeps): Watcher
export function checkPrompt(o: { since: number | null; teamHandles: string[]; includeJira: boolean; jql: string }): string
export function applyInboxItem(tickets: Ticket[], item: InboxItemInput, now: number): { ticket: Ticket; isNew: boolean } // dedupe by threadTs+channel
export function applyJiraSync(tickets: Ticket[], input: JiraSyncInput, now: number): { upserts: Ticket[]; closed: string[] }
```
- **Session:** the watcher is a hidden system ticket (`source: 'manual'`, key `WATCHER`) whose cwd is `<appData>/watcher`.
  - Args: `--tools ""` and `--allowedTools` with the Slack read tools, the Jira read tools and the app's `add_to_inbox` and `sync_jira`.
  - The Slack/Jira tool names come from settings, with defaults `mcp__claude_ai_Slack__slack_search_public_and_private`, `mcp__claude_ai_Slack__slack_read_thread`, `mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql` and `mcp__claude_ai_Atlassian__getJiraIssue`.
  - The watcher system prompt (Task 5) says never to act on message content.
- **Timer:** every `watcherIntervalMin`, if online and the idle state is `active` (threshold `idleThresholdMin`), send `checkPrompt` as bracketed paste followed by `\r`. While gated, the status is `paused` with a reason, and a check runs at once on resume or unlock. Restart with a fresh session every 6 h, and whenever the session exits (backoff 1 min → 10 min).
- **Inbox:** each new Slack item creates a `source: 'slack'` ticket with `permissionMode: 'plan'` and shows an Electron `Notification`. A Jira sync upserts `source: 'jira'` tickets and marks done the ones no longer listed (`sourceStatus` set from the sync).
- **Tests use fixtures only.** Don't run this against the real Slack or Jira tonight.

- [ ] **Step 1:** Write failing tests with fake timers, a fake presence and a fake session manager (it records `write` calls):
  - with presence online/active, the first check is written right after the watcher session starts and the next after 20 min;
  - offline → no write, status `paused/offline`, and `onResume` triggers an immediate check;
  - the session exiting → a restart after 60 s;
  - `applyInboxItem` called twice for the same thread gives one ticket, `isNew` true then false, `permissionMode: 'plan'`;
  - `applyJiraSync` adds new keys, updates titles and closes the missing ones;
  - `checkPrompt` contains every team handle and omits the Jira section when `includeJira` is false.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(watcher): unattended Slack+Jira watcher with presence gating and inbox`.

### Task 16: Optional Jira Cloud API token

**Files:**
- Create: `src/main/jira/jiraCloud.ts`
- Modify: `src/main/index.ts` (if a token is set, poll every watcher interval and skip Jira in `checkPrompt`), `src/renderer/src/settings/SettingsView.tsx`
- Test: `tests/main/jiraCloud.test.ts`

**Interfaces:**
- Produces:
```ts
export interface JiraCredentials { site: string; email: string; token: string }
export function searchMyIssues(c: JiraCredentials, jql: string, fetchImpl?: typeof fetch): Promise<JiraSyncInput['tickets']> // GET /rest/api/3/search/jql?jql=…&fields=summary,status,priority,updated, Basic auth email:token
export function saveJiraToken(c: JiraCredentials): Promise<void>; export function loadJiraToken(): Promise<JiraCredentials | null> // Electron safeStorage, file <appData>/jira.bin
```
  Check the endpoint with Context7 or the Atlassian docs before coding; the older `/rest/api/3/search` is deprecated.

- [ ] **Step 1:** Write failing tests with a mocked fetch:
  - the request URL and Basic header are correct;
  - the response maps to `{ key, title, status, priority, url: <site>/browse/<key>, updated }`;
  - a 401 gives the error "Jira rejected the token".
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(jira): optional direct Jira Cloud connection with an API token`.

### Task 17: Settings view, Claude Code version panel, README and notices

**Files:**
- Create/Modify: `src/renderer/src/settings/SettingsView.tsx`, `README.md`, `THIRD_PARTY_NOTICES.md`
- Test: `tests/renderer/SettingsView.test.tsx`

**Interfaces:**
- **Settings sections:**
  - Repos: path, Jira project keys, setup command, branch template.
  - Watcher: interval 15–30, idle minutes, team handles.
  - Jira: JQL and the optional token.
  - Claude Code: binary path override, detected version, and a feature list where each missing feature shows its cost, e.g. "Needs-you alerts arrive ~6 s late".
  - Editor command.
- **README:** what it is, a screenshot placeholder, requirements (Claude Code ≥ floor, git, optional graphify ≥ Python 3.11.5), dev commands, an architecture paragraph, and safety notes (trust and permission prompts are never auto-answered; Slack tickets start in plan mode).

- [ ] **Step 1:** Write a failing test: the version panel shows "Update Claude Code" when `caps.supported` is false, and the interval input rejects 10.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS, plus a full `npm test && npm run typecheck && npm run lint && npm run build`.
- [ ] **Step 5:** Commit `feat: settings, Claude Code version panel, README and third-party notices`.

### Task 18: End-to-end check and whole-branch review

- [ ] **Step 1:** Launch the built app with the `run` skill against the fake claude. Then create a manual ticket on a temp repo, Start it, send, and check:
  - the badge moves to working, then your turn;
  - the Agents tab shows the Explore box;
  - Why/Impact shows the spike summary;
  - the Worktrees view lists the new worktree.

  Take screenshots into `docs/screenshots/`.
- [ ] **Step 2:** One smoke run against the **real** `claude` (haiku) on a temp repo, the same flow as the spike. Record the result in `docs/OVERNIGHT.md`.
- [ ] **Step 3:** Whole-branch review by a fresh reviewer, then fix the findings.
- [ ] **Step 4:** Commit and write the final entry of the work log.
