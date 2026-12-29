# Ticket Dashboard v1.1: Views, Themes and Visual polish (design)

Date: 2026-12-21. It builds on v1 (`feat/v1-build`); read v1's design doc `docs/specs/2026-12-21-ticket-dashboard-design.md` and its "What changed during the build" section first.

**Approvals:**
- Views and Themes: approved in chat by the user ("yep, looks right").
- Visual direction: chosen in the visual companion. He picked "a mix of A and C", then added ideas from ysuriadesign.co, and approved the result ("yes this looks good").

The approved mockups are in `docs/mockups/v1.1/`:
- `visual-direction.html`: A Studio, B Workspace, C Calm;
- `visual-direction-mix.html`: the A + C mix, dark and light;
- `visual-direction-thread.html`: the final direction;
- `thread-agents.png`, `thread-why.png`: screenshots.

This is the committed copy. The mockups live in `docs/mockups/v1.1/`, and `ticket-dashboard-look.html` there is a clean page for showing the look to others.

Marks: **(decided)** means the user chose it, **(proposal)** means a design call he can change.

## 1. Why
- Developers have strong preferences about how they read information. The mockups showed real trade-offs between layouts and views (the user, during v1 design: "we can offer the user all the permutation and combination … so they can determine what works best for them"). v1 hard-coded one pick per view.
- The developer community expects theming ("we need to feature good themes, the community is huge for developers and some customisation is always welcomed").
- v1 looks bland and unwelcoming. The user, after using it: "the UI is not welcoming and seems very bland, we need to work on making the ui more professional and good and add attention to details".
  - **Problems:** flat white panels; one generic blue; no icons or identity (the Dock says "Electron"); dead space; default type; no hover, focus or motion polish; no first-run guidance.
  - **References he gave:** Slack, Arc, VS Code, Amp, and ysuriadesign.co.

## 2. Goals, non-goals, anti-goals
**Goals**
- Switchable **presets** for the layout and for each dashboard tab. **(decided: "switchable presets for now")**
- Built-in themes, plus community themes as shareable JSON files. **(decided)**
- Themes colour the whole app, the Claude Code terminal and the diagrams. **(decided)**
- Separate light and dark theme choices that follow the OS. **(decided)**
- A professional, welcoming visual language with attention to detail, as approved in the mockups (§5.0). **(decided)**

**Non-goals for v1.1** (follow-ups, decided)
- Custom layouts: dragging, resizing and saving named layouts ("custom layouts later").
- The Why/Impact before/after view, which needs before and after structure data we don't collect.
- A VS Code theme importer.
- A community theme gallery.

**Anti-goals**
- A second diagram or rendering stack. Every graph view uses the v1 diagram kit: React Flow 13, ELK in a worker, and the visible-graph functions.
- Themes that can run code. A theme is data only.
- Built-in themes that fail the contrast check.
- Breaking the phone layout. Below 900 px the app always uses the stacked v1 mobile layout, whatever the preset.
- **Spectacle over work.** Leave out:
  - 3D scenes, particles, film grain, sound, scroll-driven pages and custom cursors (these were seen on ysuriadesign.co and left out on purpose);
  - motion that loops when nothing is happening;
  - any animation while macOS "Reduce motion" is on.
- **Status colours that change meaning.** Green is always "working", amber "needs you" and violet "your turn". The theme accent (the "thread") never means a status.
- Copying another product's assets, copy text or name. We take ideas only.

## 3. Constraints
- **No new runtime dependencies,** unless one is unavoidable and licensed MIT, Apache-2.0 or BSD. Prefer ELK's own algorithms over new libraries.
- **One typed theme format** (zod-validated) drives the CSS variables, the xterm theme and the diagram tone tokens.
- **Theme files are untrusted input:**
  - size cap of 64 KB;
  - strict schema;
  - colour values must be hex (`#rgb`, `#rrggbb`, `#rrggbbaa`);
  - no CSS strings and no URLs;
  - ids sanitised against a pattern.
- **Licences:** every palette used by a built-in theme must have its licence checked and recorded in `THIRD_PARTY_NOTICES.md` (the notices check script must keep passing).
- **Invariants:** all v1 safety invariants still hold (IPC zod validation, sandboxed renderer, never answering Claude Code prompts, and so on).

## 4. Approaches considered
**Presets**

| Option | Trade-off | Outcome |
|---|---|---|
| **Per-tab switcher plus a default in Settings → Appearance** | Quick to try, and remembered | **Chosen** |
| Settings only | Slower to compare views | Rejected |
| Fully custom layouts | Much bigger build | Deferred (decided) |

