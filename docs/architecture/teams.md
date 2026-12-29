# Microsoft Teams: a check of its own

## What it does

When the user has turned it on, the app runs Claude Code once an hour in the background. That check reads Microsoft Teams through the user's own Microsoft 365 connector and reports which messages may wait for them. It only reads, and only Teams, though the same connector can send mail, change files and answer in the user's name. Nobody has tried it with a real Teams account yet. The window says so with a small "Beta" beside its name (`src/renderer/src/shell/BetaTag.tsx`): in Settings, in the Watcher panel, in the guide (`isBeta` in `features.ts`), and as a β on the pill in the list, where the word has no room. When it was tried, all four go.

## Files

- `src/main/watcher/teamsGuard.ts`: what the app answers when Claude Code asks before a call. `createTeamsGuard()`
- `src/main/watcher/teamsFound.ts`: which chats and messages the connector has shown a check, and whether an answer was cut off. Every guess about the form of its answers is in this file. `createTeamsFound()`, `isFound()`, `isCutShort()`
- `src/main/watcher/teamsPrompt.ts`: what a check is asked for, and its last line. `teamsPrompt()`, `isAllRead()`
- `src/main/watcher/teamsRun.ts`: one process, and its stream read line by line. `createTeamsRunner()`
- `src/main/watcher/teamsCheck.ts`: when a check runs and what comes of it. `createTeamsCheck()`, `afterTeams()`
- `src/main/watcher/teamsTries.ts`: what was read with something missing, once or twice. `createTeamsTries()`
- `src/main/watcher/teamsState.ts`: what outlasts a restart, in `teams-state.json`. `createTeamsState()`, `createKnownTools()`
- `src/main/watcher/teamsView.ts`: what the window hears: the status, and how the last check ended (`createTeamsView()`). It hears that from the runner, so the check itself knows nothing of it.
- `src/main/watcher/teamsWhy.ts`: each reason why a check did not read all, as a code and in words. `TEAMS_WHY`
- `src/main/watcher/teamsReport.ts`, `src/main/watcher/teamsWords.ts`: "Copy test report", for a tester to send (`createTeamsReport()`). It hears the stream (`onLine()`) and the guard (`guarded()`), and is in memory only.
- `src/shared/watcherTools.ts`: the names of the tools, and which server is the user's connector. `teamsTools()`, `teamsServer()`
- `src/shared/teamsStatus.ts`: what the window can show of it.
- `tests/fake-claude/fake-claude-teams.mjs`: stands in for Claude Code and the connector, with the faults that others have reported.

## How it is cut from the watcher

A Teams check shares the parts below the watcher, as the change of a Jira status does: `startHeadless()`, `buildWatcherArgs()`, `writeWatcherPlugin()`, the guard's route of the local server, and `createWindows()`. `src/main/watcher/runner.ts` and `src/main/watcher/watcher.ts` know nothing of Teams. The two meet in `src/main/index.ts` only:

- The Teams check reads the watcher's status. Off means paused, held or not started, and then Teams is off too.
- The watcher gets its runner from `afterTeams()`, which first stops a Teams check that still runs.
- `createToolHandlers()` gets what the running check has found (`teamsFound()`). Only a session that has this may use `add_teams_message`, and it may use nothing else of the app's. How a report becomes a ticket is on the page about [tickets and Slack](tickets-and-slack.md).

## How it works

