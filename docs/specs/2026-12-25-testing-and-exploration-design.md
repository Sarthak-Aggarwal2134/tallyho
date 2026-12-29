# The Testing and Exploration tabs: design

Status: **approved** on 25 Dec 2026, with all its picks. It goes on from `2026-12-22-exploration-testing-design.md`, which was agreed, and replaces it where the two differ (last part). What Claude Code sends was read in its documents, in the app's code and in one saved session, not tried anew. The look at the folder was tried with git 2.54 in a throwaway copy. Costs are estimates.

## What you get

**Testing** says whether a ticket is tested, and on which code. Each step of the plan is a round node: a light goes round while it runs, green glows when it passed, red when it failed. **Exploration** says what Claude found out, and beside it what the app saw it check. In both, what the app saw and what Claude says stand apart, and what the app saw wins. The picture of the nodes: `testing-nodes.html`, handed over with this page.

```
01 Agents  02 Exploration 7  03 Graph  04 Testing (x)  05 Why / Impact
Failing   2 of 6 passed, 1 failed, 1 running, 2 left   [Ask Claude to run what is left]
  (✓)━━━━━━(✓)──────(x)──────(◜)──────( )──────(✋)
 Types    Lint     Unit    Window   Build    Look at 420 px
 Passed   Passed   Failed  Running  Waiting  By hand
SEEN BY THE APP                                       PLANNED BY CLAUDE
 x Unit    1 failed, 211 passed   41 s, 14:32         npx vitest run --project node
 ✋ Look at 420 px                [I checked it]      No row may be cut.
```
```
02 Exploration                            Claude wrote this at 14:05. 3 edits since.
CLAUDE SAYS                             | SEEN BY THE APP
Why does the export stop at night?      | 14 files opened, 31 commands, 2 helpers
 Confirmed  The job gives up after 30 s | src/jobs/    export.ts 3x, queue.ts
            src/jobs/export.ts:41       | rg "timeout" src            Main
 Likely     The queue is full by then   | Helper "Find callers": its report
            src/queue.ts, not seen open | example.com/docs/limits     web page
 Unsure     Does it happen on Sundays?  |
 Ruled out  The database: it answers    |
```
- **At 420 px** the nodes stand below each other, name and state to their right, and "Claude says" stands above "Seen by the app". The row of tabs scrolls sideways, as it does today.
- **A column of the split view** has no tabs. Its header gets the small node and a few words, and a press opens the page at Testing: `● SHOP-214  Add retry…  Working · Bash…  (x) Tests 2 of 6, 1 failed  ▦ ×`

## What the app knows for a fact

| | Today, in the ticket's log | Missing |
|---|---|---|
| Commands | text (over 2,000 characters only the first 600), start, end, time taken, which helper | the folder it ran in, whether it was cut off, or moved to the background after a time limit |
| Failed or not | `ok`, and the first line of the error ("Exit code 1"), with Claude Code from 2.1.352 | numbers such as "212 passed": the output is not stored, on purpose |
| Files and searches | each file opened with Read, web pages, connector calls, by which helper | files read by a command (`cat`, `sed`). On a Mac Claude Code has no search tools of its own by default: it searches with commands |
| Changes | edits by Claude's own tools | edits by you, by a command, or by git |
| Reports | the last words of each turn and each helper. A long report handed back by a tool is cut to 600 characters | |

**Only Claude can say:** which tests this work needs, what was found, how sure it is, what was ruled out.

## When a step is what

| State | When | Looks like |
|---|---|---|
| Waiting | In the plan, never run. "Asks you" if Claude Code waits for your yes to the command | thin dashed ring, empty |
| Running | The command has started, its end has not come, and the session is alive | an arc that goes round, three dots |
| Passed | All five rules below | green ring and glow, tick |
| Failed | The command ended with an error, or its output counts a failed test | red ring and glow, cross |
| Out of date | It passed or was ticked, and the code is another one now, or changed while it ran | dashed ring, clock |
| By hand | A step that only a person can do. After your click: "You ticked it", never green | ring with a hand, then a tick and a person |
| Cannot tell | It ran, but the app cannot know how it ended | ring with a question mark, and the reason in words |

