# Agents and graph

## What it does

It reads a ticket's event log and says what its session is doing and which helpers it has. It draws that, and on the Graph tab what the ticket's changes touch in the code.

## Files

- `src/shared/events.ts`: hook payloads to typed events.
- `src/shared/status.ts`: the status of a session, and when its turn began.
- `src/shared/openQuestions.ts`: the questions still on screen, each with its asker, tool, input and time (`openQuestions()` of a whole log).
- `src/shared/helpersAtWork.ts`: which helpers keep a turn going (partly a guess).
- `src/shared/goneHelpers.ts`: which helpers are gone for certain.
- `src/shared/agents.ts`: the tree of helpers and the timeline.
- `src/shared/diagram/`, `src/renderer/src/diagram/`: one graph shape, its folding, layout (ELK in a worker) and canvas, for both tabs.
- `src/renderer/src/dashboard/GraphTab.tsx`: the Graph tab: Board (`board/BoardTab.tsx` in that folder), Story (`change/ChangeView.tsx`) or Every function (`AllCode.tsx`), by the setting `graphPage`. `useChange.ts` and `useSummary.ts` read for it and for Change by change (`why/ByChange.tsx`), `turns.ts` says when a turn of Claude is over.
- `src/main/graph/`: the graph of the code and the git diff (`service.ts`, `changes.ts`); `hunkLines.ts` says what one changed line is. The graph is made of the app's own index ([code-index.md](code-index.md)).
- `src/shared/impactGraph.ts`: changed lines and code graph to a diagram (Every function).
- `src/shared/changeImpact.ts` (`changeImpact()`): the same to the files that rely directly on the change. `src/shared/changePicture.ts` (`changePicture()`): these, git's files and Claude's words as one.

## How it works

**Events.**

| Event | Comes from | Meaning |
| --- | --- | --- |
| `session-launched` | the session manager; `clear` when a prompt shows a new session id (`followSession()`) | Main rests. Unless `clear`, the old process is gone |
| `prompt` | UserPromptSubmit | Main works; no question is answered |
| `tool-start` | PreToolUse | Main or a helper works; its asker's questions are answered |
| `tool-end` | PostToolUse, or its failure hook | a call is over; an `Agent` call may name its helper |
| `code-seen` | the app itself, around a check ([testing-and-exploration.md](testing-and-exploration.md)) | says nothing about Main or a helper |
| `permission-request`, `elicitation` | those hooks | a question is on screen |
| `question-answered` | the app itself, for a click on [Waiting for you](questions.md) | that question needs nobody any more; it is over as any other is |
| `notification` | Notification | a `permission_prompt` alone is a question; others mean nothing |
| `helper-stop` | SubagentStop | that helper is gone |
| `turn-stop` | Stop | the turn is over; it lists what runs in the background |
| `interrupt`, `turn-failed` | Esc, API error (no Stop comes) | the turn is over; background helpers go on |
| `session-end` | SessionEnd, or the process exits | ended, except for `/clear` and `/resume` |
| `summary-updated`, `model-switched` | the app's tool; PostModelSwitch | nothing for the status. The session goes on with that model |

**Model and effort.** `tool-start` and `turn-stop` carry both, as Claude Code reports them. `latestSettings()` takes the last ones of this process: what the one before it had is no news after a Resume, which can ask for others.

**Status.** `createFollower()` takes the events one by one and holds all the rules; `deriveStatus()`, `turnStartedAt()` and `backgroundCommands()` send a whole log through it. Main keeps a follower and the last 50 events for each ticket with news, and reads the log once (`createAlertFeed()`). The 50 are there to know an event that comes twice. An open question wins over everything.

- **Needs you:** a question is open.
- **Working:** Main works (`working`), or only helpers do (`helpers-running`); the header says "Working" for both.
- **Your turn:** Main rests and no helper is known to work.
- **Ended:** `session-end` of the process. The window also says Ended when the ticket has a session and no process runs (`selectStatus()`, `tests/renderer/store.test.ts`), as quitting the app writes no event. Of a done ticket it says Done then (`selectDone()`, `tests/renderer/AgentsTab.test.tsx`), and of one that was taken over and never ran here "Not started".

