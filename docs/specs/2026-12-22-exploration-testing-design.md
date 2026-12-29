# Exploration and Testing tabs: design

Status: **agreed** on 22 Dec 2026, with the pipeline as round nodes (the user: "we can show it as a circular node graph, where each node if it's running will have a glow in circle rotating, and done means green glow, red means failed, make sure to match with the theme, continue building"). Built after the real data round, with its own plan. Nothing here is built yet.

## Why

Asked for on 22 Dec: "add a exploration tab, what the agent find out, what all it checked for exploratory work, and a testing pipeline and steps pane as well, to track if the testing is done or not, and what is the current status of testing for a given task".

Today the app shows who works (Agents), what the code change touches (Graph) and why (Why / Impact). It does not show what Claude learned before changing anything, or whether the work is tested.

**The rule for both tabs:** what the app saw and what Claude says are shown apart, and what the app saw wins. "Claude says the tests pass" and "the app saw 212 tests pass" must never look the same.

## Tabs

In the order work happens: `01 Agents · 02 Exploration · 03 Graph · 04 Testing · 05 Why / Impact`. Exploration and Testing show a small mark on the tab itself (a count; a tick, a cross or a clock).

## Exploration

**Found** (Claude's account, through a new app tool, `update_findings`):
- The question being answered, in one line.
- Findings: one plain sentence each, marked **Confirmed**, **Likely** or **Open question**, with evidence: file and line, a command, or a link.
- **Ruled out:** what was checked and is not the cause. As useful as what was found.

**Checked** (what the app saw, from the tool events):
- Files read, grouped by folder, with how often and by which helper; searches, with their pattern; commands that only look; web pages and connector lookups.
- One line on top: "42 files in 6 folders · 18 searches · 3 helpers".

**The two are compared:** evidence that names a file no tool opened in this ticket gets the mark "not opened in this session".

## Testing

**Overall status**, one of: Not tested · Planned · Running · Failing · Passing · **Out of date** (code changed after the last passing run) · Waiting for you (a manual check is left).

**Pipeline:** a graph of round nodes joined by lines, from left to right, only the stages that apply: Types → Lint → Unit → Integration → Build → End to end → Manual. The name, the counts when they can be read ("212 passed, 1 failed"), how long it took and when stand under each node. Stages that can run side by side are drawn one above the other.

| State | Node | Colour (theme variable) |
|---|---|---|
| Planned | thin dashed ring, empty | `--text-muted` |
| Running | an arc of light that goes round the ring, with a soft glow | `--accent`, `--accent-glow` |
| Passed | full ring, tick, steady glow | `--success` |
| Failed | full ring, cross, steady glow | `--danger` |
| Out of date | the ring of the last result, faded and dashed, with a clock | `--warning` |
| Waiting for you | full ring, a hand | `--info` |
| Unclear | full ring, a question mark | `--text-muted` |

- Colours come only from the theme, so all built-in and custom themes fit, and a theme change recolours the graph at once. The glows are mixed from the same variables.
- Running is the accent colour and not green, so "running" and "passed" cannot be confused. Every state also has its own sign and a spoken label, for people who do not tell red from green.
- The arc turns with `transform: rotate` alone, so it costs no layout. It stops while the tab or the window is hidden. With "reduce motion" on, the arc stands still and the node says "Running".
- When a node changes to passed or failed, the arc closes into the full ring once, then rests.
- A line between two passed nodes takes the success colour; the others stay neutral.
- A click on a node filters Steps and Runs below to that stage; arrow keys move between nodes.
- The same small node, without its label, is the mark on the Testing tab and on the ticket's row.

**Steps** (Claude's plan, through a new app tool, `update_test_plan`): what will be tested, how, and the command. The app matches runs to steps by their command.

**Runs:** every test command the app saw, newest first, with the end of its output.

**How a run gets its state:**
- The command is recognised by its program (`vitest`, `jest`, `playwright`, `pytest`, `go test`, `cargo test`, `tsc`, `eslint`, `gradle test`, `npm test`, `make test` and the like, also inside `cd … &&` and `npx`).
- Failed: the failure event, or an output that reports failures, **even when the command itself succeeded**. `npm test | tail` hides the real result, and Claude often writes that.
- Passed: success, and nothing in the output says otherwise.
- **Unclear:** a pipe hides the exit code and the output is not recognised, or the command went to the background. Shown as unclear, never as passed.
- A step that Claude marks as passed without a run the app saw reads "Claude says passed; no run seen".

**Done means:** every step ended in a passing run the app saw, or in your own tick for a manual step, and no file was edited since.

**The app never runs tests by itself.** "Ask Claude to run what is left" puts the request into the terminal, without Enter, as the summary refresh does.

**In the sidebar:** the small node on the ticket's row, for running, passing, failing or out of date.

## What it needs

- **`PostToolUseFailure`:** the app does not listen for it, so it cannot see any failed command today. This is a bug in its own right and is fixed in the real data round, so that data is there from the start.
- `tool-end` gains `ok`, and for recognised test commands the last 4,000 characters of output. Output of any other command is still not stored.
- `findings.json` and `testing.json` next to `summary.json`, with the same rules: only the ticket's own process may write them, everything is shown as text, sizes are capped.
- Two more lines in the session prompt, saying when to call the two tools.
- Old tickets show what their events hold, and say that results before this version were not recorded.

## Approaches considered

- **Only Claude's account:** easiest, but it repeats the claim you want to check. **Only the events:** true, but a list of 42 files does not say what was learned. Chosen: both, kept apart and compared.
- **The app runs the tests itself:** gives certain results, but runs unknown commands on your Mac and fights with Claude over the same worktree. Rejected for now.

## Limits

- "Out of date" watches Claude's own edits. A file you change by hand, or a command that rewrites files, is not noticed.
- Counts are read for the common test runners; others show passed or failed without numbers.
- Tests that run in CI are not shown.