**Passed needs all five.** Otherwise it is "Cannot tell", or "Out of date" for the last one:
1. **The same command as in the plan.** One test file does not pass the step "all unit tests". It stands under the step as "a part of it".
2. **It ran in the ticket's folder.** The same command in the main checkout tests other code.
3. **Its own end was seen, without an error.** With `| tail`, `;`, `|| true`, `&`, in the background, after Esc or a time limit, the end says nothing about the tests. Commands joined by `&&` count only if all went well.
4. **A test step ran at least one test.** The app reads the numbers of vitest, jest, playwright, pytest, go test and cargo test when the command ends. By the documents a long output (over 30,000 characters) arrives cut, and may be without them. Other steps, such as types or a build, need only rule 3.
5. **The code was the same before, after and now.**

**"The same code"** is a fingerprint of the folder that git makes from all files it does not ignore, with a copy of its index in a temporary folder. Tried: 0.2 s for 633 files, nothing in the repo changed, a commit alone keeps it, one letter changes it, taking the letter back gives the old one again. Not tried: before a test command Claude Code waits for it, so that no edit slips in between. If git cannot make it, the state is "Cannot tell". It is taken when a test command starts and ends, after each turn, and when you come back to the window, and every 10 seconds while the tab is open. A green shows only after such a look. Until then the node is grey: "Looking at the code".

## What "tested" means

- **Tested:** every step of the plan has passed in a run the app saw, or you ticked it as a step by hand, all on the code as it is now. The line says so: "Tested. 5 passed, 1 ticked by you, on the code of 14:32."
- **It never means** that the plan is enough, that the tests are good, that CI is green, or that Claude said so. "Claude says it passed; the app saw no run" is a line of its own, and the step stays Waiting.
- **Without a plan** the app shows the checks it saw, and says: "No plan, so nobody can say what is left." Never Tested.
- If several states are there, the first of these names the whole: Failing, Testing, Out of date, Cannot tell, Waits for you, Partly tested, Tested. Before the first run: Not tested.

## Ways to build it

Estimated for one ticket, with the list prices of Opus 5.6 (4 dollars for a million tokens in, 20 out, 0.20 from the cache) in a conversation of 100,000 tokens. With a subscription it counts against your limits instead.

- **A. Facts alone.** Both tabs show only what the app saw, and the reports that are in the log already. **Costs nothing.** But it has no plan, so it cannot say what is left, and never Tested.
- **B. Facts, and two more fields in `update_summary`. My pick.** Claude calls this tool already for Why / Impact. It gets `testPlan` and `findings`, both optional, and the five old fields may be left out when they have not changed. Mostly it rides along on a call that is made anyway: about 2,500 tokens of text and one or two calls more. **About 0.10 dollars.** No new tool, no new permission.
- **C. Two tools of their own**, as agreed on 22 Dec. The same content, but each call reads the whole conversation again (0.02 dollars), some five times. **About 0.15 to 0.20 dollars.** It is clearer to Claude, and the way out if B makes the summary worse.
- **Not proposed: a run of its own** that reads the log and the changes on your click. **About 0.20 to 0.25 dollars for each click,** and it only guesses what Claude in the session knows.

A is the first step of B, so you can stop after it. "Ask Claude to run what is left" is no run of the app: it types a request into the terminal and you press Enter, as Refresh does today.

## How it works