**The Graph tab.** It opens on the board, also for somebody who had chosen another page in an older version (`graphShows` stays in the file). A wish from a window that shows a part (`askForTab()`) brings its page. While the story is not shown, "Story" carries a mark for one that was not opened (`change/StoryMark.tsx`): `td.storiesOpened` of the window keeps, by its words, the one opened last for each ticket, and nothing is noted before the settings are read. `tests/renderer/Dashboard.test.tsx`. **The board** opens on its story ([service-board.md](service-board.md)). Its second view, "How it connects" (`src/shared/board.ts`, `board/` in the dashboard's folder): `useBoard.ts` reads it at first and after each turn, and hears of it from main; `boardView.ts` says what each value, line and situation shows, before and now, in full and in short.

- **Graph:** `createIndexProvider()` makes it of the app's own index, which brings itself up to date: no build, no button, nothing written into the repo. It is of the commit where the ticket's work began, with what the changed files use by now. A folder with no file that the index has rules for has none, and the tab says so in one line; the board and the story work without it. Such a file in a repo that has other code counts as unknown.
- **The first reading** of a large repo takes long (6 s for this app, 72 s for Kubernetes). Every function says "Reading the code…" meanwhile. The change does not wait: after 1.5 s it comes without the graph (`making`), one reading goes on for all who ask (`soon()` in `service.ts`), and the window asks again until it is there.
- **Compared:** the worktree's files as they are now (committed or not, plus untracked files, as whole files) with a base commit (`resolveChanges()`). Lines are those of the base side, which the graph knows.
- **Base:** the graph's commit. Without one, as in a folder without a commit or while there is no graph, the branch point with the default branch, or HEAD. `approximate` says that lines are matched roughly, as where teammates changed the same files.
- **Drawn in Every function:** what changed, what depends on it up to the chosen depth, and one step of what it uses.
- **The change** (`graph:change`, `describeChanges()`): each file of the ticket against its branch point, whether new, changed or deleted, with its lines and what is not committed; and who relies on it. Without a graph, or before it is there, or when the code cannot be read, the files come all the same. In a folder without a repo all of the tab is one sentence that says so (`noGitIn()`).
- **The story** (`story` of the summary): `scenePicture()` puts a scene into lanes, and `cuesOf()` makes its film (`src/shared/storyScene.ts`). `change/storyPlayer.ts` is the clock, `change/useStory.ts` says when it runs by what is in view (`change/inView.ts`), and `change/Scene.tsx` draws: steps in a grid, lines measured from it (`change/sceneLines.ts`). `formOf()`: it lies from 820 px with 150 px for each step. It is small with more steps, and where the page is lower than 600 px, as with the terminal open: then head, caption and scene fit into 250 px. Else it stands, without lines to the places.
- **Asked for** (`change/StoryEntrance.tsx`): without a story the page has a button for one. It resumes first when no session runs, and then sends the request of Refresh (`summary.requestRefresh`), which main types as a draft; it asks for the ways and the ideas too ([summary.md](summary.md)). Both share one state, `summaryAsk.ts`. "See an example" beside it plays the invented story of `change/exampleStory.ts`, which the preview uses too.
- **Live:** `useEdits.ts` reads Claude's edits from the events. "Claude is at it now" ends with the call, the turn, the session, or after a minute without its end.
- **Story** has every file of git and every file that was found, or says how many there are and opens them on a click. Files without Claude's words go into folders when they are more than six.
- It asks again when a turn ends, and when depth, cap or worktree changes; Story also when Claude has written, and 0.6 s after an edit. The last picture stays meanwhile, and when it fails. Claude's story and places need no git and are there before it (`changePicture()` with `files: null`).
- **One reading at a time** for each ticket, in the window (`useChange()`) and in main (`createTurns()`), and one more after it for all who asked meanwhile. Each answer is shown. `git diff --raw` says which files differ, without reading them; what is known of a file is kept by its blobs, or its size and times (`Known` in `changes.ts`), so that only what changed since is compared. Measured on 26 December 2026, on a made-up repository with a graph of 9,000 nodes and 400 files, each rewritten with 5,000 lines: 2.1 s the first time, 0.2 s after one more edit (5.1 s for each before the files were kept). Main itself is never busy for more than 50 ms.

**Diagrams.** `foldGroups()` and the folding beside it cut the graph down; `structureKey()` decides when to lay out again, so status and label changes redraw in place. Tests: `tests/shared/diagram.test.ts`, `tests/renderer/DiagramCanvas.test.tsx`, `tests/renderer/elkEngine.test.ts`. Labels on a diagram come from others and are only ever React text (`tests/renderer/DiagramCanvas.test.tsx`).

## What must stay true

Held by `tests/shared/status.test.ts`, unless another test is named.

- A Stop that lists a running helper, workflow, teammate, cloud session or MCP task leaves the session working. A shell or monitor never does; `backgroundCommands()` only counts them.
- Claude Code's own hidden helpers (no agent type) change neither turn nor question.
- A helper's question ends only when its call ends, that helper starts another call, or it is gone for certain. It sends nothing while it waits, so a lost question never comes back. Main's also ends with its turn. `tests/shared/questionsSimulation.test.ts` plays random sessions against this.
- **A prompt ends no question,** neither Main's nor a helper's. Claude Code tells of a message 0.2 s after Enter or Ctrl+Enter, also while a question is on screen, and that goes on waiting (measured with 2.1.358).
- **What main keeps comes to the same as the whole log,** after each event. A second set of rules would lose a question, or never let go of one. `tests/main/alertFeed.test.ts` plays random sessions against the whole log, with events twice and late, restarts and `/clear`.
- **A guess never ends a question.** Which helper runs for which `Agent` call is a fact only when the call's end names it.

**A helper is known to be gone** (`createGoneHelpers()`) when:

- its own stop comes, or the process is gone;
- it is named, and a Stop lists neither it nor a caller of it;
- it is not named, the last open call of its type is over, and enough calls died since it worked for every such helper to have had one;
- its start was never seen, and a Stop lists no helper.

Its calls and their helpers go with it. One that works again was not gone.

**The map** (`deriveAgentTree()`, `tests/shared/agents.test.ts`) has its own rule: a helper runs from its first event to its own stop, the failure of its call, a Stop that lists neither it nor a caller, or the end of the process. A later call of its own opens it again.

**The Graph tab** (`tests/main/impact.test.ts`, `tests/renderer/ChangeView.test.tsx`, `tests/renderer/AllCode.test.tsx`):

- **Only the ticket's files:** a file also has to differ from every branch point with the default branch (local and origin), so what teammates merged stays out. A file both changed stays, marked approximate.
- **Only these are compared with the graph's commit** (`rangesIn()`). With a graph 300 commits old, everything since then was more than git may give, and the tab showed an error. A file whose own change is still too much counts as changed as a whole.
- **Only what changed counts as changed for certain** (`seedsOf()`). When one method of a class did, its other users are told apart (`partly`, "May be affected"), as nobody can say whether they use that part. But a constructor, the head or a field of its own changes the class for all of its users and subclasses, and for their users: nobody calls a constructor by its name. Every function draws all of them as before, and fewer kinds of ties (`RELIES`). `tests/shared/changeImpact.test.ts`.
- **A new method makes nobody certain, and one that is gone only those who used it** (`holds`): the others who use the class may be affected. The graph has no fields, so the words of a line say what it is (`partOf()`). What nobody can tell may affect all of them. `tests/main/impact.test.ts` ("what is certain"), `tests/main/hunkLines.test.ts`.
- **"Nothing relies on this" only when the graph knows all that changed.** It has no last line of a function, so the diff says how far in a change stands (`level`): at the left edge it is in no function, one step in it is in the body of a class. A file with a change in nothing that the graph knows is `unsure`, and who imports it may be affected. One hunk can be several ranges (`rangesOf()`): git makes one of a Python function and a new one below it.
- **A place of Claude hides a find only for the changed file it names,** and for all of them when it names none. `tests/shared/changePicture.test.ts`.
- **On a board one colour marks what changed (`--glow-ink`), and red with a cross what failed before (`--bad-ink`).** All else is ink ([service-board.md](service-board.md)). `tests/themeContrast.test.ts`. **A press on "Draw" costs, so it counts once,** also as a double click or a held Enter, and not at all in the first half second after the button came or changed its words (`useSettled()`). When a run ends, however it does, the keyboard goes from Stop to the words that say how, or into the new board, and never to "Draw". **A board that comes while somebody reads a box, a case or the card of a line waits** for "Show it" or until that is over. `tests/renderer/boardTab.test.tsx`.
- **A story plays by itself once,** when its scene is in view, as much of it as the page can show, and the window is in front; never while they read: a new version is offered. It has been seen when it ran to its end, was stopped or was clicked in. Out of view it waits, without a clock. The page follows it until the user scrolls. Its captions are read out only after a click. With reduced motion nothing plays by itself and nothing moves. `tests/renderer/Story.test.tsx`, `tests/renderer/storyPlayer.test.ts`.
- **A request for the story is never kept for later:** it goes to main only once a Resume has succeeded, so no Restore or second try brings one. What became of it is read from the log (`askNow()`): it is gone with its session, and sent once a prompt of the user holds its words (`holdsRequest()`), and over with that turn, but not with one that ran before it was sent. Any other prompt says nothing of it, and nobody can see whether it still stands in the terminal, so "Ask again" is there until then. One request, whoever asked: while one stands, neither Refresh nor the button types the sentence again. A window that was loaded again knows of none and claims none. Only the notices in `REFRESH_NOTICE` are about it (`src/shared/summaryRequest.ts`). In Flip and a narrow window the page with these words stays in sight during the Resume; the terminal comes only with the reason of a failed one. `tests/renderer/storyEntrance.test.tsx`.
- **The example is never taken for the ticket's story.** It has a picture of its own and never sees the ticket's, no file that could be opened, its mark in the bar that stays in sight and in its headline, and it goes when a story comes. `tests/renderer/storyEntrance.test.tsx`, "the example".
- **Places and story are as old as their own time** (`affectedAt`, `storyAt`, else `updatedAt`): a summary that is written anew without them must not make them look fresh (`changeStaleness()`). A story counts as new by its words.
- **All of the story is there from its first moment,** only fainter while it plays. Words in a tone stand on the page's own ground, as not every theme has the contrast on a card. `tests/themeContrast.test.ts`.
- **Claude's paths match whole or not at all:** from the root, with `./`, or absolute in the ticket's or the main folder. A file of the same name elsewhere is another one, and a place that Claude named is not listed again under what was found. `tests/shared/changePicture.test.ts`. **"Nobody looked" (no `affected`) and "found nothing" (`[]`) are never the same words.**
- Reading must not write the worktree's index (`diff.autoRefreshIndex=false`), or a commit made there at that moment fails.

## Traps

- The graph calls two files of one name by folder and name (`shared/index.ts`): ask `isFileNode()`. A new field of a class inside a class looks like a line of the method above it, and is taken for one.
- For one drawing after another situation is chosen, the scene still has the lines of the one before: look a step up before using it.
- Three places guess who called a helper, each differently: the status takes the latest open call of another helper, the map (`matchHelpers()`) the oldest of anyone, and gone helpers guess nothing. Do not merge them without the tests.
- `SessionStart` is parsed but not registered as a hook: Claude Code does not run http hooks for it.
- "No" sends an Interrupt (`permission_denied`), and "No" with a comment sends nothing (both measured with 2.1.358): "Needs you" then stays until Main's next call or the end of its turn, also over a prompt. A message that waited behind the question has its turn right after a "No", and only its own prompt from before says so: the ticket works on (`status.test.ts`, "the message has its turn at once").
- An `Agent` call that was refused in that way stays open in our books. A helper of its type that a workflow or a teammate starts later can be taken for its own, and its question is lost when the turn ends. Not seen, only played.
- Older Claude Code (before 2.1.352) has no Interrupt or failure hooks, and stored events may lack `input`, `agentId` or `ok`. After an Esc that no event tells of, "Needs you" stays over the next prompt: until Main's next call, or for a helper's question until the end of that turn.
- A helper of its own type under Main's helper can leave a question open after Esc (a known limit with a test).

## How to check it

- `npx vitest run --project node tests/shared/changeImpact.test.ts tests/shared/changePicture.test.ts tests/shared/storyScene.test.ts tests/shared/status.test.ts tests/shared/agents.test.ts tests/shared/questionsSimulation.test.ts tests/main/hunkLines.test.ts`; `npx vitest run --project node-spawn tests/main/impact.test.ts`; `--project renderer tests/renderer/Story.test.tsx tests/renderer/storyEntrance.test.tsx tests/renderer/ChangeView.test.tsx tests/renderer/AllCode.test.tsx tests/renderer/boardTab.test.tsx tests/renderer/boardView.test.ts tests/renderer/agentsGraph.test.ts`
- `/preview.html` has a board and a story on SHOP-214. `?board=usual` is as large as a real one, `full` has as many of everything as the form lets through, and `worst` that with each word as long as it may be; `two`, `alone`, `old`, `drawing` and the others are in `src/renderer/src/preview/demoBoard.ts`. `?change=40x1000`, `nograph`, `making`, `unlooked`, `nostory`, `same` and `long` show other cases (`src/renderer/src/preview/demoChange.ts`).