1. **When.** Due one interval (`teamsIntervalMin`, 60 minutes) after the last one began, by the clock on the wall. Offline, locked or idle, none runs. It begins only with at least 4 minutes until the watcher's next check, and its time limit ends before that one.
2. **Giving way.** When the watcher begins a check all the same, after a click, the one of Teams is killed and made again as soon as there is room.
3. **The connector** may have any name. It is the server that has `chat_message_search`, of several the one with the most of the four tools, then the latest seen. When the first line of the stream shows another one, the check starts over with that.
4. **Without Teams** (signed out, no tools, Claude Code older than 2.1.353) the process is stopped at its first line, before a model is asked. One line says why, and the next try comes with the next hour.
5. **The prompt** asks for the chats with something new, what mentions the user, and the user's own messages up to now. Then for the chats and threads around them, and one report for each with `add_teams_message`.
6. **The guard** is asked before each call. It lets through the search, the two lists and the report. `read_resource` needs one single field with `teams:///chats/{chatId}/messages`, or one message of it, and the answer of a list or a search of the same check must have brought the chat, without being asked for it.
7. **The end.** Its time counts as read when the chats were listed and two different calls of the search were answered (for what mentions the user, and for what they wrote; the app cannot tell a second page from a second search), no call failed or was cut off without being made again, the app took each report, and the last line says "read: all". Then the window moves. Otherwise the check ends as `part`, and so do the next ones for as long as, say, a chat of an unknown form is listed. So a time that ended as `part` twice counts as read too: what is new since the first try waits for its own second one, and the older days come. A model that cannot tell who the user is has to end with "read: part".
8. **Too much** (out of time, or an answer cut off): the next check takes half, at once. Five failures in a row stop it. A check that was too much counts half, or whole when there is nothing left to halve. One that ended as `read` or `part` sets the count to nothing, and one without Teams or that was stopped changes nothing. A call past the guard stops it too, immediately. Turning Teams off and on, "check now" or a new start of the app begin again. Each stop is said in a note in the window's corner too, which leads to the Watcher panel (`teamsStopNote()`).

## What must stay true

- **Off until the user turns it on.** An answer about Slack is none for Teams, and a damaged value is off. Who never turned it on has no process, no timer and no file of it. `tests/shared/settings.test.ts`, `tests/main/teamsCheck.test.ts`
- **No check without the guard.** Refusing by name is not enough, for nobody knows all the tools that write. So there is no way for an older Claude Code, and one call that nobody asked about ends the check. `tests/main/teamsRun.test.ts`
- **What is not written down is refused:** mail, files, the calendar, everything that sends, other servers, and the app's other tools. `tests/main/teamsGuard.test.ts`
- **An address is compared as it is written.** Never decoded, cleaned or searched for a known id: each of these has a way around it. `tests/main/teamsGuard.test.ts`
- **No id counts that somebody could have written.** Only the id fields of a record do, never its text, name, attachments, mentions or quoted messages. `tests/main/teamsGuard.test.ts`
- **Nor one that a call asked for.** A message can have the model search for any chat of the user's. So an id in the input of a call is not found by that call, also when the answer gives it back; another one has to bring it. When an answer names no place, that of the call counts for a chat that was read and for a channel that was listed, once an answer has brought that too. `tests/main/teamsGuard.test.ts`
- **A check can open any chat that a search or a list has brought,** also one that has nothing to do with the user's messages, when a message has the model search for it by a name or a topic. That is accepted: a check can send nothing and use no other tool, so what it reads there goes no further than the user's own Claude Code and tickets.
- **Nothing of Teams touches Slack and Jira.** Their checks begin at the same moments with and without it, whatever fails. `tests/main/teamsCheck.test.ts`
- **Its runs never go into the watcher's log.** `movesWindow()` takes a finished run that says nothing of Slack for one that has read it, so the messages of Slack before it would never be read. Nor into `watcher-state.json`: an older version drops what it does not know.
- **The window moves only past what was read, or was read twice with something missing,** and what is given up is said: in the panel, with the app's own reasons, also after a restart, until a check has read that time, for three days, or until Teams is turned off. `tests/main/teamsCheck.test.ts` runs random histories, with `TD_HISTORIES=5000` a long one.
- **A report of a chat that no call has brought holds nothing up.** Otherwise a message could keep the window where it is. It is counted, and the status says so. A refused report of a real chat does hold the window: as `part` when its message is made up, its kind is that of another place or its thread is not named, as one message that steers the model must not be able to stop Teams, and otherwise as a failure. `tests/main/teamsRun.test.ts`
- **A mention that the app itself left out is not read,** and its time is read again, as any that a check could not read. A message whose id no call has brought is left out: in a chat with one person each of the other's holds the time, elsewhere each that mentions the user. So is a second message under the id of the first one of its thread, when it mentions the user. A later report makes that good when it has all of the messages, that one by its words under an id that Teams has shown. `tests/main/teamsRun.test.ts`
- **So is one that came with other words.** A reply with the text of the first message of its thread is in no ticket. When it mentions the user and the first message does not, its own words are missing. One that only repeats what the first message asked holds nothing. `tests/main/teamsRun.test.ts`
- **Nobody's words stand under another name.** Whether a reply came with the words of the first message can only be told with that one. When neither the report nor a ticket has it, the report goes back, once for each thread and check. Coming again without it, only what mentions the user and what they wrote is taken, and the check ends as `part`. `tests/main/teamsInbox.test.ts`
- **The test report is made of the app's own words alone.** It goes to a stranger. Nothing is quoted, cut or cleaned into it: what a check sees is turned at once into one of the words of `teamsWords.ts`, and the rest is counted. That holds for errors of the connector, the app's own answers (they have ids), the names of servers, and the names of fields: a key of an answer can be a person. The name of a field or a tool is said only when the whole of it stands in the lists there, letter by letter, and is "?" otherwise: of words alone "data_team" could be made too. Of an address its form is said, and that it has a query, never a name in it. Why a check did not read all is a code of `teamsWhy.ts`; what the connector gave as a reason is never in it. `tests/main/teamsReport.test.ts`, `tests/main/teamsReportRun.test.ts`
- **Nor can it disturb a check:** whatever fails in it is caught there. `tests/main/teamsReport.test.ts`
- **A stopped check reports nothing more.** What it has found is gone the moment it is stopped (`found()`), so a report that is still on its way is refused. `tests/main/teamsRun.test.ts`