1. **Log.** The end of a command also notes the folder, whether it was cut off or went on in the background, and for a test command its numbers. The output itself is still not stored.
2. **Judge.** One pure function in `src/shared/` makes the states from log, plan, ticks and fingerprints. The tab, its mark and the column all ask it.
3. **Plan and findings** go into two files beside `summary.json`, written only by the ticket's own process. At most 12 steps and 30 findings, each text cut. A step that Claude takes out or rewords after it failed stays as a line: "Claude took out: Unit (failed 14:32)".
4. **Prompt.** When to send them, and to run each test command alone, without a pipe, stands in the tool's own text. So a resumed conversation reads it too.
5. **Looks.** Colours are the theme's: `--glow` running, `--success`, `--danger`, `--warning`, `--info`, `--text-muted`. On the page and in a column's header, rings and signs are at 3.5:1 or more in all 15 themes. Words need 4.5:1, which `--danger` misses in some (Nord 4.3), so there they take `--text`. **Motion** only inside `prefers-reduced-motion: no-preference`, with `transform` alone, and it rests while the window is hidden. Without motion the arc stands still. State is always sign, shape and word, never colour alone: in Thread, running is nearly as red as failed.
6. **Keyboard.** The nodes are one stop for Tab, arrows go from one to the next, Enter shows its runs. A screen reader hears "Unit, step 3 of 6, failed, 1 failed, 211 passed", and a change is said once.

## What must never happen

- **Green for something that did not run.** The function starts at "Cannot tell" and gives green only through the five rules. An unknown runner, a lost event or an error in the app is never green. No green comes from memory either: also after a restart, only after a look at the folder.
- **Claude's words dressed as facts,** or a failed step that vanishes with a new plan.
- **The app runs a test,** presses Enter, or ticks a step by itself. A plan's command is only shown: it may come from a text by others.
- **Anything written into your repo,** or a commit that fails because the app was looking.

## How it is proven

- A table of about 60 commands and ends, each with its state: pipes, `cd`, parts, background, Esc, no tests found, older Claude Code.
- Random days of runs, edits, commits, plans and restarts: never green without a whole run on this very code. Real git for the fingerprint, with checksums of the repo before and after.
- The preview shows every state in all themes, at 420 px, in a column, by keyboard and without motion. Then one real session, with your consent.

**Size:** middle to large. New: the judge, the fingerprint, the reader of numbers, two tabs, one stylesheet. Changed: `events.ts`, `mcpTools.ts`, `summary.ts`, `prompts.ts`, `ticketStore.ts`, `ipc.ts`, `Tabs.tsx`, `Dashboard.tsx`, `TicketColumn.tsx`, the preview, the architecture pages. **Steps:** 1. log, fingerprint and judge, 2. Testing with facts alone, 3. plan and ticks, 4. Exploration, 5. the mark in the column.

**Not in it:** CI, tests that you run in another terminal, a run started by the app, a plan edited in the app, the mark in the ticket list, findings across tickets. Files that git ignores (`.env`, `node_modules`) are not part of the fingerprint. A tool that answers from its cache (turbo, go test) looks like a run.

**Other than agreed on 22 Dec:** one node for each step, no fixed stages. One tool, not two. The fingerprint also sees your own edits. Your tick is not green. A pipe is always "Cannot tell". No mark in the ticket list. The numbers are kept, the output is not.

## Open questions

1. Does "done" mean what you wrote: every step passed in a run the app saw, steps by hand ticked, no code change since? **Yes, and also in the ticket's folder and with at least one test run.** Your tick counts, but should it look green? **No, the colour of "By hand" with a tick and a person:** green stays for what the app saw.
2. The colours mean other things elsewhere: green is "working", and the glow is "news". In Light, running and by hand are the same violet. **Do it as you asked, inside this tab and its small mark only.** Sign and word tell them apart.
3. A test behind a pipe that prints "212 passed": green? **No, "Cannot tell".** Claude is asked to run it without the pipe.
4. Is a small text change enough to make all steps out of date? **Yes for now.** Which files matter to which test is a guess, and a wrong guess is a wrong green.
5. The small node in the ticket list too? **Later.** A green there needs a look at the folder of every ticket, again and again.
6. Keep the end of a failed run's output? **No.** It can hold secrets, and it stands in the terminal.
7. Is about 0.10 dollars for each ticket fine? **Yes, with a switch in Settings** that leaves only the facts, which cost nothing.
