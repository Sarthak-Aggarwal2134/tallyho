# Joined tickets

## What it does

One piece of work can be in Jira and be talked about in Slack: that is two tickets, or more. The user joins them, by hand or when the app asks ([matches.md](matches.md)), and from then on they are one row and one page. One of them leads. The others keep their files whole, and "Separate" brings each back. Why, and what is still to come, is in `docs/specs/2026-12-28-joined-tickets-design.md`.

## Files

- `src/shared/joined.ts`: the one rule. Who leads (`leadIdOf()`), which row stands for each ticket (`whereRowsStand()`), and what a row says (`asRow()`, `rowStatus()`). Pure.
- `src/shared/whoLeads.ts` (`whoLeads()`): who leads, and in which words that is said before the press.
- `src/main/joined/joinDesk.ts` (`createJoinDesk()`): joins, separates, takes the last join back. The only place that writes `joinedTo`.
- `src/renderer/src/tickets/JoinWith.tsx`: the dialog "Join with …". `src/renderer/src/tickets/JoinedRows.tsx`: the sign on a row, the others below it, "Separate". `src/renderer/src/tickets/JoinNews.tsx`: the line with "Undo". `src/renderer/src/tickets/joinTickets.ts`: the calls behind them.
- `src/main/claude/firstMessage.ts` (`startingMessage()`, `joinedMessage()`): what Claude is told, at the start and later.
- `src/renderer/src/dashboard/JoinedLine.tsx`: the line that says whether Claude knows. `src/renderer/src/dashboard/JoinedHead.tsx`: in the header of the lead the others, and the button that joins another one.
- `src/shared/forAll.ts` (`todoEdits()`): which of the joined tickets a press on To do changes. "Mark done" and "Reopen" for all are in `src/main/ipc.ts` (`partsWith()`, `openAgain()`), and which press has marked what is in `src/main/joined/presses.ts`.
- `src/main/joined/rowBook.ts` (`createRowBook()`): which row stands for a ticket, for what in main cannot wait for the files: the badge, the banners, the windows of their own. `src/main/joined/openLead.ts` (`openLead()`): a done lead is open again with one that asks.
- `src/renderer/src/store.ts`: `tickets` has one entry for each row, `merged` all that have none of their own. `shownFor()` leads from any id to its row, `ticketWith()` finds any ticket.

## How it works

**In a file** a joined ticket has `joinedTo`, the id of its lead, and nothing else is changed by it. The lead's file does not know of it.

**A join** names two tickets, or more from the question about matches, and the one that the window has said would lead. Main takes all that stand in the two rows, works out again who leads, and writes `joinedTo` into each of the others, in turn with the reports and merges. So there is never a chain: a lead that is joined to another one brings its own along. Whoever would lead by now when it is another one, a session that the window has not named as paused, an issue that Jira may have made for one: then nothing is joined, and the answer says why. A write that fails takes back those before it, each by itself: should one of these fail too, the answer names what is still joined, and "Undo" stands there for the rest (`HalfJoined`).

| Has a session | Leads |
| --- | --- |
| None | one that has a folder already, else the oldest from Jira, else the oldest |
| One | that one |
| Two or more | the one that the user picks; the others hand over what they know and are paused. Or nothing is joined, and both are kept ([two-sessions.md](two-sessions.md)) |

**Before the press the dialog says** who leads and why, that the row will stand in another folder of the list than now for one of them (it goes by the lead), and that the folder on the disk of one that does not lead goes out of sight (`hiddenWords()`). Nothing is chosen when it opens: a word, an arrow or a press chooses.

**"Undo"** right after a join writes back what stood there before, in each file that the join has written, unless something else was done with it since. A file that fails keeps none of the others: the answer names what is still joined, and the next press tries only these. Once all are back, main tells the match desk that they were taken apart ([matches.md](matches.md)), as it does after "Separate". It is refused when that would put a session that has begun since, or runs, behind the row of another ticket. What was typed for Claude it cannot take back: while that may still stand in the prompt, it says so. **"Separate"** takes the field out. Neither moves the time of a ticket, as nothing has happened in it.

