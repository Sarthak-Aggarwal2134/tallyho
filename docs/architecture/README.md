# How the app is built

One page for each segment of the code: what it does, which files matter, what must stay true, and what has gone wrong before. Read the page of the segment you touch, and open files only after that. Why something was decided is in `docs/specs/`.

| Page | Covers | Code |
| --- | --- | --- |
| [tickets-and-slack.md](tickets-and-slack.md) | Tickets on disk, messages of a thread, who waits, merging, attaching, splitting, To do | `src/main/store/`, `src/main/watcher/inbox.ts`, `teamsInbox.ts`, `slackTicket.ts`, `joining.ts`, `src/shared/slackThread.ts`, `sameWork.ts`, `todo.ts`, `ticket.ts` |
| [joined.md](joined.md) | Tickets that the user has joined by hand: who leads, which row stands for each, what must not be lost | `src/shared/joined.ts`, `src/main/joined/`, `src/renderer/src/store.ts` |
| [two-sessions.md](two-sessions.md) | Two tickets in which Claude has worked: who goes on, the handover, the session that is paused; or both are kept side by side | `src/main/joined/workDesk.ts`, `src/main/joined/besideDesk.ts`, `src/main/claude/handover.ts`, `src/renderer/src/tickets/GoesOn.tsx` |
| [matches.md](matches.md) | Tickets that look like the same work: how the app finds them, when a small model looks, when it asks | `src/shared/matches.ts`, `src/main/matches/`, `src/renderer/src/matches/` |
| [slack-groups.md](slack-groups.md) | Which Slack groups the user is in: how the app finds them, the question, the section of the list | `src/shared/groupCandidates.ts`, `src/shared/slackGroups.ts`, `src/main/watcher/slackGroupFinds.ts`, `src/renderer/src/slackGroups/` |
| [watcher.md](watcher.md) | The background checks: when one runs, what it reads, what it may do, what it costs | `src/main/watcher/`, `src/shared/watcherTools.ts` |
| [teams.md](teams.md) | The check that reads Microsoft Teams: its guard, when it runs, what counts as read, the test report | `src/main/watcher/teamsCheck.ts`, `teamsRun.ts`, `teamsGuard.ts`, `teamsFound.ts`, `teamsPrompt.ts`, `teamsState.ts`, `teamsView.ts`, `teamsReport.ts` |
| [jira.md](jira.md) | The Jira list, and changing a status | `src/main/jira/`, `src/shared/jiraMoves.ts`, `src/renderer/src/dashboard/JiraStatus.tsx` |
| [new-tickets.md](new-tickets.md) | "New ticket" with an issue in Jira or a note to oneself in Slack; for a session that is there already see taking-over.md | `src/main/jira/newIssues.ts`, `issueWays.ts`, `src/main/slack/notes.ts`, `src/shared/newTicket.ts`, `src/renderer/src/tickets/NewTicketDialog.tsx` |
| [slack-replies.md](slack-replies.md) | Answering in Slack from the app, and the run that makes one call | `src/main/slack/`, `src/main/claude/oneCall.ts`, `guardedRun.ts`, `src/shared/slackReply.ts`, `src/renderer/src/dashboard/SlackReply.tsx` |
| [sessions.md](sessions.md) | Starting Claude Code, its terminal, the trust question, worktrees, the local server and its hooks | `src/main/sessions/`, `src/main/claude/`, `src/main/server/`, `src/main/git/`, `src/shared/events.ts` |
| [branch-names.md](branch-names.md) | How a team names its branches, learnt from git, and the name of a ticket's new branch | `src/shared/branchForm.ts`, `src/main/git/branchNames.ts` |
| [ports.md](ports.md) | A port for each ticket, the variable that names it, and the clean-up command before a worktree goes | `src/shared/port.ts`, `src/main/sessions/ports.ts`, `src/main/git/removeFolder.ts`, `src/renderer/src/dashboard/PortChip.tsx` |
| [done-folder.md](done-folder.md) | What happens to a ticket's worktree after "Mark done": what keeps it, the ten seconds, Undo, the button in Worktrees | `src/main/git/doneDesk.ts`, `onlyHere.ts`, `src/main/sessions/whoIsIn.ts`, `src/shared/doneFolder.ts` |
| [taking-over.md](taking-over.md) | A ticket from a session that the user had begun himself, a folder that is not the app's, and the guard before each Resume | `src/main/sessions/takeOver.ts`, `openElsewhere.ts`, `src/main/claude/sessionList.ts`, `src/renderer/src/tickets/SessionPicker.tsx` |
| [plans.md](plans.md) | Claude's plan on the ticket's page, the comments on its steps, the request that waits | `src/main/plans/`, `src/shared/plans.ts`, `planSteps.ts`, `src/renderer/src/dashboard/PlanCard.tsx` |
| [questions.md](questions.md) | "Waiting for you": every open question of every session, and the answer to one by a click | `src/main/questions/`, `src/shared/questions.ts`, `openQuestions.ts`, `src/renderer/src/questions/` |
| [why-sub-session.md](why-sub-session.md) | The side conversation beside Why / Impact: a second Claude Code whose tools can only read, and when it ends | `src/main/side/`, `src/shared/sideChat.ts` |
| [service-board.md](service-board.md) | The board of a change: the run that draws it, what it gets, how its answer is checked, kept and gets old | `src/main/board/`, `src/shared/board.ts` |
| [sidebar-and-notices.md](sidebar-and-notices.md) | The list and its groups, bubbles, dots, the glow, notes and banners | `src/renderer/src/tickets/`, `src/renderer/src/notices/`, `src/main/alerts/` |
| [folders.md](folders.md) | The list in folders: epics, the folders that the user makes, where each ticket stands, and the page of a folder | `src/shared/folders.ts`, `src/main/folders/`, `src/renderer/src/tickets/folders.ts`, `FolderSection.tsx`, `FolderPage.tsx`, `moveTicket.ts` |
| [sidebar-hidden.md](sidebar-hidden.md) | Hiding the sidebar (⌘S), looking in from the edge, ⌘T for a new ticket | `src/renderer/src/shell/appKeys.ts`, `sidebarPlace.ts`, `Sidebar.tsx`, `SidebarButton.tsx` |
| [search.md](search.md) | The search in the tickets, and by a click in all of Slack and Jira | `src/renderer/src/search/`, `src/main/search/`, `src/shared/searchWords.ts`, `outsideSearch.ts` |
| [window.md](window.md) | The page of a ticket, the terminal's frame, Settings, themes, the preview with demo data | `src/renderer/src/dashboard/`, `terminal/`, `settings/`, `preview/` |
| [why-impact.md](why-impact.md) | The page Why / Impact: the overview, the other ways, the ideas, and the chat beside it in the window | `src/renderer/src/dashboard/why/`, `WhyImpactTab.tsx`, `AskClaude.tsx`, `src/shared/sideChat.ts` |
| [windows.md](windows.md) | Several windows: which one holds a ticket's terminal, what main refuses, the quit | `src/main/windows/`, `src/main/quitGuard.ts` |
| [usage.md](usage.md) | What is left of the limits, of Claude and of other providers: the readers, the desk, the ring and its card | `src/main/usage/`, `src/shared/usage.ts`, `src/renderer/src/usage/` |
| [memory.md](memory.md) | How full Claude's memory of a conversation is, and what is kept before Claude Code shortens it | `src/main/memory/`, `src/shared/memory.ts`, `src/renderer/src/memory/`, `src/main/claude/transcript.ts` |
| [meetings.md](meetings.md) | The strip with today's meetings: the Mac's calendar or Claude's connector, when each is read, what may open | `src/main/meetings/`, `src/shared/meetings.ts`, `src/renderer/src/meetings/` |
| [name-and-data.md](name-and-data.md) | The app's name and logo, its data folder and its item in the Keychain, and the old names that are still understood | `src/main/identity.ts`, `src/shared/oldNames.ts`, `resources/icon.svg`, `src/renderer/src/shell/Wordmark.tsx` |
| [setup-check.md](setup-check.md) | Whether git, Claude Code and the sign-in are there: how the app looks without running git, and the commands that it only copies | `src/main/setupCheck.ts`, `src/shared/setupCheck.ts`, `src/renderer/src/onboarding/SetupCheck.tsx`, `setupStore.ts` |
| [guide.md](guide.md) | The list of features, the tour, the guide with "Show me", what is new | `src/renderer/src/onboarding/` |
| [testing-and-exploration.md](testing-and-exploration.md) | Whether a ticket is tested and on which code, what Claude found out, and the line "What the app saw" | `src/shared/testing/`, `src/main/testing/`, `src/renderer/src/testing/` |
| [summary.md](summary.md) | What Claude tells of a change with `update_summary`: what it is asked for, the limits, what is saved | `src/shared/summary.ts`, `src/main/testing/notes.ts`, `fitSummary.ts` |
| [same-file.md](same-file.md) | Two tickets at work that change the same file: when the app looks, how git compares them without a trace, the line and the signs | `src/shared/sameFile.ts`, `src/main/same/`, `src/renderer/src/same/` |
| [agents-and-graph.md](agents-and-graph.md) | Status of a session, its helpers, the diagrams, the Graph tab | `src/shared/agents.ts`, `status.ts`, `src/renderer/src/diagram/`, `src/main/graph/` |
| [code-tool.md](code-tool.md) | The tool `code`, by which Claude asks the code index: who has it, what an answer looks like and costs, what is counted | `src/main/codeTool/`, `src/main/codeIndex/tell.ts`, `src/shared/codeTool.ts` |
| [code-index.md](code-index.md) | What the app itself knows of the code of a repo: how it is read and linked, what counts as sure, its process, the graph for the Graph tab | `src/shared/codeIndex.ts`, `src/main/codeIndex/` |
| [changes-tab.md](changes-tab.md) | The Changes tab: the lines of a ticket or a pull request, comments on them, a review for GitHub | `src/shared/diff.ts`, `review.ts`, `src/main/diff/`, `src/renderer/src/dashboard/changes/` |
| [people.md](people.md) | "What people get": about twelve situations of a change, the run that follows them, its checks, the marks, the look again | `src/shared/people.ts`, `src/main/people/`, `src/main/codeRun/` |

## The way of the data

1. Claude Code reports to the app's local server (hooks and the app's own tools). A check reports Slack messages and the Jira list the same way.
2. `src/main/ipc.ts` applies what comes, one thing after another (`inTurn`), and `src/main/store/ticketStore.ts` writes one folder for each ticket.
3. Main tells the window of each change; `src/renderer/src/store.ts` holds what is shown.
4. What both sides have to judge alike (who waits, which tickets are one piece of work, a session's status) is pure code in `src/shared/`.

## The form of a page

At most 120 lines, plain words, in this order:

1. **What it does,** in two or three sentences.
2. **Files:** path, then what it is for, one line each. Only those that matter.
3. **How it works:** the way of the data, step by step.
4. **What must stay true:** each rule with its reason, and the test that holds it.
5. **Traps:** what has gone wrong or looks simpler than it is.
6. **How to check it:** tests to run, what to look at.

Name files by their full path and functions by their name, never by line: lines move. `tests/docs.test.ts` fails when a page names a file or a function that is gone.

**Whoever changes a segment changes its page in the same commit,** when a rule, a file or the way of the data has changed. A page that is wrong is worse than none.
