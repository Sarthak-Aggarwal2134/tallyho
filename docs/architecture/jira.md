# Jira

## What it does

It keeps a ticket for each issue of your open Jira list and lets you change an issue's status. With a token the app talks to Jira itself. Without one, background Claude Code runs use your own Jira connector.

## Files

- `src/main/jira/jiraService.ts`: the token route for the list: poll, "Sync now", descriptions.
- `src/main/jira/applySync.ts`: the one place a Jira list is written to the tickets, for both routes.
- `src/main/watcher/inbox.ts`: what a list does to tickets: new, changed, done, not listed.
- `src/main/jira/jiraCloud.ts`: the requests to Jira, reading its answers, the encrypted token. The search in all of Jira and the question for the tasks under an epic ask through it too ([search.md](search.md)).
- `src/main/jira/jiraMoves.ts`: changing a status, and finding out what came of it.
- `src/main/jira/claudeMoves.ts`: the same through Claude Code.
- `src/main/jira/moveGuard.ts`: which tool calls such a run may make.
- `src/main/claude/guardedRun.ts`: the process, the plugin and the token of such a run, shared with the search and the answers in Slack ([slack-replies.md](slack-replies.md)).
- `src/main/jira/recentChange.ts`: what a ticket remembers of a change.
- `src/shared/jiraMoves.ts`: types, patterns and words both sides use.
- `src/renderer/src/dashboard/JiraStatus.tsx`: the status chip and its list.

## How it works

**The list.** With a saved token, `createJiraService()` polls while the user is online and active. Without one, a watcher check makes the search and the app reads the list from its answers (`list()`); only when it cannot does Claude report it with the app's `sync_jira` tool. Whether that list is whole the app judges by what the check's own search has brought (`src/main/watcher/jiraFound.ts`), never by the model's word. Both end in `applyJiraToStore()`, one after the other (`inTurn`).

**What is above an issue** (`parent` on the ticket: its epic, or the task of a subtask). Both ways ask for the field and read it from Jira's own answer (`parentIn()`), never from what a model says. There are three answers: a parent, none (`null`), and nothing known, which leaves what was saved. Through the connector "none" counts only when `parent` was asked for in the view that has it, or when another issue of the same answer has one (`learnParents()`). Another parent is no news: no dot, no glow, no other time.

**A change.**

1. A click on the chip asks for the moves. With a token this is always the API, also when Jira refuses it. Without one it is Claude Code.
2. The list is good for 5 minutes, and only while the ticket has the status it was read with.
3. Picking a move uses the list up, writes a mark on the ticket (`sending()`), then sends. A window that came to the front by itself takes it only after a second ([windows.md](windows.md)).
4. The issue is read again. `withStatus()` takes over what Jira says, which may not be what was asked for.

**A Claude Code run** (`createClaudeMoves()`) has no built-in tools and a plugin that holds only the guard. There are three kinds: read the moves and status (`list`), make one change and read the status (`change`), read the status alone (`status`). Before each tool call Claude Code asks the app, and `createMoveGuard()` answers. What came of it is read from the tools' results, never from the model's words. The prompt holds the key, the site and the move's number, no text from Jira.

**Two connectors.** Atlassian replaced its connector in December 2026, under the same name, and both work. They differ in how the moves are read: the old one has `getTransitionsForJiraIssue`, the new one only the operation `listJiraIssueTransitions` of `executeRead`, a tool that reads anything in Jira, Confluence and more. `waysOf()` tells them apart by the tools that checks were shown (`watcher-state.json`):

- None, or no tool for the change: no way through Claude Code, and the chip says why.
- One of them: that one. If the run then does not have its tool, the chip asks for a check, which will see the other.
- Both, as for everybody who had the old one, since nothing that was shown is forgotten: the one that was shown later. If the run does not have its tool, the other is tried once, before any call was made, and goes first from then on.

## What must stay true

**Only your click changes Jira.** No sync, check or session does. A new issue has a page of its own ([new-tickets.md](new-tickets.md)). The window's click on one move is the only caller of `move` (`tests/moveCallers.test.ts` looks for others in the source). After a start, `checkOpen()` only reads.

**The guard is an allowlist** (`tests/main/moveGuard.test.ts`, `tests/main/claudeMoves.test.ts`):

- Each kind of run has its own tools (`MAY_USE`), and Claude Code is given the same as allowed, but for the one that changes: `list` the moves, the status and the site lookup, `change` the picked move and the status, `status` the status.
- Of these only the picked issue on its site, by its address or by the id that the lookup gave, and only its `status` field. Any other tool, field or value is refused.
- `executeRead` goes through in a `list` run of the new connector alone, and only as `{ name: "listJiraIssueTransitions", cloudId, inputs: { issueIdOrKey } }`: that name letter for letter, and no other key on either level. A `cloudId` in `inputs` is refused too: the connector takes the site from there when none stands above.
- One change per run, and none after its time is over (the Mac may have slept).
- A run that reads does not even have the tool that changes. In a `change` run it is in no list of allowed tools (`byGuard` in `guardedRun.ts`): only the guard's own "allow" lets it run, so without hooks nothing is changed. Tried with the real Claude Code 2.1.358 and a stand-in for Jira, by the app's own code: one change and one read, 6 s. What was tried without hooks stands in the traps of [slack-replies.md](slack-replies.md).
- Where an organisation has turned hooks off nobody asks the guard. So each writing tool that is known by name (`writingTools()`) is named as refused, but for the one of a `change` run. The run counts for nothing and ends with the first answer; until then it has read nothing that could steer it. A rule of the user's own that allows `transitionJiraIssue` still lets a change past the guard there: it is found out then, and in doubt ("may have gone through").
- A guard that fails blocks. A run without the guard, or a refused call that went through, counts for nothing.
- A token for a guard opens nothing else of the app.

