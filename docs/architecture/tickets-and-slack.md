# Tickets and Slack

## What it does

A ticket is one piece of work: typed by hand, from Jira, or made of a thread in Slack or Microsoft Teams that asks for the user. This segment decides which ticket a reported message belongs to, whether a ticket waits for the user, and how tickets are merged, attached, split, marked done and opened again. All of it is fixed rules over saved messages, never a model's opinion.

## Files

- `src/shared/ticket.ts`: the shape of a ticket and the schema of its file.
- `src/shared/slackLink.ts`: what the link of a message says, in Slack or Teams: its place, its thread and its time. The only file that knows ids.
- `src/shared/slackThread.ts`: the messages of a thread: merging, trimming, what asks, what answers, who waits. `slackWords()` is a text to be read, with `slackSigns.ts` (bold, italic, struck through) and `slackEmoji.ts` beside it. To compare texts take `slackParts()` or `slackPlain()`, which leave the signs in. `src/shared/thanks.ts` says whether a message is nothing but thanks.
- `src/shared/sameWork.ts`: which tickets are one piece of work, and where a merged one is shown (`homeOf()`, `visibleTickets()`). What the user joins by hand is another thing: [joined.md](joined.md).
- `src/shared/slackGroups.ts`: which rows are there only for a tag of one of the user's Slack groups, and for how long. `isToGroup()`, `groupsAsked()`. `src/shared/todo.ts`: To do, and "Reopen".
- `src/main/watcher/inbox.ts`: what a report or a Jira list does to the tickets. Pure.
- `src/main/watcher/teamsInbox.ts`: a report from Teams, put into the form of one from Slack. `fromTeams()`. Pure.
- `src/main/watcher/slackTicket.ts`: what messages do to one ticket, done marks, opening again. Pure.
- `src/main/watcher/joining.ts`: one ticket goes into another, and a thread gets a ticket of its own. Pure.
- `src/main/ipc.ts`: `createToolHandlers()` saves reports, `registerIpc()` serves the window's clicks.
- `src/main/store/ticketStore.ts`: one folder for each ticket. `src/main/store/mergeDuplicates.ts` and `src/main/store/backup.ts`: the pass at launch, and its copy.

## How it works

**A report** (`addToInbox`): one thread or conversation, with its link and its messages.

1. `readReport()` cleans the messages. `placeOf()` finds the place from the link: a thread in a channel, or a whole direct message conversation. `withKnownWords()` fills in texts and names the model left out.
2. In a channel the thread has one ticket, or is attached to one. In a direct message `shareOut()` gives each message of someone else to one ticket, and the user's own to every open one. One that the user has joined counts as started there ([joined.md](joined.md)).
3. `applyMessages()` merges them into the ticket and says `asked`, `updated` or `none`. Only a new ticket that waits, or one that is `asked`, alerts.
4. A new thread that names exactly one Jira key the user has is attached to that ticket (`linked`) instead of getting its own.
5. `belongsTo()` looks whether the ticket turned out to be a part of another one, and `mergeOne()` moves it.

**From a search** (`addFound()`): a message on which the user clicked "Make a ticket" goes the same way. It needs no mention, and nothing tells of it.

**An answer from the app** goes the same way once Slack has confirmed it ([slack-replies.md](slack-replies.md)). Until then it is a mark on the ticket (`replies`) and answers nothing.

**A note to oneself** that a check finds is the user's own message, whatever the model says of it (`withOwnNotes()`, [new-tickets.md](new-tickets.md)).

**Who waits** (`isWaiting()`): an ask is open until a later message of the user in the same scope answers it (`answers()`). In a channel only a message that mentions the user asks. In a direct message each one of someone else does. Thanks alone never do (`asksOf()`, the one place that says what asks), so alerts, the time and name of a ticket, and what opens a done one leave them out; in To do they can be. What an app wrote (`byApp`) does not either, and answers nothing. It makes no ticket and moves no `updatedAt`, but stands as text beside what people wrote. **A Slack group of the user** (`teamHandles` in the settings, by id) asks nobody by name. The app marks a message that tags one with `groups`, from its text (`withMentions()`, `withGroups()`), and takes away the mark for the user that a model gave it for the group alone. It makes a ticket which does not wait (`openGroupAsks()`), and its place in the list is its own while nobody else than its author has written after it, for three days, and as long as the thread has no message for the user (`isToGroup()`). A thread in which the user has said "Not for me" (`notForMe`) does not come back for a group. A done ticket that was there for a group alone comes back for a new tag of it, without a word; any other done one stays done, and a new thread is not attached to it.

