# Ticket Dashboard for Claude Code: Design

Working name: **Ticket Dashboard** (final name is the user's call).
Date: 2026-12-21. Status: draft for review.

How to read this: **(decided)** marks what the user chose. **(proposal)** marks a call made during design that can still be changed. Anything marked **(unverified)** has not been checked against docs or a running system.

## What changed during the build (2026-12-21)

The sections below are kept as designed. Where the shipped app differs, this list says what shipped, in one line each, with the ruling that settled it (R… in the build ledger; I…/M… in the final fix wave).

- **§5, §6.1 row C, §10:** the watcher is exactly the dropped option C, one headless `claude -p` per check (R21); the Anthropic-terms check applies to it directly (a decision for the author).
- **§7.1:** no history backfill (getSessionMessages dropped); "one per ticket + one watcher" is one pty per ticket plus one short `claude -p` process per watcher check (R21).
- **§7.2:** a ticket missing from a sync gets "Not in your open Jira list" (R15); a Jira done never closes a started ticket, it shows "Done in Jira" (I5); Jira project keys pre-select the repo in the Start dialog (M17); there is no "delete the repo copy" offer on finish (the Worktrees view removes worktrees).
- **§7.3:** no repo copy runs in plan mode, kept for Resume (I8); Resume after a restart is a button, not automatic.
- **§7.4:** replaced by R21: no pinned session and no typed check, a read-only run log; `dontAsk`, `--tools ""`, `--allowedTools`, `--no-session-persistence`; failures back off and are capped, denials of read tools have their own cap, refused write tools only warn (I6); the first check needs a Slack or Jira connector (I6); unpackaged runs need `TD_WATCHER=1` (I1).
- **§7.5 kit:** folders fold in the Graph tab (M5); the Agents tab folds helpers itself but shares the edge-merge step; no dagre fallback.
- **§7.5 Agents:** built from hook events only (no getSessionMessages history).
- **§7.5 Graph:** the diff starts at the graph's `built_at_commit` with old-side lines (R14), or at the merge-base, marked approximate, when that commit is unknown or not an ancestor (I10); refresh only on click with `graphify update <main repo>` (R6′); the worktree's own graph first; `indirect_call` is a relation.
- **§7.5 Why/Impact:** chips are file links only, opened in the ticket's worktree; moment and node links were dropped (I9).
- **§7.6:** hooks are UserPromptSubmit, PreToolUse, PostToolUse, SubagentStop, Stop, PermissionRequest, Notification, SessionEnd, plus Elicitation, StopFailure and Interrupt behind a capability (R18), and no SessionStart, which has no http hooks (M2); each process has its own token bound to its ticket, which follows /clear (R18, I3); `add_to_inbox` and `sync_jira` are watcher-only through an MCP-only watcher plugin (R21); there is no `get_ticket`.
- **§7.7:** prompts are regenerated on every launch, not files the user edits.
- **§7.8:** storage also holds `events.jsonl` per ticket, `watcher-log.jsonl`, `jira.bin` (encrypted with safeStorage), and the `prompts/`, `plugin/` and `watcher-plugin/` folders.
- **§7.9:** the floor is 2.1.259, assumed, with a `verified` flag (R5); the only fallbacks are the inline system prompt and the plan-flag check, nothing turns a failing feature off, there is no CI across versions, and "several installs" is a path override (M1).
- **§8:** no per-launch secret: per-process tokens, bound to their ticket (R18, I3).
- **§11:** the flag combination and the watcher's tool limits were verified in spikes 1–3.

---

## 1. Problem

In the user's words:

- "While using Claude Code, there is too much text, which is hard to consume and even harder to understand and visualise."
- "For each Jira task, I need to come to Claude Code again to solve the problem. I don't want that."
- When someone tags him or his team in Slack, that request should turn into work without him having to start it by hand.

In short:
1. **Understanding Claude's work.** It is hard to see what a session did, which helpers it ran, and what its changes touch.
2. **Starting work.** Every Jira ticket or Slack request needs Claude Code set up again by hand.

## 2. Vision

**A desktop app that wraps the real Claude Code.** Every piece of work (a Jira ticket, a Slack mention or a ticket you create) is a ticket on one board. Each ticket has its own live Claude Code session running on your machine. You type to Claude inside the app, and a dashboard next to the session shows what is happening: which helpers are running, what the change touches in the codebase, and why/what/side effects/architecture/impact in a few cards. **(decided)**

- It is **open source**, so other Claude Code users can run it. **(decided)**
- It **uses the user's own local Claude Code**, with their login, settings, CLAUDE.md, skills and plugins. It is a wrapper, not a replacement. **(decided)**
- It adds **its own system prompts** and a **dashboard pane** to make the work easier to see and understand. **(decided)**

## 3. Who it's for

- First: the user, a developer who runs several Claude Code sessions at once, works from Jira tickets and gets asks in Slack.
- Then: any developer who uses Claude Code locally with a Claude subscription or an API key.

## 4. Goals, non-goals, anti-goals

**Goals (first version)**
- One board holding Jira tickets and the app's own tickets (Slack mentions and hand-made ones). **(decided)**
- One live Claude Code session per ticket, which you use from inside the app with minimal latency. **(decided)**
- Several tickets' sessions run at once, and switching tickets doesn't stop any of them. **(proposal)**
- A dashboard per ticket with three tabs: Agents, Graph and Why/Impact. **(decided)**
- Slack mentions of you or your team handles become Inbox tickets, checked every 15–30 minutes. **(decided)**
- It works with whatever Claude Code version each user has installed (§7.9). **(decided)**
- Jira tickets come in through the Jira connector in the user's own Claude Code, with an optional Jira API token for a direct connection. **(decided)**

**What success looks like (proposal)**
- You never open a separate terminal to work on a ticket.
- You can open any ticket and answer "why, what, side effects, architecture, impact" in under a minute without scrolling through Claude's output.
- You can see which helpers a session ran and what each one looked at, without reading the transcript.

**Non-goals for the first version**
- Writing back to Jira (changing status, posting comments). The app only reads Jira. **(proposal)**
- Claude starting work on Slack tickets by itself (auto-triage). This is a follow-up. **(decided)**
- A built-in chat UI that replaces Claude Code's terminal. This is a follow-up for API-key users. **(proposal)**
- Team or multi-user features, cloud sync, hosting.
- Windows. Mac and Linux come first. **(proposal)**

**Anti-goals (things that would make it a failure even if it works)**
- Drifting away from real Claude Code. If a feature only works by changing, replacing or working around Claude Code, it doesn't belong.
- Sending users' code, tickets or Slack messages to any server run by this project.
- Acting on Slack text without the user seeing it first.
- Needing Slack or Jira admin approval to get started.

## 5. Constraints

- **Anthropic's terms.** Products built on the Agent SDK must use API keys; offering claude.ai (subscription) login needs Anthropic's approval. Users may sign in to the **unmodified Claude Code program** with their own subscription, including when another product hosts it. That is why the app runs the user's installed `claude` in a terminal rather than driving it through the SDK.
  - The same page also sets conditions on running Claude Code inside a product: agree to Anthropic's Commercial Terms, don't modify the program, and don't remove or restrict any of its sign-in methods.
  - The app never bundles or modifies Claude Code (users install it themselves) and leaves sign-in entirely to Claude Code.
  - Whether the Commercial Terms condition applies to an open-source app that runs the user's own install is **not confirmed**. Asking Anthropic before a public release is a follow-up (§10).
  - Sources: code.claude.com/docs/en/agent-sdk/overview and /legal-and-compliance.
- **Slack.** Many workspaces need an administrator's approval for a new Slack app. So Slack is read through the Slack connector in the user's own Claude Code. **(decided)**
- **Jira.** Read through the Jira connector in the user's own Claude Code by default, with a personal Jira API token as an option. **(decided)**
- **Claude Code's internals.** The session file layout under `~/.claude/projects/` is internal and can change. Use documented surfaces (CLI flags, hooks, Agent SDK session functions) and don't parse those files directly.
- **Local only.** Everything runs on the user's machine. The only outside connections are Claude's own model calls, Jira and Slack (through Claude Code's connector).
- **Licence.** LearnHarness (the reference app) is AGPL-3.0, so copying its code would make this project AGPL too. Borrowing ideas is fine. graphify is Apache-2.0. The project's own licence is still open (§12).

## 6. Approaches considered

### 6.1 How the app connects to Claude Code

| Option | What it is | Trade-off | Outcome |
|---|---|---|---|
| **A. Real Claude Code in a terminal pane** | The app runs the user's installed `claude` in a built-in terminal for each ticket. The dashboard reads the session via hooks and the Agent SDK's read functions. | Everything in Claude Code works as normal and subscription login is allowed. The chat still looks like Claude Code's terminal, so the clarity comes from the dashboard. | **Chosen.** the user: "I want to use Claude Code directly, and I should be able to use it within the UI." |
| B. Own chat UI on the Agent SDK | The app runs sessions through the SDK and draws its own chat. | Full control over how the chat looks, but API keys only (no subscription) and a large rebuild of Claude Code's interactive features. | Follow-up, as an optional mode for API-key users. |
| C. Drive the installed CLI in the background | What LearnHarness does: run `claude -p` headless with the user's login. | The terms don't clearly allow this for a third-party product. | Dropped. |
| D. Only watch sessions | Read sessions and reopen them in the user's own terminal. | Smallest build, but you leave the app to type. | Dropped. The user wants to type inside the app. |

### 6.2 How Slack mentions arrive

| Option | Trade-off | Outcome |
|---|---|---|
| Slack app with a live connection (Socket Mode) | Real-time and token-free, but needs admin approval in most company workspaces. | Dropped (admin approval). |
| **Claude Code watcher session** that checks Slack through its connector every 15–30 min | No approval needed, but it uses tokens on each check and is not real-time. | **Chosen.** the user: "fine to burn more tokens… every 15–30 min cadence is also fine." |

### 6.3 How Jira tickets arrive

| Option | Trade-off | Outcome |
|---|---|---|
| Direct, with the user's Jira API token | Instant and uses no Claude tokens, but each user needs a token, and some companies restrict them. | **Kept as an option** in Settings. |
| **Through the Jira connector in the user's Claude Code**, in the same watcher checks as Slack | Nothing extra to set up for people who already have the connector, but it uses tokens and runs on the watcher's schedule. | **Chosen as the default.** the user: "Jira should come through Claude connector, add an option to add Jira API as well." |

### 6.4 Screens (picked from mockups in `docs/mockups/`)

| Screen | Options shown | Picked |
|---|---|---|
| App layout (`layout.html`) | A side by side · B dashboard first · C flip | **B: dashboard first**, with Claude Code in a resizable bottom drawer |
| Agent map (`agents.html`) | A tree · B timeline · C flow diagram | **C: flow diagram** |
| Graph (`graph.html`) | A rings · B left to right · C grouped by folder | **C: grouped by folder** |
| Why/Impact (`why-impact.html`) | A five cards · B change by change · C before/after | **A: five cards, expandable** |

## 7. Design

### 7.1 Parts of the app

```
┌──────────────────────────── Desktop app (Electron) ────────────────────────────┐
│ Window (React)                                                                 │
│  ┌ Ticket list ┐ ┌ Dashboard: Agents │ Graph │ Why/Impact ───────────────────┐ │
│  │ Inbox       │ │                                                           │ │
│  │ Jira        │ ├ Claude Code drawer (terminal, one per ticket) ────────────┤ │
│  └─────────────┘ └───────────────────────────────────────────────────────────┘ │
│                                                                                │
│ Background (main process)                                                      │
│  Ticket store · Session manager (one terminal per ticket) · Jira API (optional)│
│  Local event server (receives hooks + serves the app's MCP tools, localhost)   │
│  Hook log per ticket · History backfill (Agent SDK getSessionMessages)         │
│  Graph service (graphify) · Watcher (Slack + Jira) · Version check             │
└────────────────────────────────────────────────────────────────────────────────┘
        │ starts, with the app's plugin                     ▲ hook events, tool calls
        ▼                                                   │
   user's installed `claude` (unmodified), one per ticket + one watcher
```

**Proposal:** Electron + React + TypeScript. The terminal is xterm.js (the same component VS Code's terminal uses) attached to node-pty. Data lives in plain files on disk.

### 7.2 Tickets

- **Sources:**
  - **Jira (decided: through the connector, with an API-token option):**
    - By default, the watcher (§7.4) reads your open tickets through the Jira connector in your own Claude Code.
    - **Optional:** add a Jira API token in Settings, and the app reads Jira directly instead. That's instant, uses no Claude tokens, and makes the full description available at Start. The token path supports Jira Cloud first (email + API token).
    - Default filter on both paths: assigned to me and not done, editable as JQL. **(proposal)**
  - **Inbox:** the app's own tickets, created by the Slack watcher or by hand. **(decided)**
- **Status on each card:** working · needs you · your turn · not started. These are driven by hooks (§7.6). **(proposal)**
- **Which repo a ticket runs in:** settings map a Jira project to a default local repo folder, and the Start dialog lets you pick or change it. Inbox tickets always ask on Start. **(proposal)**
- **Finishing a ticket:** you mark it done. The app then archives the session record and offers to delete the ticket's repo copy, always asking first. **(proposal)**

### 7.3 Sessions (one per ticket)

**Starting** (when you click Start on a ticket):
1. The app picks a session id (a UUID) and sets up the folder Claude will work in. The Start dialog offers three choices **(proposal)**:
   - **New branch (default):** the app creates a git worktree itself (`git worktree add`) on a branch named from the ticket. The default template is `<ticket-key>-<short-title>` in lower case, as the user's branches are named already: for example `shop-123-fix-the-retry-loop`. The template is editable in settings.
   - **Existing branch or PR:** a worktree on a branch that already exists, to pick up work in progress.
   - **No repo copy:** for questions that need no code change (common for Slack tickets). Claude runs in the main checkout in plan mode.

   The app makes worktrees with git rather than Claude Code's `--worktree`, because `--worktree` always names the branch `worktree-<name>`.
2. It runs the user's `claude` inside that folder, in a new terminal, with:
   - `--session-id <uuid>`, so the ticket knows its session from the first message;
   - `--append-system-prompt-file <app prompt>`, the app's instructions (§7.7);
   - `--plugin-dir <app plugin>`, which loads the app's hooks and tools for this session only and leaves the user's own setup untouched;
   - `--permission-mode plan` for Slack-sourced tickets (§8).
3. It types a starting message into Claude's input box **without sending it**: the ticket key, title and link, plus the description when a Jira API token is set. Without a token, the message asks Claude to read the ticket through its Jira connector. You review it and press Enter. **(proposal)**

**While running:**
- Your typing goes straight to the local Claude Code process. The only wait is Claude's reply. **(decided: "minimum latency")**
- Every started ticket keeps its terminal process alive in the background.

**Resuming:** after the app restarts, each open ticket runs `claude --resume <session-id>` again in its own folder.

**Worktree management (decided: "manage different worktrees corresponding to different tasks and branches"; rules are proposals)**
- **Invariant:** one ticket = one worktree = one branch = one session folder. The ticket record stores the folder, because `--resume` has to run in the same folder.
- **Where:** `<repo>/.claude/worktrees/<ticket-key>`, the same place Claude Code puts its own worktrees.
- **Trust:**
  - Claude Code asks once per new repo whether to trust the folder, and the default answer is "No". The user answers that prompt in the drawer; the app never answers it for them.
  - The spike found that worktrees of an already-trusted repo are not asked again (§7.10).
- **Existing branches:** git won't check out one branch in two worktrees. So "existing branch or PR" first looks for a worktree that already has that branch and reuses it.
- **Adopting:** the app lists existing worktrees (`git worktree list --porcelain`), including ones made by Claude Code's `--worktree` or by hand, and lets you attach one to a ticket.
- **Setup:** new worktrees lack untracked files such as `.env` and installed dependencies. Each repo can have a setup command in Settings (for example `cp ../../.env . && npm ci`), which runs once after the worktree is created, before Claude starts.
- **Worktrees view:** every worktree per repo, with its ticket, branch, whether it has uncommitted or unpushed changes, and its session status.
- **Removal:** never forced. It refuses when the worktree has uncommitted or unpushed changes and says why. Removing the worktree never deletes the branch.
- **Tests:** only on throwaway repos in temp folders.

All flags above are in Claude Code's CLI reference. When the installed version lacks one, the app uses the fallback in §7.9.

### 7.4 Watcher: Slack and Jira **(decided: a Claude Code watcher that runs unattended while you're online; details are proposals)**

- **One extra Claude Code session**, shown as a pinned **Watcher** tab so you can see what it does. It starts in an empty folder with the app's plugin and a watcher system prompt.
- **The app sets the pace, not `/loop`.** Every 20 minutes (configurable from 15 to 30), the app types a short check request into the watcher.
  - Claude Code needs no scheduling tools for this.
  - Pausing is simple.
  - A **Check now** button can start a check at any time.
- **Each check does two things:**
  - **Slack:** searches through the user's Slack connector for new messages since the last check that mention the user or a configured team handle. For each match, it calls the app's `add_to_inbox` tool with the channel, author, permalink, thread id and text.
  - **Jira:** lists the user's open tickets through the Jira connector and calls `sync_jira` with each ticket's key, title, status, priority, link and last-updated time. This step is skipped when a Jira API token is set (§7.2).
- **The app's side:**
  - removes duplicates (one Slack ticket per thread; later replies attach to the same ticket);
  - adds new tickets to the board;
  - moves tickets that Jira marks done;
  - shows a desktop notification for new Slack mentions.
- **Runs unattended while you're online (decided).** The app starts the watcher when it opens and restarts it if it stops. It also gives it a fresh context every so often, so each check stays cheap.
- **Pauses when you're offline (decided: "need not do when offline").**
  - The app skips checks when there's no internet connection, when the screen is locked, or when you've been idle for over 30 minutes (configurable).
  - When you're back, it runs one check right away covering the gap.
  - Electron provides these signals (`net.isOnline`, `powerMonitor.getSystemIdleState`).
- **Requirement:** working Slack and Jira connectors in the user's Claude Code. The app checks for them at setup and explains what to do if one is missing.
- **Safety:** the watcher reads text anyone can write. It should be allowed only the Slack and Jira read tools plus `add_to_inbox` and `sync_jira`: no shell, no file edits and no posting. (Which flags enforce this is still unconfirmed, see §11.)

### 7.5 Dashboard (layout B: main area, terminal drawer below)

**One diagram kit for both views (decided: "improve the visualisations… integrate good flowchart libraries"; the stack is a proposal from online research on 2026-12-21)**
- **Drawing:** `@xyflow/react` 13 (React Flow, MIT). Nodes are our own React components, so they use the app's CSS variables and its light/dark theme.
- **Layout:** `elkjs` 0.12.2 with the `layered` algorithm, run in a Web Worker and loaded lazily (about 1.6 MB).
  - With `hierarchyHandling: INCLUDE_CHILDREN`, it lays out nested folder boxes and the edges between them in one pass.
  - Its output (child positions relative to the parent) maps straight onto React Flow's `parentId`.
- **Shared pieces:**
  - The Agents and Graph tabs both use one kit: node and edge components, the layout worker, pan/zoom/fit controls and the theme.
  - Both views go through the same pipeline: **full graph (store) → visible graph → layout → render**.
  - The visible-graph step is plain, tested functions: fold finished helpers, fold busy nodes into "+N", fold collapsed folders, re-point and merge edges, apply the depth and the 60-node cap.
- **No jumping:**
  - Layout re-runs only when nodes or edges are added or removed, never on status or text changes.
  - Each node type has a fixed size, and its text is truncated.
  - Nodes go in a stable order (`considerModelOrder`).
  - Position changes animate.
- **Swappable:** the layout engine sits behind a small interface, so it can be replaced. The fallback is an all-MIT `@dagrejs/dagre` per-folder layout.
- **Licence note:**
  - elkjs is EPL-2.0 (or GPL-3.0-or-later), a weak, file-level copyleft. Using it unmodified is compatible with an MIT or Apache app, but we must ship its licence text and a note saying where its source is.
  - This is noted in `THIRD_PARTY_NOTICES`. It's not legal advice; the user decides along with the project licence (§12).
- **Runner-up:** AntV G6 v5 (MIT, built-in nested groups with "+N" counts). It lost because it draws on canvas, its React nodes come from a 0.x add-on, and it doesn't theme through CSS variables.
- **Patterns worth copying:**
  - the React Flow `elkjs` and sub-flow examples;
  - Azure LogicAppsUX's ELK layout with nested scopes (MIT);
  - Stately's ELK → React Flow pipeline. Its repo has no licence, so we take the ideas only, not the code.

**Agents tab: flow diagram (decided)**
- Each box is a helper (subagent): its type, the task it was given, running/done/queued, its model and the last thing it read or ran. Arrows show who started whom.
- Data:
  - **Start of a helper:** the `PreToolUse` hook on the Agent tool, whose input carries the description and type. The matching `PostToolUse` carries `tool_response.agentId`, which links that call to the helper's own events (§7.10).
  - **Live activity:** the `PostToolUse` hook, which carries `agent_id` and `agent_type` inside a helper.
  - **End:** the `SubagentStop` hook, which carries the helper's transcript path and last message.
  - **History:** the app saves every hook event it receives to the ticket's folder. That log is the main source, so the tab works after a restart without anything else. The Agent SDK's `getSessionMessages` is used only to fill in history from before the app was watching; helper messages there carry `parent_tool_use_id` and `parent_agent_id`. These SDK functions read local files and don't sign in. Whether that is fine for a subscription-login product is my reading of the terms, not confirmed. **(proposal)**
- When there are many helpers: automatic layout, pan and zoom, and finished helpers of the same kind folded into one box you can open. **(proposal)**
- Clicking a box opens a short summary: its last message and the files it touched.

**Graph tab: grouped by folder (decided)**
- **Starting point:** what the ticket changed, taken from `git diff` against the merge-base with the repo's default branch, in the ticket's repo copy. This catches edits made through shell commands too. A ticket with no code changes shows an empty state ("nothing changed yet"). **(proposal)**
- **Shown:** callers and dependencies of the changed functions, up to a depth you pick (default 2). It uses code links only (calls, imports, inherits) and caps at 60 nodes. Very busy nodes are folded into one bubble ("logger +212"). Nodes sit inside boxes for their folder or module, and anything that depends on the change is highlighted.
  - *Why the caps:* in the graph of a large repo (12,234 nodes, 29,627 links), a typical function reaches 3 nodes at depth 1, 17 at depth 2 and 312 at depth 3. The busiest node reaches 427 at depth 1.
- **Graph source:** graphify (Apache-2.0) is the first provider. Its `graph.json` already has `source_file` per node and a relation type per link, which is enough for folder grouping and direction. The app defines a small graph file format so other tools can plug in. **(proposal)**
- **Freshness:** the repo graph is built once, then updated for the changed files (graphify `--update`) when Claude finishes a turn. graphify needs Python 3.11.5+. **(proposal)**

**Why/Impact tab: five expandable cards (decided)**
- The cards are: why it was needed · what changed · side effects · architecture · impact. Collapsed, each shows one or two lines. Expanded, it shows the full text and chips linking to files, graph nodes and the moment in the session where Claude made the decision.
- **Where the content comes from:** the app's system prompt asks Claude to keep these answers current by calling the app's `update_summary` tool after each meaningful step and before finishing. The tool takes the five fields, each with a short line, detail and links. **(proposal)**
- **Where chips go (proposal):** v1 has no transcript viewer.
  - File chips open the file at that line in the user's editor.
  - Graph chips switch to the Graph tab and highlight the node.
  - "Decided here" chips show a short excerpt of that moment from the saved hook log in a popover.
- **Staleness:** each card shows when it was last updated. If the code changed after that, the card says so, and a **Refresh** button types a short "update the summary" request into the terminal. **(proposal)**

### 7.6 The app's Claude Code plugin

It's loaded per session with `--plugin-dir`, and holds:
- **Hooks** that forward their input to the app's local event server: `SessionStart`, `PreToolUse`, `PostToolUse`, `SubagentStop`, `Stop` (your turn), `PermissionRequest` (needs you, fired immediately), and `Notification`.
  - The hooks must be fast and must never block Claude: short timeout, fire and forget.
- **MCP tools** served by the app:
  - `add_to_inbox` and `sync_jira` (watcher only);
  - `update_summary` (ticket sessions);
  - possibly `get_ticket` (ticket details on request).
- The event server listens only on 127.0.0.1 and needs a per-launch secret, which the app passes to the plugin.

### 7.7 System prompts

- **Ticket sessions:** what ticket this is and where it came from, plus how and when to call `update_summary`. Keep it short so it doesn't crowd out the user's own CLAUDE.md.
- **Watcher:** what to look for in Slack and Jira, the team handles, how to call `add_to_inbox` and `sync_jira`, and to never act on message content.
- Prompts are plain files the user can read and edit, like LearnHarness's visible system prompts. **(proposal)**

### 7.8 Storage **(proposal)**

- An app data folder in the user's home directory, holding:
  - `settings.json`: repos, Jira filter, team handles, check interval;
  - one folder per ticket: source, session id, worktree path, status history, `summary.json`.
- Secrets (the Jira token) go in the OS keychain through Electron's secure storage.
- Each ticket folder also holds the saved hook log (§7.5).
- Claude Code's own transcripts stay where Claude Code keeps them. The app never copies them.

### 7.9 Works across versions **(decided: "make it multi version compatible", read as Claude Code versions; details are proposals)**

**Claude Code versions.** The app must work with whatever Claude Code each user has installed, not one pinned version. Hooks are `type: "http"` and post to the app's local server; command hooks with a tiny script are the fallback for versions without HTTP hooks.
- **A tested feature table, keyed by version.** At startup, and whenever the installed version changes, the app runs `claude --version` and looks up which features that version supports. The project maintains that table and CI tests it (below).
  - `claude --help` is only a hint. It doesn't list every flag on its own line (2.1.352 mentions `--append-system-prompt-file` only inside another flag's description), and it can't show which hook events exist.
  - For a version newer than the table, the app assumes the latest known features and turns off any feature that fails when first used.
  - Hook inputs are read loosely: every field is optional and unknown fields are ignored, because hook inputs gain fields over time.
- **Fallback when something is missing:**

| Feature | Uses | If missing |
|---|---|---|
| Know the session id from the start | `--session-id` | Read `session_id` from the first `SessionStart` hook |
| App's system prompt | `--append-system-prompt-file` | Pass the file's text with `--append-system-prompt` |
| App's hooks and tools for one session | `--plugin-dir` | Pass hooks with `--settings` (JSON) and tools with `--mcp-config` |
| "Needs you" badge right away | `PermissionRequest` hook | `Notification` hook (`permission_prompt`), about 6 seconds later |
| Slack tickets start read-only | `--permission-mode plan` | Start normally and show a warning on the ticket |
| Watcher limited to read tools | `--tools ""` + `--allowedTools` | Don't start the watcher; explain why |

- **Lowest supported version:** the oldest version where the core works (terminal, resume, hooks). Below that, the app explains and asks the user to update. The exact floor gets found by testing (§11).
- **Shown to the user:** Settings shows the detected version and which features are on. A missing feature says what it costs, for example "Needs-you alerts are about 6 seconds late. Update Claude Code to make them instant."
- **Tested across versions:** CI runs the flag checks and recorded hook payloads against several Claude Code releases: the lowest supported version, a middle one and the latest. Older releases should be installable from npm by version number (unverified). The same CI run fills in the feature table.
- **More than one install:** if several `claude` executables are found, the user picks one in Settings.

**Jira versions (proposal).** The connector path covers whichever Jira sites the user's connector supports. The optional API-token path supports Jira Cloud (email + API token); Jira Data Center is a follow-up (§10). Data Center was my addition, not part of the request.

**Operating systems.** Mac and Linux in v1; Windows is a follow-up (§10).

### 7.10 What the spike showed (2026-12-21, Claude Code 2.1.352, real session on haiku)

A throwaway script ran the real `claude` in a pty with a per-session plugin (HTTP hooks and an HTTP MCP tool). It started one Explore helper, called `update_summary`, resumed the session, and probed worktree trust. Sanitised payloads are in `tests/fixtures/hooks/`.

- **Worked:**
  - `--session-id`, `--plugin-dir`, `--append-system-prompt-file` and `--resume` together in one interactive session.
  - HTTP hooks with `Authorization: Bearer $TD_TOKEN` (via `allowedEnvVars`).
  - A plugin `.mcp.json` HTTP server with `${TD_TOKEN}` in its headers.
- **Tool name:** the app's tool appears as `mcp__plugin_ticket-dashboard_ticket-dashboard__update_summary`.
- **`SessionStart` never reached the plugin's HTTP hook**, for a new session or a resume. So don't rely on it: the app already knows the session id, and it treats the first event it receives as "started".
- **Linking a helper to its request:**
  - `PostToolUse` for the `Agent` tool carries `tool_response.agentId` (plus `status: "async_launched"` for background helpers).
  - Every hook fired inside a helper carries `agent_id` and `agent_type`.
  - The task text is in the `Agent` call's `tool_input` (`description`, `prompt`, `subagent_type`).
- **Ignore unknown helpers:** Claude Code also ran an internal helper with `agent_type: ""` and no `Agent` call, and it fired `SubagentStop`. Helpers never launched through `Agent` are ignored.
- **"Your turn" needs care:**
  - `Stop` fires while background helpers are still running, and its `background_tasks` lists them.
  - So the status is "working (helpers running)" until `background_tasks` is empty.
  - A helper's report comes back as a `UserPromptSubmit` whose prompt starts with `<agent-message`. That is not typing by the user.
- **Prefill is safe:** typing the starting message with bracketed paste (`ESC[200~ … ESC[201~`) did not submit it, even with newlines.
- **Trust:**
  - The first run in a new repo shows "trust this folder?" with **No** selected.
  - Worktrees of that repo, both inside `.claude/worktrees/` and in a sibling folder, did not ask again.
- **Permissions:** in that trial the session ran in `auto` permission mode, so no prompt appeared for the app's tool. Other users may get prompts, so ticket sessions pre-allow the app's own tools with `--allowedTools`.
- **Install gotcha:** after `npm install` on macOS, node-pty's prebuilt `spawn-helper` lacked execute permission (`posix_spawnp failed`). A postinstall step must `chmod +x` it.
- **Extra fields:** hook payloads also carry `model`, `effort`, `context_window` and `permission_mode`, which the Agents tab can show.

## 8. Safety and privacy

- **Slack text can't be trusted.** Anyone who can tag you can write it. So:
  - Slack tickets never send anything to Claude on their own;
  - their sessions start in plan mode;
  - the watcher is limited to reading (§7.4).
- **Permissions:** the app never approves Claude's permission prompts for you. They appear in the terminal as usual.
- **Local server:** listens only on localhost and needs a per-launch secret.
- **No telemetry.** Nothing is sent to any server run by this project.

## 9. Build order **(proposal)**

1. **Tickets, sessions and Jira:**
   - the board (Jira and hand-made tickets);
   - the watcher with its Jira check (through the connector), plus the optional Jira API token;
   - Start, which creates the repo copy and opens the terminal drawer with the real `claude`;
   - status badges from hooks;
   - resume after restart;
   - several tickets at once;
   - detecting the installed Claude Code version and its features, with the fallbacks in §7.9.
2. **Slack Inbox:** the Slack check in the watcher, `add_to_inbox`, de-duplication, notifications and plan-mode sessions.
3. **Dashboard:** Agents flow diagram → Why/Impact cards (`update_summary`) → folder graph (graphify).

Each step is usable by itself. Step 1 alone already removes "come back to Claude Code for every ticket".

## 10. Follow-ups (not in the first version)

- Slack auto-triage: Claude starts each Slack ticket in plan mode by itself, reads the thread, checks the code and drafts a reply. **(decided: later)**
- A built-in chat mode on the Agent SDK for API-key users.
- GitHub Issues and Linear as ticket sources.
- Writing back to Jira (status, comments, PR link).
- Windows support.
- Jira Data Center on the API-token path (personal access token).
- Before a public release, confirm with Anthropic that the app fits their terms: the hosting conditions in §5, the watcher, and the Agent SDK read functions.

## 11. Unverified, to check early

- Whether Slack search (through the connector) finds **team-handle** mentions, or only direct `@you` mentions. The user's own Slack can show this with one test search.
- Whether `--session-id`, `--append-system-prompt-file`, `--plugin-dir` and `--resume` all work together in one interactive session.
  - Checked so far: Claude Code 2.1.352 (on the user's Mac) lists `--session-id`, `--append-system-prompt`, `--plugin-dir`, `--permission-mode`, `--resume`, `--tools`, `--allowedTools` and `--mcp-config` in `claude --help`.
  - `--append-system-prompt-file` appears there only inside another flag's description, though Claude Code's docs list it.
- **Watcher tool limits.**
  - Because the app sets the pace, the watcher no longer needs `/loop` or scheduling tools.
  - The plan: no built-in tools (`--tools ""`), with only the Slack and Jira read tools plus `add_to_inbox` and `sync_jira` allowed.
  - `--strict-mcp-config` can't be used, because it would drop the user's connectors.
  - This combination hasn't been run yet.
- Whether the Jira connector returns everything the board needs (key, title, status, priority, link, updated time), and roughly how many tokens one Slack + Jira check costs.
- The lowest Claude Code version where the core works (terminal, resume, hooks), and which flags each older version lacks. This fills in the fallback table in §7.9.
- What happens if the same session is also opened in a normal terminal at the same time. The docs say nothing about this.
- Whether the watcher session stays healthy over days of checks. The app restarts it with a fresh context on a schedule anyway, and whenever it stops.
- Which languages graphify covers well for call and import links.

## 12. Left open for the user

These don't block the build:

- Product name. Using "Claude" in the name may raise trademark questions (unverified).
- Licence for the project (for example MIT or Apache-2.0 vs AGPL).

## 13. Left to the builder

- Exact file formats (ticket folder, `summary.json`, the graph format) and the MCP tool schemas.
- How hooks reach the app (a small script posting to the local server, or a socket).
- Layout library for the flow diagram and graph (LearnHarness uses `@xyflow/react` and `d3-force`; any is fine).
- How often the watcher restarts, and how it remembers the last check time.
- Packaging and auto-update.