## Traps

**The connector**
- An address with `/replies/` gives the first message of the thread without an error: somebody's words under another name. Replies come from `teams_list_channel_messages`, cut to 1,000 characters with `bodyTruncated: true`.
- `read_resource` is a common name. Another server's is not this one.
- Signed out, a connector has only a tool to sign in with.
- The inputs of its tools are not documented. So the prompt names none, and the guard does not look at what the one field of `read_resource` is called.

**Our guesses**, to be held against the first real check
- Ids have the forms that `src/shared/slackLink.ts` knows; `@thread.skype` is an old channel. A chat or a channel of any other form makes the check `part`, and the status says so. Only Teams' own places do not, whose ids begin with `48:` (the user's notes, notifications, calls): `isOwnPlace()`. They are left out and not counted.
- Answers are JSON, and ids stand in fields such as `id`, `chatId`, `replyToId`, `uri` or `webUrl`. An answer in another form finds nothing, so no chat can be opened and no report is taken. When no answer has shown a single place, and the check wanted to open or report one, it has failed: that is no quiet hour, and no reason to read less.
- An `error` at the top of an answer is a failed call, though the connector does not mark it as one.
- An answer is cut off when a flag or a sentence beside its records says so, also in an object that names their place, or when it is a long text that is no JSON.
- `isFound()` takes ids as Teams has them, with 13 digits: `chatId` (of the chat or the channel), `threadId` and `messageId`.

**Our own**
- `src/main/watcher/windows.ts` remembers for one hour only that the newest day was too much. A half that is tried an hour later is the whole day again.
- The watcher is about to check when its status is idle without a time. That is no room for Teams.
- The settings can be saved while a check reads the old ones. After `settingsSaved()` nothing begins with what was read before it.

## How to check it

- `npx vitest run --project node tests/main/teamsGuard.test.ts tests/main/teamsPrompt.test.ts tests/main/teamsCheck.test.ts tests/main/teamsState.test.ts`
- `npx vitest run --project node-spawn tests/main/teamsRun.test.ts`: a real process and the app's own server, with the stand-in.
- After a change of the guard put a fault into it, and see that a test fails.
- `npx vitest run --project node-spawn tests/main/teamsReportRun.test.ts`: what the test report of such a check says. With `TD_SHOW_REPORT` set to a path it is written there, to read.
- No test shows how the real connector behaves. [testing-teams.md](../testing-teams.md) is for somebody with an account. When their report has a "?" that matters, add its whole name to `teamsWords.ts` and ask again.
