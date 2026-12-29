# Tickets about the same work

## What it does

The app notices that tickets of Jira and of Slack or Teams are about one piece of work, and asks the user whether to join them. Fixed rules find them for nothing, and a small model looks, by itself at most once an hour. Both only propose: joining is the user's press ([joined.md](joined.md)). Why is in `docs/specs/2026-12-28-joined-tickets-design.md`.

## Files

- `src/shared/matches.ts`: the fixed rules (`matchesByRule()`), and of what was found whom the user is asked about and what each page says (`standingOf()`). Pure.
- `src/main/matches/matchDesk.ts` (`createMatchDesk()`): when a look begins (`lookIfDue()`), what is remembered, what the window is told.
- `src/main/matches/matchPrompt.ts`: the question to the model, the list it gets (`matchList()`), and what of its answer counts (`readMatches()`).
- `src/main/matches/matchRun.ts` (`createMatchRunner()`): one run, with `buildMatchArgs()` in `src/main/claude/args.ts`, and what ends it.
- `src/main/matches/matchFile.ts` (`openMatchFile()`): `matches.json` in the data folder.
- `src/main/matches/matchIpc.ts`: for the app's own window alone.
- `src/renderer/src/matches/matchStore.ts` (`useMatchQuestion()`): when the question opens. `src/renderer/src/watcher/stillMoment.ts` (`useStillMoment()`): that nobody types, shared with the question about Slack.
- `src/renderer/src/matches/MatchQuestion.tsx`: the question, and its "Join". `src/renderer/src/matches/MatchLine.tsx` (`useMatchLine()`): the line on a page. `src/renderer/src/settings/MatchesField.tsx`: the switch, what is sent, "Look now".

## How it works

1. **By rule,** whenever a ticket changes: the Jira key of an open ticket, the same pull request, the same CVE or GHSA id, or a link to a message in the thread of the other one. A talk has to name one of these and no more (`namedBy()`): a list, or one named in passing beside another, says nothing, and there is no line either. Haiku reads those words too, and may say so. What a bot wrote does not count, and the title and description of a talk only when its messages are not there. Rows are compared, so joined tickets count as one. An issue that the user had made for a ticket, and that was found too late to be joined by that press (`madeFor`, [new-tickets.md](new-tickets.md)), is asked about before all others, also when none of the two is from Slack. A ticket of which nobody knows whether Jira made its issue is in no match, as it cannot be joined.
2. **By the small model.** A look is due once a ticket of Jira or a message of somebody else is there that was not there before (`newsIn()`): so nothing that the user does makes one due. It begins when nothing new has come for a minute, an hour after the last one began, with the user at the Mac, online, no check running, the watcher not paused and the question about Slack answered.
3. **The list** has the open rows, those that wait first and then the newest: 150 at most. A row stands under the name of its lead with the texts of its open parts, the lead's first, 700 characters together: a short text stands whole, and the long ones share the rest. What is done is not sent, also when it leads. It goes in through the input. What was saved goes by the settings of now (`mayGo()`): nothing of Slack with "Do not check Slack" or without an answer, nothing of Teams when that is off. With "Only public channels" a channel goes only when a search of public ones has found it, as the id of a private one looks the same: each check keeps what `slack_search_public` brought (`publicChannels` in `watcher-state.json`). A group chat never goes then, by its id or its name (`isGroupChat()`), and title and description of a talk go only when its own thread may.
4. **The run** is `haiku` at medium effort, two minutes at most, with no tool, no MCP server, a system prompt of its own and the form of the answer given. The effort is said three times, by the same parts of `args.ts` as for a board (`ownModel()`, `withEffort()`), as one that the user has set for his own sessions would go before the flag ([service-board.md](service-board.md), "How it works"). The user's CLAUDE.md files are left out (`CLAUDE_CODE_DISABLE_CLAUDE_MDS`). The user's own hooks run with it, as with every other run of the app. The user's own words stand behind `[me]`, which no name can be, and each message is one line.
5. **The answer:** only names of the list count, each in one group, and a group of more than five is dropped. An answer with more than ten groups counts as none, as a ticket may have talked Claude into it. Settings then says that it could not be used, and the next look waits for news or a press. What an earlier look has found stays when the list did not have one of its tickets, or when the user was asked about it.
6. **Who is asked about what** (`standingOf()`): a group that a rule found, or of which Claude is sure, with one from Slack or Teams, goes into the question. All others are a line on the page of each. Two that are kept apart are in no group together, and two that were asked about are in no question together. So a new ticket in a group that was answered comes with one of the others alone.
7. **The question opens** when main says so (`mayAskAt`): not in the first minute after a start, and a day after the last one at the earliest. The window adds that it is in front, that nothing else is open, that Claude asks nothing and that nobody has typed for three seconds. As it opens, main notes all pairs of it as asked, also those that found no room: they are lines from then on.
8. **"Join"** goes the way of "Join with …" (`joinTickets()`), all of a group in one call, so that one "Undo" takes back the group. Of two groups that are joined after each other only the last has an "Undo". What was left out is kept apart from the others, and the question stays open when that could not be saved. It closes once each group is answered, in whatever order the answers come back. "Join …" on a line opens the same question for that group, as it has to say who would lead. Where Claude has worked in more than one, it asks who goes on ([joined.md](joined.md)).
9. **After a failure** the next look waits twice as long each time, a day at most. Without a Haiku there is none until the user presses "Look now". A press has a minute between two, and says why there was nothing to look at. Turning the switch off ends a look that runs, and that is no failure.