**A change is never sent twice** (`tests/main/jiraMoves.test.ts`): the list is used up before sending, the API sends one request without retry (`transitionIssue()`), no answer means "may have gone through", and a second change of a ticket is refused while one runs. A change that cannot be marked on the ticket first is not sent.

**The window shows only what Jira confirms** (`tests/renderer/JiraStatus.test.tsx`): the status is never the one asked for, only what the ticket has from Jira or a sync's own words ("Done in Jira", "Not in your open Jira list"). While a mark is open or lost it says "Not known" (`isStatusKnown()`).

**A list read around a change does not write the old status back** (`tests/main/applySync.test.ts`): for 10 minutes `isOutdated()` drops a replaced status, "not listed" and "done by that status". Other statuses, titles and times are taken. It is asked of the ticket as it is when it is written.

**A change whose end nobody saw** keeps its mark `isOpen`. It closes when:

- a read of the issue gives a status (at start, or when the chip is shown);
- or a list has a status for it, 10 minutes or more after the change (`isAnsweredByList()`).

While the change still runs nothing is read: whoever asks (`check()`) gets its own end. So a page that changes windows meanwhile says what came of it. A chip asks by itself once for each change in each window.

The app reads by itself at most three times over all starts, counted before each try. Then `givenUp()` turns the mark into `isLost`: the status stays "Not known" until a list or a later read answers. Held by `tests/main/jiraMoves.test.ts` and `tests/main/applySync.test.ts`.

**Which issue a ticket is** needs key and address to agree (`issueOf()`), and a token for another site is not used (`tests/main/jiraMoves.test.ts`).

**What closes a ticket** (`applyJiraSync()`, `mergeSynced()`; `tests/main/inbox.test.ts`, `tests/main/jiraService.test.ts`):

- A list that has the issue in the done category, or you.
- Never: missing from a list; a partial list (nothing is even marked missing); a status change from the app, also to done (the chip offers "Mark done here too").
- A sync never closes a ticket that was started, is in To do, or has an attached thread that waits. It says "Done in Jira" (To do: `tests/main/todoPaths.test.ts`). One whose worktree was removed with "Remove worktree" (`folderRemoved`), and in which no session runs, counts as not started here: the user has put the work away. It keeps its conversation, so once it is opened again Resume offers its folder. `tests/main/ipc.test.ts`, "marked done when Jira says so".
- A sync opens a done ticket again only when its issue is back: a whole list of the same site has it as open, and a list before did not have it, or had it as done. The app says that it "is in your Jira list again", not that it was reopened: a search by date or sprint lets issues leave and come back. It comes back with a dot and a glow, whoever had closed it. One that you marked done while Jira still lists it stays done, also when a model leaves it out of a list, and so does one for which `isOutdated()` drops the list (`tests/main/jiraReopened.test.ts`).
- An issue outside your list, which the search in all of Jira made a ticket of ([search.md](search.md)), stays open until you close it: no list has it, so none says that it is done. Its real status stands there only until the next whole sync, and each one writes "Not in your open Jira list" over it (`applyJiraSync()`).
- What you opened again by hand is not closed until Jira has had the issue open (`tests/main/todoPaths.test.ts`).
- A sync never writes `repoPath`, and never writes over a ticket file it cannot read (`tests/main/applySync.test.ts`).

- A sync makes no ticket of an issue that may be the one the app has just asked Jira for (`holdBack` in `src/main/jira/applySync.ts`, [new-tickets.md](new-tickets.md)).
- A sync never takes a parent from the model, nor lets go of one because nobody asked (`tests/main/jiraParent.test.ts`).

## Traps

- With a key alone the parent keeps the title that is known. What Jira sends for one that the user may not see is not documented.
- A done ticket keeps its old status when its issue leaves the list, so the status does not say that it left. The note for that is `jiraClosed`, and a later list opens the ticket by it. An empty list leaves that note only with a token: otherwise nobody knows which site it is of (`tests/main/jiraReopened.test.ts`).
- A refusal that came through the connector does not remove the mark unless the issue was read after it.
- Jira's error object also comes when something broke. `refusalIn()` calls it a refusal only when it names a field or stands beside a 4xx status.
- The connector to use comes from the tools the watcher has seen. Before the first check there is no Claude route.
- The new connector wraps its answers in `data`, and the category of a status can have a name and no key. What it says to a change is not documented: the status counts that is read after it. The answer's own counts only when that read brought none, and only if it holds the issue by its key (`statusIn()`).
- Its own instructions tell a model to look each operation up with `discover`, which the guard refuses. So the prompt says that the name is right.
- The list of moves never asks Claude Code for required fields: the answer is far too large. For a move with a screen (`hasScreen`) the chip says "May need more details" and sends it all the same. Jira refuses it if a field is missing, and the chip offers "Open in Jira".

## How to check it

- `npx vitest run --project node tests/moveCallers.test.ts tests/main/moveGuard.test.ts tests/main/jiraMoves.test.ts tests/main/applySync.test.ts tests/main/inbox.test.ts tests/main/jiraCloud.test.ts tests/main/jiraParent.test.ts tests/main/jiraService.test.ts`
- `npx vitest run --project node-spawn tests/main/claudeMoves.test.ts`
- `npx vitest run --project renderer tests/renderer/JiraStatus.test.tsx`