**Nothing begins in a joined ticket** (`hasOwnRow()`): Start, Resume, another folder are refused with the way to its lead. A Start takes the ticket's place in turn with the joins (`beginIn()`), so of two presses at one moment the second sees the first. One whose lead is not there, or cannot be read, stands by itself and can be started: from then on it is joined to nobody, or its session would be behind another row once that file is back. That is said at the ticket.

**Which row stands for a ticket** says `whereRowsStand()`, of all tickets there are. First it goes where a merged ticket went (`homeOf()`), then from lead to lead, over any number of steps. It ends at a ticket that is there:

| In the files | Whose row |
| --- | --- |
| The lead is gone, or its file cannot be read | each has its own again |
| The lead is joined to another one | that one's |
| Two name each other, or more in a ring | each in the ring has its own |
| The lead went into another ticket | that one's |
| `joinedTo` in a form of another version | its own; the value stays in the file, and joining it is refused with the reason (`isUnknownJoin()`, in `whoLeads()` and once more right before the write) |

**A row** (`asRow()`) is the lead with the others beside it, whole (`othersIn()`). It is made in the window alone, and never saved or sent: it hangs on a symbol, which no file and no message between main and the window can hold. It waits when any of them does (`isWaiting()`), is in To do when an open one is, and is done only once all are. Its state is that of the session that needs the user most (`rowStatus()`).

**In the window** `withTickets()` in the store makes the rows, anew with each change of a ticket, and a row that nothing has changed is the very same object. The folders of the list go by the rows, and by what the joined tickets say of Jira's parents (`whereTicketsStand()`). So whatever goes by `tickets` has one of them, and a banner, a dot, a column or a search result of a joined ticket leads to its lead. The dot of news about a thread goes with its ticket when that is separated (`giveBack()`). Below 900 px "+2" is no button: the row says to a screen reader who is joined, and no filter counts there. In a wide window a row that a filter keeps for one of its others says for whom (`whyUnder()`). When the file of a lead was deleted while the app runs, the next press on its row says so and frees the others (`goneTicket.ts`). A state that is said of a row is `selectRowStatus()`; `selectStatus()` is that of one ticket's own session, as for its terminal.

**The threads** of a row (`slackThreads()`) are those of all, and each is of the ticket that has it (`of`): an answer, a tag and "Show as its own ticket" go to that one. The header names each of the others with the way to where it came from, its own status in Jira, and what it says of itself (`JoinedHead()`). "Mark done here too", after a change in Jira, is not offered for a joined one, as Done is for all. On the lead it names the others that it would close, and what is open there: "Mark done here too, with SLACK-8 (1 open question)". Whether a note of a joined ticket went to Slack is said there too, by its key (`useOtherNoteLine()`).

**In a window of its own** a lead has the others too (`src/renderer/src/popout/ticketTold.ts`). That window may name its own ticket alone, but for the folders and notes of its row, so an answer and a tag there name the lead (`askedAs()`), and main finds the ticket that has the thread. What becomes of the folder of a joined ticket is told to the window of its lead (`rowOf` in `createWindows()`), and that window may answer for it, and for its note (`OF_JOINED` in `gate.ts`): for those of its own row alone. Joining and "Separate" make and take away rows, so they lead to the app. A window of a ticket that gets joined closes (`hasRow` in `popouts.ts`), as that ticket has no page of its own any more.

**In main** a joined ticket goes its own way: a report finds it by its thread, a Jira list by its key, and each keeps its own status. What it asks is told of its lead, with the thread that asks (`onSlackAsk`), and glows, counts and leads there. A done lead is open again by that, and what was finished in its own threads stays finished. A list that has the issue as done closes that ticket alone, so the row stays as long as another one is open.

**A direct message is about many things.** So a joined one counts as begun, and so does one that leads (`joinedIds()`, `shareOut()`): what is written later in the chat makes a ticket of its own. What is written in one of its threads goes along, into one ticket alone, unless that is done: there it would wait nowhere.

**Claude hears of it** only by a press of the user's, and only as a draft that the user sends.