## What must stay true

- **The app joins nothing.** `src/main/matches/` never calls the join desk. `tests/joinCallers.test.ts` names who can join.
- **No look more than said above.** `tests/main/matchDesk.test.ts` counts them over a made-up week in which every check brings something, with a new start every three hours. The begin and the fingerprint of the list are saved before the run, so a quit in the middle pays for nothing twice; that list then counts as seen. The fingerprint goes by the texts and not by their order.
- **No other model by itself.** Where an organisation does not allow Haiku, Claude Code takes another one. The run is ended at the first line that names one. `tests/main/matchRun.test.ts`.
- **The run can do nothing but answer.** It is ended when its first line names a tool or a server. `tests/main/matchRun.test.ts`.
- **Words of others stand as data:** each line quoted under the name of its ticket, never in an argument or a prompt. A ticket that orders the model to join all gets no group. `tests/main/matchRun.test.ts`.
- **No text of a ticket is logged or kept,** but for the reason that Claude gave.
- **What stands in more than five tickets says nothing.** A release or a customer would join half of the list. Done ones count too. `tests/shared/matches.test.ts`.
- **A key in the words of an issue is another issue,** such as its epic or one that blocks it, and no match. Two issues match by a pull request or a public id alone. `tests/shared/matches.test.ts`.
- **The question never takes a key or a click that was meant for something else.** It opens by itself, over a terminal where somebody types: a press counts only after a second without any (`useMeantPress()`). `tests/renderer/matches.test.tsx`.
- **Two that are kept side by side are not asked about** ([two-sessions.md](two-sessions.md)): the user has said that they are the same work. `tests/main/besideDesk.test.ts`.
- **What the user has taken apart stays apart,** in whatever way: "Keep apart", "Separate", "Undo" of a join, "Show as its own ticket" (`takenApart()`, told by the join desk and by the split in `src/main/ipc.ts`). It is remembered of each ticket of both rows, those too that went into one of them, so it holds when one has another lead or is merged. `tests/shared/matches.test.ts`, `tests/main/matchDesk.test.ts`.
- **A ticket that the user made of a thread (`ownTicket`) is never asked about,** and is not in the list for Claude. When it leads others, that holds for its whole row. Once the user has joined it to another one, the row of that one is asked about as before, but not for its words (`speaks()`). `tests/shared/matches.test.ts`.
- **A damaged file is not replaced.** A `matches.json` that cannot be read is not written over, and then nothing is asked and nothing looks. `tests/main/matchDesk.test.ts`.

## Traps

- **After the change to "Only public channels"** hardly any channel is known as public yet, so little of Slack is in the list until checks have found them. One that was public and is private now stays known.
- **`--tools ""` with `--json-schema`** was not tried by the one who wrote this. The board's runs name one more tool in their first line, `StructuredOutput`, which Claude Code adds itself. If a version names another here, each look ends at once and Settings says which tool it was.

## How to check it

- `npx vitest run --project node tests/shared/matches.test.ts tests/main/matchRun.test.ts tests/main/matchDesk.test.ts`
- `npx vitest run --project renderer tests/renderer/matches.test.tsx tests/renderer/slackQuestion.test.tsx tests/renderer/slackQuestionTyping.test.tsx`
- By eye: the preview with `?matches=1` opens the question, and has a line at "New template for the mail after a refund".
- No test shows how the real model answers. After a change of the prompt, the list or the arguments one real look is needed.