**Apps.** `byApp`, the id of the app, comes from Slack alone ([watcher.md](watcher.md)). `withAppMarks()` puts it on tickets that are there, before each report and at the end of a check, and takes it back once that id is a person's: then a ticket that was closed for it is open again, with its ask. What made no ticket is kept in `left-out.json` (`leftAside.ts`), the latest of each author, and is put in when its author is a person after all (`bringBack()`). One that nobody has begun, with messages of apps alone, goes to Done with `doneUpTo` before any message: so an older ask that is found late opens it again. `byApp: false` is a message that the user made a ticket of: it asks, for good. A conversation in `leftOutChats` of the settings makes no ticket at all, by its id.

**What a thread keeps:** 30 messages, and up to ten tagged ones, each with its answer. The ts of the rest is in `leftOut`, so that they are not new when they come again.

**Teams** has no rules of its own: a link becomes a place (`parseSlackLink()`), and all that follows is the same. `slack` holds its threads too, with `app: 'teams'`, and `source` stays `slack`; which app one is from says `appOf()`. The `ts` is Teams' id, a time in milliseconds, in Slack's form.

| In Teams | Is treated as | Who asks |
| --- | --- | --- |
| Chat with one person | a direct message, in which nothing is a thread | each message of the other one |
| Group chat | one thread for good (`GROUP_THREAD`) | a message that mentions the user |
| Thread in a channel | a thread in a channel | a message that mentions the user |

**A report from Teams** (`addTeamsMessage`) names ids and no place of ours. `fromTeams()` takes only what the check's own calls have brought, makes the link of those ids, and leaves out what cannot be right. From there on it goes the way above. The model is told what was left out, and may report it again.

**Merging and attaching.** Nothing is deleted. The ticket that went into another one gets `mergedInto` and is hidden. An attached thread always has such a hidden ticket too (`hiddenFor()`), for the day when the other file is damaged or an older version drops `linked`. The folder that the user chose for a ticket goes along ([folders.md](folders.md)).

**Splitting** (`splitOff()`, "Show as its own ticket"): the thread's own ticket is written first, then the other one gives the thread up. The own ticket has `ownTicket` and is never attached or merged again.

**Done, and back again:**

| What happens | What becomes of the ticket |
| --- | --- |
| "Mark done" (`markDone()`) | each thread notes its latest message in `doneUpTo`; a tag moves to `ticked` |
| A new ask in its thread | open again (`openedBy()`); what was finished in its other threads stays `finished` |
| Its issue is in the Jira list again, and open | open again in the same way, with a dot and a glow (`applyJiraSync()`, `jiraClosed`) |
| "Reopen" (`tickets.reopen`, `reopened()`) or "Add to To do" | open again, and every ask without an answer waits |
| Start or Resume | open again; `doneAgain()` when that came to nothing |

## What must stay true