1. **Start** types the texts of all (`startingMessage()`), each under its key. Of a joined ticket with threads that is each of them as the app has it (`threadBlock()`): the oldest message first, each with who and when, the user's own as "Me", and "answered" or "done" where nobody waits any more. One thread has as much room as a description (`MAX_DESCRIPTION_CHARS`): what waits comes first, then the latest, and it says how many are left out. Other tickets give their title and description. All of it stands in quotes under a label, a text one step further in than its author so that none looks like another message, and the last sentence says that it is no go-ahead, the user's own words to others neither. So does a Resume that begins anew. From Jira the descriptions are read first, where a token is there (`src/main/jira/fillDescription.ts`).
2. **A join, while a session of the lead runs,** types the same of the new ones (`tell()` in `joinDesk.ts`): only with nothing in the way, neither a question of Claude's nor text in its prompt (`inTheWay()`, then `paste()` in one go).
3. **Otherwise** a line on the page says that Claude does not know yet, with "Tell Claude". So it does after a Resume of a conversation that began before the join: a Resume types nothing.

What was told is noted with the joined ticket (`toldIn`: the conversation, and when), and `knows()` reads it against the lead's own log. A draft whose session ended before anything was sent is gone, so it counts as not told. After /clear, or with a new conversation, nobody knows of it. New messages in a joined thread wait on the user, as those of an attached one do, and are typed by nobody.

**Done, Reopen and To do are for all of a row.** "Mark done" notes each as today, the lead last: when one cannot be written the row stays open and says so. The clean-up asks for each folder by itself ([done-folder.md](done-folder.md)): each joined one that has something to say has a line of its own on the lead's page, with its key: what goes in seconds first, then a question (`useDoneLines()`).

**The way back** (`src/main/joined/presses.ts`): main notes at each ticket which press has marked it, before the first file is written, and for as long as the app runs. "Undo" at the line of a ticket opens what the press had marked that has marked this one. "Reopen", or To do on a done row, opens what the last press had marked, and what was joined to the row since. When nobody knows of a press, as after another start of the app, either opens all of a done row, and nothing of an open one. A press that failed half way is not over: the next one goes on with it, asks for the folders of both, and one "Undo" takes back both. A second press that finds the row done adds nothing. An "Undo" calls off all removals first, then opens each: one that cannot be written stops none of the others and is named, and the next "Mark done" goes on with it. "Mark done" and "Undo" each run in one turn with the reports and joins (`inTurn()`), so none of them sees half of another.

**What was finished stays finished.** A lead that was done before the press is done after the "Undo" too, and the row is open for the others. What a report had left `finished` in an open one is so again (`finishedAs()`). To do on an open row whose lead is done opens the lead for its tag, and nothing that was finished in it waits.

**A tag on a message** is of the ticket that has it. When two have it, as the user's own in two tickets of one direct message, it is set at each open one and taken off at each. The button of the row takes every tag out, and gives back what it took.

**A join calls off a removal that waits its ten seconds,** in either row (`keep()` in `doneDesk.ts`): the folder stays. A question about a folder stays too, for the user to answer.

### Joined, or attached

| | Attached or merged ([tickets-and-slack.md](tickets-and-slack.md)) | Joined |
| --- | --- | --- |
| Who does it | the app, by a key or a thread | the user, by a press |
| What | a thread in Slack or Teams that nobody has begun | a ticket of any source, begun or not |
| Where it is then | in the other one's file (`linked`), and hidden (`mergedInto`) | in its own file, as before |
| The way back | "Show as its own ticket" | "Separate" |

The app itself neither merges nor attaches a ticket that is joined or leads, also not at the launch (`mayLeave()`, `belongsTo()`, `sameWork()`): that would undo what the user has done. A thread can still be attached to one of them. A ticket can be both, as an older version of the app may merge one that was joined. Then it stands where its thread is, and what it was joined to counts again when it is shown by itself. "Show as its own ticket" gives a thread a ticket that is joined to nobody.

## What must stay true