**Themes**

| Option | Trade-off | Outcome |
|---|---|---|
| **Own JSON token format, plus built-ins** | Small, safe and documented; easy for the community to write | **Chosen** |
| Import VS Code themes | Large existing catalogue, but its many scopes map loosely onto our tokens | Follow-up |
| CSS files | Most flexible, but runs arbitrary CSS (a security and stability risk) | Rejected |

**Visual direction** (shown as full-screen mockups with the same data)

| Option | Trade-off | Outcome |
|---|---|---|
| A · Studio (Amp, VS Code): dark-first, dense, hairlines, one accent, mono labels, icon bar, status bar | Most information on screen, but can feel cold | Mixed in |
| B · Workspace (Slack): coloured sidebar, unread badges, avatars, light terminal | Easy to scan, but busy and less "pro tool" | Not chosen |
| C · Calm (Arc): sidebar on a soft gradient, floating rounded panel, pastel status, segmented tabs | Most welcoming, but fits less | Mixed in |
| **A + C, plus ysuriadesign.co details** | A's density and tools in C's shape, with one glowing "thread" accent, chapter numbering, large light titles and HUD labels | **Chosen (decided)** |

## 5. Design

### 5.0 Visual language (decided via mockups; details marked)
Reference: `docs/mockups/v1.1/visual-direction-thread.html`, with its dark "Thread" theme, and `visual-direction-mix.html` for the same layout in light.

**Shell (applies to every layout preset)**
- **Title bar:**
  - traffic lights;
  - a centred search field ("Search tickets", ⌘K);
  - the current model and effort chip on the right.
- **Search (proposal):**
  - v1.1 searches tickets by key, title and source, and Enter opens the result.
  - Searching files and commands is a follow-up, so the placeholder says "Search tickets".
- **Icon bar on the left:** Tickets, Worktrees, Watcher, with Settings pinned at the bottom. The active item uses the selected style.
- **Sidebar:** it sits on the window **backdrop** (a theme-tinted gradient) with no hard border. Top to bottom:
  1. Pinned **repo tiles**, one per allow-listed repo, showing a letter avatar and a short name. Clicking a tile filters the ticket list to that repo; clicking it again clears the filter **(proposal)**. When more than 3 repos are listed, a "+N" tile opens a menu.
  2. "Tickets" with a **New** button in the accent colour.
  3. Filter pills: All, Slack, Jira, Manual.
  4. Groups with mono uppercase labels and counts: **Needs you**, **Working**, **Your turn**, then **Done** collapsed by default.
- **Ticket rows:** two lines.
  - Line 1: status dot · source icon · mono key or channel · relative time.
  - Line 2: the title.
  - The selected row shows the selected surface, with a 2 px accent bar on its left edge (the thread).
- **Work area:** a **floating rounded panel** (12 px radius, soft shadow, inset 8 px) on the backdrop.
- **Status bar** under the panel, on the backdrop, in mono 10.5 px:
  - watcher state and next check;
  - the number of running sessions;
  - the branch with its ahead count;
  - the Claude Code version.
- **Phone (below 900 px):** the stacked v1 layout, restyled with the same tokens. No icon bar, status bar or backdrop panel.

**Ticket header**
- **Eyebrow:** a mono uppercase line, `KEY ——— Source · repo · branch`, where the ——— is a 30 px accent rule with a soft glow.
- **Title:** large and light (about 26–28 px, weight 300, tight tracking).
- **Caption:** one line under the title. It is the ticket's description's first sentence, capped at about 140 characters, plain text. It's hidden when there is no description.
- **Status chip** on the right, showing status and helper count.

**Tabs**
- Numbered: `01 Agents · 02 Graph · 03 Why / Impact`. The active tab gets accent numerals and a 1 px accent underline with a glow.
- "updated Ns ago" on the right, in mono.
- A tab's view-preset switcher (§5.3–5.5) sits at the right end of the tab row, as a small segmented control.

**The thread (accent) is used for:**
- the live path in diagrams, meaning edges to running helpers;
- the selected ticket's bar;
- the active tab's underline and numerals;
- progress lines;
- focus rings;
- the New button.

It glows (a CSS `drop-shadow` or SVG blur filter, kept cheap). A small dot travels along each **running** edge, using SVG `animateMotion`; it is off under Reduce motion.