- **Every write works the rule out again on the fresh copy,** inside the callback of `store.update`, and whatever moves messages or tags between tickets goes through `inTurn()`. A click or a start can come between the read of the list and the write. Held by `tests/main/ipc.test.ts` and `tests/main/splitTwice.test.ts`.
- **A tag of a group never makes a ticket wait,** so only the dot of its row tells of it ([slack-groups.md](slack-groups.md)), and a tag of the user in that thread asks as anywhere. `tests/shared/slackGroups.test.ts`, `tests/main/checkSimulation.test.ts`. **What a person asks beside an app waits,** a report can neither set nor take away `byApp`, and a person's ask that had the mark comes back. `tests/main/appMessages.test.ts`, `tests/main/checkSimulation.test.ts`.
- **Thanks wait for nobody, and anything else in the message asks as before:** one more word, a question mark, a link, code, an "…", a text that was cut or whose words are not known. The words are a short list, with mentions, pictures, and the name of the user or of its author around them. "Done", "ok", "approved" and "+1" are not in it: "Done" often means "look again". A report that has nothing but thanks for the user makes no ticket (`isThanksAlone()`), as nobody wants a new row for a "thank you" right after the work is done, and it opens none. They go into the ticket that is open there, a started one too, and along with a thread that belongs to another ticket. Nothing is lost by it: with an ask behind them they stand beside it, and "Make a ticket" in the search makes one of them. Not seen: a file beside the thanks, as no report says that there is one; and a text without a time that joins an open ticket waits whatever it says. `tests/shared/thanks.test.ts`, `tests/main/thanks.test.ts`.
- **The link decides where a report belongs,** as a model words the same thing differently each time. `tests/main/inbox.test.ts`.
- **A check of Slack knows nothing of Teams:** what it is told, may use and is answered is the same as before Teams was there. It tracks no thread of Teams (`trackedThreads()`), and a link to Teams in its report counts as none. `tests/main/teamsOff.test.ts`, which is never changed for Teams.
- **Only a check of Teams reports from Teams,** and it reports nothing else: `add_teams_message` is offered to it alone, and Slack's and Jira's tools refuse it (`isTeamsCheck()`). `tests/main/eventServer.test.ts`.
- **Nobody's words stand under another name.** Teams now and then gives a long reply with the text of the first message of its thread. Such a reply is left out, also when only the ticket knows the first message. `tests/main/teamsInbox.test.ts`.
- **Of Teams only the link of a message opens,** when its address, as the browser would write it (`new URL(…).href`), is to the letter the one that the app makes (`isTeamsLink()`). That address is also what opens, never the text as it came. On the same host are links that call somebody, join a meeting or have a text ready to be sent. Any other address opens only when it stands in a saved message, on the user's click. `tests/main/openLink.test.ts`.
- **`cut` goes with its text:** a whole text never gives way to a cut one, and a key at a cut end names no ticket. `tests/main/teamsInbox.test.ts`.
- **Names are compared within one app** (`placeOf()`): the same person is in Slack and in Teams. `tests/main/teamsInbox.test.ts`.
- **A chat is about many things.** Neither a key nor equal words attach one to a ticket, and that goes for a group chat too, though it is one thread (`isWholeChat()`). `tests/shared/teamsLink.test.ts`.
- **An older version of the app keeps `app` and drops the id of a place in Teams.** The link gives it back (`withSourceFields()`). `tests/shared/teamsLink.test.ts`.
- **An ask is told, and shown until it is answered or finished; the same report twice changes nothing.** `tests/main/inboxSimulation.test.ts`, `tests/main/checkSimulation.test.ts`.
- **A text or a name that is known is never lost** to a report that leaves it out. `tests/main/reportWords.test.ts`.
- **Trimming never changes who waits,** and does not drop a tagged message. `tests/shared/slackThread.test.ts`.
- **The user's own answer reaches a done direct message too,** but only one that answers its ask. Else it waits again once it is opened. `tests/main/ipc.test.ts`.
- **A started ticket is never merged away,** or its session, branch and worktree would be out of sight. `tests/main/mergeDuplicates.test.ts`.
- **A second look at what a split has saved finds nothing new:** `withThatOf()` gives back the very same object. Only then does the other ticket give the thread up; otherwise it stays in both, whatever is pressed. `tests/main/splitSame.test.ts`.
- **A split that cannot be done is an answer** (`SplitRefusal` in main, `refused` in the window), a write that failed is an error: only after the second does trying again help. `tests/main/splitTwice.test.ts`.
- **Only the user sets and clears To do.** Whatever moves a ticket or a thread moves its tags along (`joinTodo()`, `splitMarks()`), and a done ticket has no `todo`. `tests/main/todoPaths.test.ts` has one test for each path.
- **A Jira list opens a done ticket only when** it is whole (for a check's list the app judges that, see the page about the watcher), of the same site, not outdated by a change from the app, and a list before had the issue as gone or done. One that the user marked done while Jira lists it stays done, also when a model leaves it out of a list in between. `tests/main/jiraReopened.test.ts`.
- **A list does not close what the user opened by hand** (`reopened`) until Jira has had the issue open. `tests/main/todoPaths.test.ts`.
- **A file that cannot be read is never written over** (`tests/main/ticketStore.test.ts`), **and fields the app does not know are kept** (`tests/main/ipc.test.ts`): another version of the app may have written them.
- **No merge at launch without a complete copy.** Of the copies the oldest and the three newest stay, and the one just made always does. `tests/main/mergeDuplicates.test.ts`.

## Traps

- **Three marks say "finished", and each means something else.** `done` is the ticket. `doneUpTo` says up to which message the user had finished a thread, and stays after the ticket is opened. `finished` says that it still counts although the ticket is open. Whoever opens a done ticket by itself uses `openedBy()`; setting `done: false` alone makes every old ask wait.
- **What was left out can be an ask.** A done ticket is finished with it too. Once the ticket is open only `doneUpTo` says so, so `withThatOf()` has to raise that mark at that moment.
- **`done` on a synced ticket is not what Jira says:** it is also true when the ticket was done before. What the list says of the issue comes beside it (`JiraSays`).
- **The status of a done ticket stays as it was** when its issue leaves the list. The note is `jiraClosed`, not `sourceStatus`, which a change from the app writes over.
- **`takenOut` counts only while `updatedAt` is still its `ticketAt`.** Whatever moves `updatedAt` ends it, and that is meant: after news the next press is about something else.
- **`keptTags()` has an order.** The last ten are kept, so what is tagged now has to come last. A `Set` keeps the first of two, and would put it in front.
- **A ticket of version 1.1 has no `messages`,** only a link and a description. Use `firstMessage()`, or `holdsTexts()` when there is no link either.
- **`mergedInto` alone does not hide a ticket.** When the other one does not have its thread it is shown, on purpose. Ask `homeOf()`.
- **The thread in the link beats `threadTs` in the message** for the linked one. A test whose link and message disagree tests something else than it says.
- **Two patterns for the id of a place.** `CHANNEL_ID_PATTERN` is Slack's alone and guards the prompt. What a ticket keeps, and what the window names, goes by `PLACE_ID_PATTERN`.
- **The user's own message is kept nowhere when the conversation has no ticket.** So a check that finds a question later than its answer has to look for the answer itself ([watcher.md](watcher.md), "Our own"). A ticket that waits for want of it goes on until the user writes there again or marks it done: no check looks that far back a second time.
- **A mark or a glow is not an alert.** News of Jira go through `onReopened`, never through `onSlackAsk`, which has a banner and a sound.
- **Random days are no proof for a rare state.** Count how often they reach it. No done ticket with left out messages came up in 1,600 of them, and several findings were faults of the simulation's own books.
- **A test that runs into its time limit** says nothing about the rule. Look at `uptime`, then run it alone.

## How to check it

- Rules: `npx vitest run --project node tests/main/inbox.test.ts tests/main/todoPaths.test.ts tests/main/jiraReopened.test.ts tests/main/reportWords.test.ts tests/main/mergeDuplicates.test.ts tests/shared/slackThread.test.ts tests/shared/thanks.test.ts tests/main/thanks.test.ts tests/shared/todo.test.ts`
- Teams: `npx vitest run --project node tests/main/teamsOff.test.ts tests/shared/teamsLink.test.ts tests/main/teamsInbox.test.ts`. The simulations below draw conversations of both apps.
- Splits and invented conversations: `npx vitest run --project node tests/main/splitSame.test.ts tests/main/splitTwice.test.ts tests/main/inboxSimulation.test.ts`
- The handlers: `npx vitest run --project node-spawn tests/main/ipc.test.ts`
- `npx vitest run --project node tests/main/checkSimulation.test.ts`: weeks of an invented Slack through the real watcher. More of them with `TD_HISTORIES`.
- `SPLIT_SEEDS=1-500` for `tests/main/splitTwice.test.ts` and `SPLIT_PAIRS=1-60000` for `tests/main/splitSame.test.ts` play more seeds. Take portions: the first has a limit of two minutes for each world.
- In the preview with demo data (`src/renderer/src/preview/previewApi.ts`): mark a ticket done, open it again, and give an attached thread its own ticket.