- **Whatever happens in whatever order,** nobody who waits is without a row that says so, and nothing of a ticket is lost: `tests/main/joinedDays.test.ts` plays random days over real files (reports, lists, done, reopen, join, "Undo", "Separate", starts, damaged and deleted files, a new start of the app, two windows, writes that fail, a second press, a press from a window that is behind) against books of its own. For "Undo" these hold what stood in the row right before it was marked done.
- **Nothing is lost by a join, and all of it can be taken back.** One field is written, and no other: "Separate" and "Undo" bring each file back to the byte. `tests/main/joinDesk.test.ts`.
- **Only a press on "Join" joins,** or one on "Create in Jira" for a ticket that is there, which says so before, or on "Use KEY" in the Start dialog, with who leads beside it ([new-tickets.md](new-tickets.md)), and only `joinDesk.ts` writes who leads. `tests/joinCallers.test.ts` names who could.
- **Who leads is said before the press,** and never decided by a word of others. `tests/shared/whoLeads.test.ts`, `tests/renderer/joinedList.test.tsx`.
- **A press on the row is for all of them, and never hides one that is still open. Its "Undo" gives back what stood there before it,** also after a file could not be written, and no folder goes that was given back. `tests/main/joinedIpc.test.ts`.
- **Claude is told nothing without a press, nothing twice, and nothing with Enter.** `tests/main/joinDesk.test.ts`, "Claude hears of it"; `tests/main/joinedStart.test.ts` with a real start.
- **A word of others stands in quotes under a label, or nowhere,** and in no system prompt: that has only the names of the apps. `tests/main/joinedMessage.test.ts`.
- **No session is ever under another lead's row by a race of two presses.** `tests/main/joinedIpc.test.ts`.
- **Every ticket has a row that stands for it, and that row says it when one of them waits,** whatever stands in the files. `tests/shared/joined.test.ts` holds it for 3,000 random sets of files, with leads that are gone, rings and merged ones.
- **A joined ticket stays a ticket in main.** `visibleTickets()` and `store.list()` have it: its thread is read, a report finds it, and its folder and its links are its own. Only what shows, counts or alerts asks for the row.
- **No path of main's takes a joined ticket apart, changes to whom it is joined, or tells an ask of a ticket that has no row.** `tests/main/joinedPaths.test.ts` has one test for each path, `tests/main/rowBook.test.ts` the badge, the banners and the windows.
- **A row stands once in each view and each filter,** and a filter lets it through when it does so for any of its tickets. `tests/renderer/joinedRows.test.ts`.
- **What is done with a thread is done with the ticket that has it.** `tests/renderer/joinedPage.test.tsx`.
- **An older version of the app shows both,** and keeps the field (`ticketSchema` is loose), but see the traps.

## Traps

- **`isUntouched()` says nothing of `joinedTo`, on purpose.** `homeOf()` asks it, and a merged ticket would be shown a second time.
- **An older version merges at its launch** a joined ticket from Slack that names an issue into that issue, also when it is joined to another one: back here it is an attached thread, without "Separate".
- **A row is no file.** Whoever wants one ticket of it, such as the lead without the others, asks `fileOf()` or `partsOf()`. `row.done` can differ from what the lead's file says.
- **An address of a thread on the page** (`key`) of a joined ticket has that ticket's id in front: two can have threads of the same conversation.
- **There can be a chain all the same:** a ticket whose file could not be read while its lead was joined to another one. `whereRowsStand()` follows it, and whoever writes to "all that are joined" goes by the row, not by who names the lead. Found by the random days: such a ticket was told to Claude with each press.
- **`joinedIds()` goes by the files alone,** also when a lead cannot be read now. A row goes by which files are there.

## How to check it

- `npx vitest run --project node tests/shared/joined.test.ts tests/shared/whoLeads.test.ts tests/main/joinDesk.test.ts tests/main/joinedIpc.test.ts tests/main/joinedMessage.test.ts tests/main/joinedPaths.test.ts tests/main/rowBook.test.ts`, and `npx vitest run --project node-spawn tests/main/joinedStart.test.ts`
- `SEEDS=500 npx vitest run --project node tests/main/joinedDays.test.ts` after a change of any rule here, a bit more than a minute. `FIRST=501` begins at another day.
- `npx vitest run --project renderer tests/renderer/joinedRows.test.ts tests/renderer/joinedList.test.tsx tests/renderer/joinedPage.test.tsx`
- By eye: the preview with `?joined=1` has a ticket from Jira with two from Slack, and one more to join. With `?joined=started` Claude runs in it and does not know of them, and with `?joined=both` it has worked in the one more to join too.