**Agents tab (Flow view)**
- **Nodes:** rounded (12 px), with a tinted fill by state: main, done, running or queued. A mono type tag. A duration on the right, with a green live dot while running.
- **Edges:** an edge to a running helper is the thread. Done edges are muted.
- **HUD labels:** at most 2 visible at once, in mono uppercase 9.5 px pills with a thin leader line. Above the main node, show "N MIN · N TOOL CALLS". Only facts we have from hooks are used; nothing is invented.
- **Detail panel**, to the right of the canvas, for the selected helper:
  - Type, Running/Ran duration, and tools used;
  - **Latest**: its last 3 activities, using `describeActivity`, with icons.
  - It is hidden when nothing is selected, and on narrow widths.
- **Canvas:** a dot-grid background. The zoom controls are restyled to the tokens. React Flow's attribution stays, because its maintainers ask that it is removed only with a subscription, but it is restyled small and muted (verified in the xyflow README and the `proOptions` docs).

**Why / Impact (Cards view → "chapters" styling)**
- **Sections:** the same five expandable sections, numbered 01–05. Each has:
  - an eyebrow (`01 ——— WHY IT WAS NEEDED`);
  - a large light statement (the card's summary);
  - a muted caption;
  - file chips (worktree-relative, from v1 fix I9);
  - "Show the full reasoning ↓", which expands to the full text.
- **Next section:** the next one shows faded below.
- **Index:** an index on the right reads "01 / 05" plus the five titles. The current one gets accent numerals and an accent rail tick. Clicking scrolls to that section.
- **Missing data:** a missing section shows "Claude hasn't written this yet".

**Terminal**
- **Framing:** a rounded inset inside the panel (11 px radius) with a header: icon, "Claude Code", a live dot, and "⌘J hide".
- **While working:** a 1 px accent sweep runs along its top edge whenever the ticket status is "working". It stops otherwise, and under Reduce motion.
- **Collapsed** (⌘J, or by default on the Why tab in Dashboard-first): a 40 px bar showing the live dot and the latest activity line ("Working · Update(src/payments/webhook.ts)").
  - The xterm instance stays mounted.
  - "Latest activity" comes from the same `describeActivity` over the newest event.

**Details everywhere**
- **App identity:**
  - set `app.setName` and the window title to the product name;
  - give it a Dock icon in dev (`app.dock.setIcon`) and in packaged builds;
  - the icon is a simple thread mark **(proposal)**;
  - the product name is still open (v1 §12), so "Ticket Dashboard" is used until the user names it.
- **Icons:** one line-icon set throughout. Lucide via `lucide-react` is preferred **(proposal)**: tree-shaken, ISC licence. Check the licence and record it in the notices; it's a new dependency, allowed because ISC is MIT-equivalent. The fallback is inline SVG symbols.
- **Type:** the system UI font (SF Pro on macOS) and `ui-monospace` for keys, branches, times, tags and labels. No bundled web fonts **(proposal)**. A type scale of 10.5 / 11.5 / 12.5 / 14 / 19 / 27 px.
- **Spacing scale:** 4 / 6 / 8 / 12 / 16 / 20 / 24 px.
- **Radii:** 6 (chips), 9–10 (rows, tiles, controls), 12 (panels, nodes).
- **States:** every clickable element has hover, active, selected and keyboard-focus states.
  - Keyboard focus uses **target corners**: four small accent L-brackets around the element. Elements without room for them fall back to a 2 px accent outline.
  - Focus is never shown on mouse click (`:focus-visible`).
- **Motion:** 120–180 ms ease-out on hover, selection and panel changes. The live pulse is used only on running items. Everything is disabled under `prefers-reduced-motion`.
- **Session start:** while a session starts, the terminal area shows "Starting Claude Code", a 150 px accent progress line and a mono counter. The progress is indeterminate, and the counter shows elapsed seconds, not a fake percentage **(proposal)**.
- **First run** (no repos and no tickets): an eyebrow `01 ——— WELCOME`, a large title "No tickets yet.", a caption, and the buttons **Add a repo**, **New ticket** and **Connect Jira**.
  - It also checks Claude Code is found and shows its version, or explains how to install it.
- **Empty states:** every empty list or tab gets a short sentence and the one action that fills it, styled the same way.
- **Contrast:** status colours and accent must pass the contrast tests on every built-in theme.
### 5.1 Settings
`Settings.appearance` holds:
- `layout`: `'dashboard-first' | 'side-by-side' | 'flip'` (default `'dashboard-first'`, which is v1's)
- `agentsView`: `'flow' | 'tree' | 'timeline'` (default `'flow'`)
- `graphView`: `'folders' | 'left-right' | 'rings'` (default `'folders'`)
- `whyView`: `'cards' | 'by-change'` (default `'cards'`)
- `themeMode`: `'system' | 'light' | 'dark'` (default `'system'`)
- `themeLight`: theme id (default `'light'`)
- `themeDark`: theme id (default `'dark'`)

Old settings files without `appearance` get the defaults.

### 5.2 Layout presets (desktop, at least 900 px)
- **Dashboard first** is the current v1 layout: the ticket list, then the dashboard, with the terminal drawer below.
- **Side by side:** three columns, ticket list | Claude Code terminal | dashboard. The divider between terminal and dashboard is draggable, and its width is remembered.
- **Flip:** the ticket list plus one main area that shows either Claude Code or the dashboard. A segmented control and a shortcut (**proposal:** ⌘/Ctrl+J) switch between them.
- Terminals stay mounted across layout switches. No session restarts and no scrollback is lost.
- The phone layout (below 900 px) is unchanged.

### 5.3 Agents tab views
- **Flow:** v1.
- **Tree:** an indented list of the `AgentNode` tree. Each row shows the type, description, status chip, latest activity (via `describeActivity`) and duration. Clicking a row opens the same detail card as Flow. Rows are keyboard-navigable.
- **Timeline:**
  - one lane per helper, with Main on top;
  - horizontal bars from `startedAt` to `endedAt` (or "now" while running);
  - small ticks for that agent's tool events, with a tooltip naming the tool;
  - a time axis;
  - it auto-scrolls to "now" while running, unless the user has scrolled;
  - plain HTML/SVG, not React Flow.
- All three derive from the same `deriveAgentTree` and event list (memoised).

### 5.4 Graph tab views
All three use `impactGraph` and the diagram kit. Only the layout or grouping differs.
- **Folders:** v1.
- **Left to right:**
  - ELK `layered` with direction RIGHT and no folder groups;
  - partitioned into columns: depth-2 dependents | depth-1 dependents | changed | uses;
  - **proposal:** ELK `partitioning`. The builder verifies it in elkjs 0.12.2 and falls back to `considerModelOrder` with layer constraints.
- **Rings:**
  - changed nodes in the centre, with each depth on a ring outwards;
  - **proposal:** ELK `radial` if elkjs 0.12.2 bundles it, otherwise a small custom concentric placement (pure, tested) behind the same `LayoutEngine` interface;
  - no folder groups.
- Depth slider, cap, "+N" bubbles, the legend, highlighting and refresh work the same in all three.

### 5.5 Why/Impact views
- **Cards:** v1.
- **Change by change:**
  - a summary strip (why, impact, risk), then one row per changed file: file chip, what changed, why, and side effects;
  - data comes from a new optional `changes` field on `update_summary`: an array of at most 50 `{ file: string, what: string, why?: string, sideEffects?: string }`, each string capped;
  - the ticket system prompt asks Claude to fill it, briefly;
  - older summaries without `changes` show "Claude hasn't listed per-file changes yet", with a button to switch to Cards;
  - file chips use v1.1's path resolution (relative to the worktree).

### 5.6 Themes
**Format (JSON, versioned)**
```
{
  "format": 1,
  "id": "dracula",
  "name": "Dracula",
  "type": "dark",
  "author": "…",
  "license": "MIT",
  "source": "https://…",
  "colors": { …every UI token in the app's token set… },
  "terminal": {
    "background", "foreground", "cursor", "selection",
    "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
    "brightBlack", … "brightWhite"
  },
  "diagram": { "changed", "impacted", "running", "done", "queued", "neutral", "edge", "group" }
}
```
- The builder inventories v1's tokens in `theme.css` and freezes the token set as the schema.
- `diagram` is optional, with defaults derived from `colors`.

**Built-ins (decided list)**
- **Defaults:** Light and Dark, redesigned to the §5.0 language.
  - **Dark** is the dark A + C mix: a deep indigo-to-ember backdrop and a mint accent.
  - **Light** is the light A + C mix: a pastel backdrop, a white panel and a dark accent.
  - Both replace v1's palettes.
- **Thread:** the approved dark direction, black with a red-orange accent. **(decided via mockup)**
- Dracula, Nord, Solarized Light and Dark, Gruvbox (dark), Catppuccin Mocha and Latte, Tokyo Night, GitHub Light and Dark, High Contrast.
- These are JSON files under `src/renderer/src/themes/`. Each comes from the theme's published palette, with its licence verified and recorded. Thread, Light and Dark are our own.

**Backdrop and accent tokens** (added for §5.0)
- `colors.backdrop` is the window background behind the floating panel.
- `colors.backdropGlow` is optional: one hex colour the engine turns into a soft radial tint at the bottom-left and top-right corners. Themes stay data only: no gradients or CSS strings in theme files.
- `colors.accent` is the thread colour. It must not equal any status colour, and the contrast tests check that it stands apart from `success`, `warning` and the "your turn" colour.

**Community themes**
- Stored in `<appData>/themes/*.json`.
- **Settings → Appearance** offers:
  - **Import theme…:** the file picker, then validate and copy into the folder;
  - **Open themes folder:** opens the directory only;
  - a list of loaded themes, with author, licence and source shown as plain text;
  - invalid files shown with a plain reason ("colors.accent: expected a hex colour").
- **Id collisions:** a built-in wins, and a user theme with a clashing id is skipped with a reason.

**Applying a theme**
- **CSS variables:** set on `:root` by the theme engine, replacing the hard-coded light and dark blocks. A fallback stays for the first paint.
- **Terminals:** all xterm instances get `options.theme` updated live.
- **Diagrams:** read the tone variables (as today).
- **Mode:** `themeMode: 'system'` follows `prefers-color-scheme` and switches live.
- **Live preview:** selecting a theme in Settings applies it immediately. Cancel or Escape reverts to the saved choice.

**Contrast**
- Built-ins must pass the existing contrast thresholds in tests (text/background ≥ 4.5:1; tones against the canvas ≥ 3:1).
- User themes that fail load anyway, with a warning chip "Low contrast".

**Preview build:** built-in themes and all presets work in the phone and desktop preview, with no file import there.

### 5.7 IPC (typed, zod-validated)
- `themes.list(): Promise<ThemeInfo[]>`
  - Built-ins plus user themes, each with `{ id, name, type, author?, license?, source?, origin: 'builtin' | 'user', problems: string[] }`.
  - Full theme data is returned for valid themes only.
- `themes.import(): Promise<{ ok: true; id } | { ok: false; reason }>`: the main-process file dialog, validation, then copy.
- `themes.openFolder(): Promise<void>`
- `settings.write` handles `appearance`.

### 5.8 Needs-you alerts (decided: in v1.1; details are proposals)
Why: the most common community complaint is "which of my sessions is waiting for me?". About 12 sources (GitHub issues #57230, #29438 and #28765, HN, X). See `.superpowers/research/2026-12-21-dev-pain-points.md`.

**When to alert**
- An alert fires when a ticket's derived status **changes into** `needs-you`, which covers permission prompts, notification hooks and MCP questions.
- Optionally it also fires on a change into `your-turn` ("Claude finished"). That is on by default; both are toggles.
- No alert when the app window is focused and that ticket is selected.
- **Rate:** one alert per ticket per change. Changes within 5 s are combined into one alert: "3 tickets need you".

**Where it shows**
- **OS notification** (Electron `Notification`, main process):
  - title "PAY-412 needs you" or "PAY-412: Claude finished";
  - the body is the hook's own message as plain text, capped at 120 characters (it's untrusted, so it's never rendered as HTML);
  - silent unless "Play a sound" is on (off by default);
  - clicking it focuses the window, selects the ticket and opens the terminal.
- **Dock badge:** the number of tickets in `needs-you`, updated live and cleared at 0. The builder checks the exact Electron API for each platform.
- **In app:**
  - the sidebar's "Needs you" group is the queue;
  - ⌘⇧N jumps to the next ticket that needs you (proposal; change it if it clashes);
  - the status bar shows "N need you" when N > 0.

**Settings → Notifications**
- **Toggles:**
  - Alert when a ticket needs me (on);
  - Alert when Claude finishes (on);
  - Play a sound (off);
  - Show the Dock badge (on).
- v1's watcher notifications for new Slack and Jira tickets keep their own toggle.

**Tests**
- A pure function tells when a status has changed into `needs-you` or `your-turn`, including a repeated `needs-you` and a status flicker.
- The focus suppression rule.
- Combining alerts within 5 s.
- Plain-text truncation of the body.
- Badge count updates.
- Click routing selects the ticket.

**v1.2 (decided):** these get their own design, built from the research notes (kept locally under `.superpowers/research/`) and `2026-12-21-tool-evaluation.md`.
- Usage and limits, with an opt-in auto-resume that always announces itself.
  - It shows pacing ("at this rate you hit the limit at 3:40"), the per-minute throttle state, and an alarm when helpers spawn out of control.
- Diff review, built on react-diff-view.
- **Claim check:** when Claude says it's done, compare the claim with the worktree's real git state (diff, tests run, commits) and flag mismatches.
- **"Help me understand it":** on Why/Impact, Claude walks you through the change or quizzes you on it before you merge.
- Session search.
- An approvals queue, answered through a `PermissionRequest` hook decision and never keystrokes. The safety promise is reworded to "only on your explicit click".
- A context meter.
- Import from Claude Code's own Agent View (`claude agents --json`).
- **Worktree setup and ports:** a per-ticket setup and teardown step (dependencies, its own port, correct PATH, clean-up).
- **Same-file warning:** two live tickets editing the same file, plus a conflict check before merge.
- **The live plan flow,** kept glanceable: a compact strip, not a big diagram. Research says most developers skip agent plans.
- **Pre-compact checkpoint (decided):** before Claude Code compacts its context, save the commands run and the approaches rejected, and show them after compaction. Pairs with the context meter.

**Later (decided):** a pop-out ticket window and a colour per ticket; answering a blocking prompt from the phone; one quota view across several paid plans.

**Deferred (the user):** the "morning view" must be discussed with him before any design. Claude Duet already sends a morning brief.

**Not chosen:** transcript safekeeping, and the lighter 30-day cleanup warning.

### 5.9 Prompt pack (decided: v1.1; the user: "we can make use of lots of system prompts as well to enhance readability and demonstration for the flow")
The app's own system prompts and output style, shipped in its plugin. None of this changes the safety rules: the app never answers Claude Code's prompts, and Slack and Jira text stays untrusted, quoted data.

1. **Readable output style.** A Claude Code output style shipped in the app plugin's `output-styles/` directory, with `keep-coding-instructions: true`. Claude Code docs confirm that plugins can ship output styles.
   - It's turned on for ticket sessions only. The builder verifies how to select it per session (the `outputStyle` setting through `--settings`, or similar) behind a capability flag. If no per-session way exists, Settings tells the user how to switch it on with `/output-style`.
   - **Content:** lead with the answer; short "Doing / Found / Next" blocks; numbered plans; tables for comparisons; `file:line` references; paragraphs of at most about 3 lines; each turn ends with one status line ("Done", "Needs you: …", "Next: …").
   - **Long-turn digest (decided, from the Reddit research):** any turn longer than about 25 lines ends with a 3-line digest (what happened, what changed, what's next), just before the status line.
2. **Plain helper names.** The prompt asks Claude to give every helper (Agent tool `description`) a short, plain task title, because those become the Agents map labels.
3. **Graph freshness by prompt.** The app never runs graphify automatically (R6′). It runs `graphify update` on the repo only when you click Build graph, and never writes into a ticket worktree. The prompt asks Claude to run `graphify update <path>` at the end of a ticket, only when graphify is installed and `graphify-out/` is git-ignored in that repo. Otherwise it notes in the summary that the graph may be stale.
4. **Better Why/Impact text.**
   - Each section's `short` is one plain statement, which becomes the chapter line.
   - Impact names the risks and how to roll back.
   - Claude fills the per-file `changes` list (§5.5).
5. **Prompts per ticket type.**
   - **Slack:** "summarise the ask and propose a plan, then wait". This is a light start on the Slack auto-triage follow-up.
   - **No repo copy:** a read-only investigation prompt (it already runs in plan mode).
   - **Jira:** include the acceptance criteria when present, as untrusted, quoted data.
6. **Visible and shareable.**
   - Settings → Prompts shows the exact text the app adds per ticket type.
   - The user can append their own lines, per ticket type.
   - **Prompt packs** are shareable data files, like themes: JSON with text fields only, capped at 16 KB, schema-checked, shown in full before they are enabled, and never able to remove the app's safety lines.

### 5.10 Trust and safe updates (decided: v1.1)
- **A local-first promise, visible in the app.**
  - Settings → About lists every network destination the app itself contacts. That is: none by default; the user's Jira host when a Jira token is set; and links opened in the browser.
  - It says plainly that Claude Code's own traffic goes to Anthropic, as it does in the terminal.
  - No telemetry and no login. The README carries the same promise.
- **Commit and PR attribution control (decided, from the Reddit research).** Settings → About shows whether Claude Code adds its attribution (co-author line, session link) to commits and PRs made in ticket sessions. It offers **Follow my Claude Code setting** (default) or **Off for ticket sessions**. The builder verifies Claude Code's setting name with Context7 and applies it per session through the same `--settings` object as the output style, behind a capability flag. Without the capability, the app explains how to change it in Claude Code's own settings.
- **Watcher on by default in dev runs (decided by the user, who uses the dev build daily).** Unpackaged runs start the Slack/Jira watcher unless `TD_WATCHER=0` or `TD_NO_WATCHER` is set. Automated runs (`TD_SMOKE`, `TD_E2E`, `TD_SCREENSHOT*`) keep it off. **A visible switch (decided):** the status bar's "Watcher · on/off" is a clickable switch (tooltip: the next check time), and Settings → Watcher has a "Watch Slack and Jira" switch at the top. Both are bound to the existing `watcherEnabled` setting, update each other live, and are remembered across restarts. If `TD_WATCHER=0` or `TD_NO_WATCHER` holds it off, the switch shows "Held off by TD_WATCHER=0" and is disabled. This replaces v1's "off in development runs unless `TD_WATCHER=1`" (fix wave I1).
- **Version-safe updates.** The app never restarts or self-updates while any session is running. A pending update waits for idle or quit and asks first. App updates keep the user's settings, layouts and themes. Claude Code updates are detected (version change) and shown, never forced.

### 5.12 Onboarding tour (decided: v1.1; the user approved the format "yes this looks right")
A guided tour that points at the real screen. It was chosen over a slideshow of pictures because it shows where things actually are.

**What it looks like**
- A small card sits next to the part of the screen it explains, and the rest of the window dims (a "spotlight").
- The card has:
  - a title;
  - one or two plain sentences (at most about 30 words);
  - a step counter ("2 / 9");
  - **Back**, **Skip** and **Next** buttons; the last step says **Done**.

**When it appears**
- Automatically, **once**, the first time someone opens v1.1. `settings.onboarding.tourSeen` (a version number, default 0) records that it was finished or skipped.
- **Brand-new users** see the welcome screen first. The tour starts the first time the main view appears, once a repo or ticket exists.
- **Any time later:** from a **"?"** button in the icon rail, above Settings, and from **Take the tour** in Settings → About.
- **Never** during e2e or screenshot runs, unless a dev flag asks for a step.

**Steps** (anchors are `data-tour` attributes on the real elements; the builder writes the final copy from this outline)
1. **Tickets:** the groups (needs you, working, your turn), repo tiles and filters.
2. **New ticket and Start:** each ticket is its own Claude Code session, in its own copy of the repo.
3. **Claude Code terminal:** type here; ⌘J hides it; the app never answers Claude's questions for you.
4. **Agents:** the helper map. The glowing line is what's live; click a helper for details.
5. **Graph:** what the change touches, and the depth slider.
6. **Why / Impact:** Claude's own summary, as chapters.
7. **Layouts and views:** the layout switch in the title bar, and the view switch on each tab.
8. **Alerts:** notifications, the Dock badge, ⌘⇧N, and the status bar.
9. **Settings:** themes, prompts, and the Slack and Jira watcher.

**Rules**
- The tour **never changes** the user's layout, selection, tab, terminal fold or settings. It only points at what's on screen.
- If a step's anchor isn't visible (no ticket yet, a folded terminal, the other face in Flip), the card appears **centred**, with a small picture. The pictures are bundled crops from `docs/mockups/v1.1/`, 300 KB at most in total.
- **Keyboard:** ← and → move between steps, Enter means Next, Esc means Skip. Focus stays inside the card while it shows and returns to where it was afterwards.
- **Accessibility:** the card is a labelled dialog; the counter is read out.
- **Look:** follows the theme tokens. Under Reduce motion, the spotlight doesn't animate.
- **Phone width:** cards are always centred, with no spotlight.

### 5.11 v1 carry-overs (from the final re-review; small fixes, first task of the v1.1 plan)
- `isRunning` includes the starting window.
- An "Existing branch" start on the main checkout's branch is refused, or forced into plan mode.
- Only a user-typed prompt can switch the followed session after `/clear`.
- The watcher's first-run connector check retries once or twice with backoff before halting.
- The version probe uses the extended PATH.
- Linux `openFile` without an editor drops html, htm and xml.
- `openLink` opens `new URL(raw).href`.

Details are in `.superpowers/v1-residuals-rereview.md`.

## 6. Tests (in addition to unit tests per component)
- **Visual language (§5.0):**
  - Running edges render as thread edges, and done edges as muted.
  - The travelling dot and the terminal sweep are absent under `prefers-reduced-motion` (emulated in jsdom via `matchMedia`).
  - HUD labels show only hook-derived facts.
  - The collapsed terminal bar shows the newest activity and keeps the same xterm instance.
  - The header caption is the description's first sentence, capped and shown as plain text.
  - Repo tiles filter the list.
  - Chapters: the index jumps, and "01 / 05" follows scroll.
  - Focus rings appear on keyboard focus, never on mouse click.
  - First run appears with no repos and no tickets.
  - The Dock name and title are set (main-process unit test on the composition function).
- **Presets:**
  - each layout renders;
  - switching layouts keeps terminals mounted (same xterm instance) and selection state;
  - the phone width always uses the stacked layout.
- **Agents:** Tree and Timeline derive from the fixture tree (the spike fixture plus a multi-helper synthetic). The Timeline shows bars and ticks in order.
- **Graph:** Left to right puts nodes in the right columns. Rings put changed nodes at the centre and depth on the ring index. Both are tested on the small fixture graph.
- **Why:** `by-change` with and without `changes`. The `update_summary` schema accepts and caps `changes`.
- **Themes:**
  - the schema accepts every built-in and rejects bad input (size, non-hex values, extra CSS, missing tokens);
  - contrast passes for every built-in;
  - the xterm mapping is correct;
  - import refuses invalid files and handles id collisions;
  - system pairing switches live;
  - live preview reverts on cancel.
- **Visual:** screenshots of the preview in 4 themes × the 3 layouts (desktop) and 2 phone shots, saved to `docs/screenshots/v1.1-*`.

## 6b. Answers to the builder check (controller calls, marked as such)
1. **Terminal colours follow the theme.** Light themes get a light terminal. **(proposal)** Settings → Appearance adds a toggle, "Keep the terminal dark", which is off by default. When it's on, the terminal uses the paired dark theme's `terminal` block, or v1's dark terminal if there is no pairing. The terminal is contrast-tested too (foreground/background ≥ 4.5:1 for built-ins). The xterm theme maps all 16 ANSI colours plus background, foreground, cursor and selection.
2. **Path resolution for file chips** is part of the v1 final fix wave (finding I9: "resolve relative paths against the ticket's worktree"). v1.1 builds on it after that wave lands. It isn't new v1.1 scope.
3. **Timeline ticks** are derived from raw `tool-start` events, attributed by `agentId` (no id = Main), through a new pure helper in `src/shared/agents.ts`. **(proposal)**
   - A helper with no `startedAt` uses its first attributed event's time.
   - An event for an unknown agent id is ignored, as `deriveAgentTree` does.
   - A running bar ends at "now".
4. **Theme type and slots.** **(proposal)**
   - The light slot's picker shows only `type: 'light'` themes, and the dark slot's only `type: 'dark'` themes. High Contrast ships in both variants (High Contrast Dark and High Contrast Light).
   - `themeMode: 'light'` or `'dark'` uses that slot. `'system'` follows the OS.
   - `color-scheme` is set from the active theme's `type`.
5. **Required versus optional tokens.** **(proposal)**
   - A small **required core**: background, backdrop, surface, surface-alt, border, text, text-muted, accent, accent-text, danger, warning, success and info (the "your turn" violet). `backdropGlow` is optional.
   - All other UI tokens (accent-soft, the status-*-bg pairs, shadow, and so on) are **optional and derived** by the theme engine, using pure functions with tests.
   - `terminal` and `diagram` are optional and derived from the core when absent.
   - Built-ins may set everything explicitly. "Missing tokens" in the tests means a missing required core token.
6. **Live preview with an explicit Save.** Settings already uses a "Save settings" button. **(proposal)**
   - Picking a theme or preset in Settings → Appearance applies it immediately as a preview.
   - "Save settings" persists it.
   - Leaving Settings, pressing Escape, or a "Revert" button next to Save restores the saved appearance.
   - The revert state lives in the Settings view component (the last saved appearance).
   - The per-tab switchers outside Settings save immediately, with no preview step.
7. **One terminal instance, restyled per layout.** There is one `TerminalDrawer`/terminal host that stays mounted, positioned and styled per layout through CSS classes. **(proposal)** It is not re-parented, because DOM moves remount xterm. `drawerHeight` applies only to Dashboard first. Side by side stores its own column width.
8. **Custom engine.** A custom concentric engine is acceptable, and widening the `LayoutEngine` interface is fine if needed. Prefer ELK `radial` when it works in elkjs 0.12.2.

## 7. Left to the builder
- Exact token names, frozen from v1's `theme.css`.
- ELK options for partitioning and radial layout, or the custom fallbacks.
- Visual details of Tree and Timeline.
- The Flip shortcut, if ⌘/Ctrl+J clashes with something.
- How the theme engine applies variables (a style element or `:root` inline style).
