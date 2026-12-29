# A new ticket: only here, in Jira, or with a note in Slack

## What it does

"New ticket" asks where the ticket is made: only here, as an issue in Jira, or here with a note to oneself in Slack. The button says what will happen. Together with the change of a Jira status and the answer in Slack these are the only things in the app that write somewhere else. The fourth way, "From a Claude Code session", makes nothing anew and has a page of its own: [taking-over.md](taking-over.md). A ticket from Slack or Teams, or one made here, can get its issue in Jira later, "Create a Jira ticket": the two are joined then ([joined.md](joined.md)).

## Files

- `src/shared/newTicket.ts`: the three places, what a ticket remembers of each (`NoteMark`, `NewIssueMark`), and what is wrong with what was filled in (`noteProblem()`, `issueProblem()`). The window and main both ask it.
- `src/main/store/newTicket.ts`: the one maker of the user's own tickets (`createTicketMaker()`). Without a typed key a ticket gets the highest number that any ticket has or had, and one more (`nextManualKey()`, `firstKey`). A session that is taken over goes through it too.
- **Slack:** `src/main/slack/notes.ts` (`createNotes()`), from the click to the ticket. The run is that of the answer, `src/main/slack/replyCall.ts` (`note()`, `learnSelf()`), its answer is read by `readNoteAnswer()` and `selfIn()` in `src/main/slack/replyAnswer.ts`. `src/main/watcher/ownNotes.ts` (`withOwnNotes()`): what a check finds of it later.
- **Jira:** `src/main/jira/newIssues.ts` (`createNewIssues()`), the service. `src/main/jira/issueWays.ts`: both ways to Jira, the token (`tokenWay()`) and the connector (`createConnectorWay()`). `src/main/jira/issueForm.ts`: what Jira wants, read from its answers. `src/main/jira/issueAnswer.ts` (`readIssueAnswer()`): what counts as made. `src/main/jira/issueStore.ts`: what is kept for a day in `new-issue.json`. `src/main/jira/newIssue.ts`: which issue it may be (`heldBack()`, `newOnes()`, `knownKeys()`), and the ticket as that issue (`asIssue()`). `src/main/jira/applySync.ts` (`takeNewIssue()`): the write.
- **For a ticket that is there:** `src/main/jira/issueFor.ts` (`createIssueFor()`): the same service, then the desk that joins. `src/shared/issueFor.ts`: for which ticket it is offered (`canHaveIssue()`), who leads and in which words (`leadsOn()`, `becomesWords()`), what was asked for it before (`askedFor()`), and the description with the link, and the message in quotes.
- **Window:** `src/renderer/src/tickets/NewTicketDialog.tsx`, `src/renderer/src/tickets/JiraFields.tsx`, `src/renderer/src/tickets/OptionPicker.tsx`; `src/renderer/src/tickets/newTicketStore.ts` has what stands in it (`createTicketForm()`: one for "New ticket", and one for each ticket that gets an issue); `src/renderer/src/dashboard/MadeNote.tsx` (`useMadeLines()`) says under the ticket's header what became of it.
- **Window, for a ticket that is there:** `src/renderer/src/tickets/JiraFirst.tsx`: the tick in the Start dialog (`StartForm()`), and what stands below it (`useJiraPart()`). `src/renderer/src/tickets/jiraFlow.ts`: the press (`createFor()`, `lookFor()`), and which dialog stands in the app itself. `src/renderer/src/tickets/JiraFirstDialogs.tsx`: those dialogs, and the button on the page. `src/renderer/src/tickets/ThreadKeys.tsx`: the keys that the thread names (`threadKeys()` in `src/shared/sameWork.ts`).

## How it works

**Slack, to myself.**

1. When Slack is picked, one run asks the connector for the user's own profile (`prepareNote`). It sends nothing, tells the user's id, and shows whether the connector can send: so the button says the right thing before anybody presses it. Picked again within a day it starts no run (`self` in `watcher-state.json`).
2. The click makes the ticket, with an open `note`, in To do unless the tick is taken out. The window does not hear of it before that is over (`isMaking()`). Then his id is read once more, in a run of its own, as he can have signed in to the connector as somebody else. Then one call goes to that id, with the title and below it the description (`noteText()`).
3. The answer has to name one draft, or one new message, in one conversation with one person (`is_dm`), and later the same conversation as before. Then the mark is no longer open. Not sent, and not by Slack's own word (the connector did not load, can send after all, the model was refused): the ticket goes again and the dialog keeps everything, as the next press would make a second one. So it is for Jira too. Not taken by Slack (`isRefused`): the mark says why (`failed`), and the ticket stays. Anything else: it stays open, and the page asks the user to look.

**Jira.**

1. The projects are those of the user's own Jira tickets. When Jira is picked, the types of the project, the fields of the type and the user's account id are read, each in a run of its own, or with the token by the app. No sub-tasks and no epics.
2. Asked for is each field that Jira wants, if it is one option, several, a priority, text, a number or a date. The reporter is left to Jira. When it wants another kind, the dialog names it and has "Open in Jira" instead of its button.
3. The click carries the values and when the fields were read (`readAt`). Main builds the call from what it has kept itself, and refuses when that is not the same, or when the list of types that it read last does not have this one by this name. "Read again" drops what was kept before it reads, so a read that fails leaves nothing to go by.
4. The ticket is saved with an open `jiraNew`, which has the keys of that project that the app knows already (`others`). The window does not hear of it while the call is on its way (`isMaking()`).
5. One call creates the issue, assigned to the user. What comes back:

| Jira says | What becomes of the ticket |
| --- | --- |
| one new key of that project, in a field named `key` | it is that issue (`takeNewIssue()`), as if a check had brought it |
| that it did not take it, or no call was made. When only the connector's hint says so, the app looks in Jira first, as an issue can be there though its sprint failed | it is taken away (`remove()` of the store), and the dialog keeps everything |
| anything else, or nothing | the app looks in Jira: made by the user in this project, with the very same title. If there is one alone, made at the click or later, it is taken. Otherwise the ticket is shown, and asks |

6. After a refusal by hint alone Jira's search may have been too slow. For ten minutes, also over a restart (`Doubt` in `issueStore.ts`), the app looks once more before it makes one with that title in that project, for one made since the first press (`lookFirst()`). It says so in the dialog. One that is there is asked about, and if the app cannot look nothing is made.
7. At the start of the app each open one is looked for again, three times at most over all starts (`lookOpen()`).

**In a folder.** Opened from the heading of a folder, the dialog holds that folder, and the ticket is put there once it is made, whichever way made it ([folders.md](folders.md)). Jira hears nothing of it.

**An issue for a ticket that is there** (`IssueFor`). One press does two things, one after the other, and each can fail alone.

1. Main refuses before anything goes out when an issue is in the row of that ticket by now, when an earlier one may be there (`waits`), or when one that was made for it is there and not joined (`made`).
2. The issue is made as any other. The open mark stands on the new ticket, never on the one that it is made for (`for` in `NewIssueMark`): so that one can be started while Jira is in doubt.
3. Once it is there, the desk that joins gets both, with the lead that the dialog has named: the issue, or the ticket that has a session or a folder already. When another one would lead by now nothing is joined, and the answer says both: the issue is there (`ok`), and why it is not joined (`joined`).
4. "Look again" in that dialog looks as above, and joins what it finds, as the press has asked for that.
5. The issue keeps the id of that ticket (`madeFor`). Found later in any other way, by a list, at the next start or on the page of the ticket that waits, it is joined by nobody: the app asks ([matches.md](matches.md)).

**The tick "Create a Jira ticket first"** stands in the Start dialog of a ticket from Slack or Teams, or made here (`canHaveIssue()`), and only for somebody who has tickets from Jira. It is never set by itself, and not remembered.

- Only with the tick anything is read. The project shown first is the one with the most tickets, whatever was chosen last. The title begins empty, always, as others can read it. The description has the link to the message, and the words of others go in by a press alone, each line marked as quoted.
- What else the Start dialog has is one line then, and "Change" opens it. The repository is that of the project's key until the user picks one.
- With the first press the dialog moves from the page into the app itself (`openJiraFlow()`): the page goes with its row once the two are joined. After it, it is the Start dialog of the one that leads. Closed in between, a note in the window says what came of it.
- After no answer it says so, with "Look again" and "Start without it". What it says is read from the tickets and not from the dialog (`askedFor()`), so it says the same when it is opened again, also after another start of the app: below the tick first (`beforeWords()`), which is not set by itself then either.
- What was typed stays with its ticket until the issue is there or the app is closed.
- **"Create a Jira ticket"** in the header of the page, beside "Join with …", and in the menu of the row makes the issue alone, also while Claude works in the ticket. That one leads then, its branch keeps its name, and Claude hears of the key as of every joined ticket.
- A window of its own has neither: what makes one row of two is for the app to show.
- The row stands where its lead does, so with a new issue in the lead it leaves the folder of the list that the ticket was in ([folders.md](folders.md)), and nothing says so before.
- With "Look for tickets about the same work" off nobody asks about an issue that is found later: the dialog of the ticket alone says that it is not joined.

**Below the tick, while it is out** (not after an earlier press that waits or is not joined), the Start dialog has two more things. Neither sets the tick.

- In a repo whose form holds a Jira key, one sentence of it: "7 in 10 branches here begin with the Jira key." (`keyHint()`, [branch-names.md](branch-names.md)). Not by the form of other repos, and not where the line below the branch's field says the same.
- **Keys that the messages of the ticket name,** of the projects of the user's Jira tickets alone, the newest first, three at most, each with "Use SHOP-198". A thread often names another ticket, so nothing is taken without that press. Text of others: a key goes by its pattern alone.
  - The app has the ticket and it is not done: the two are joined ([joined.md](joined.md)), and the line beside the button says before what "Join with …" would: who leads, a folder that goes out of sight, a row that changes its folder in the list. Where Claude has worked in one, the press opens that dialog with the ticket chosen, and joins nothing. After the join it is the Start dialog of the lead, or its page when Claude has worked in it.
  - It is done, or the app does not have it: only a new branch takes the key, in the team's form (`branchNameWithKey()`), a second press gives the suggestion back, and the line says that the two are not joined. The search in all of Jira could find such an issue, but that takes a run and a second step, so this press does not start one.

## What must stay true

- **Only a press on that button, or its key in the dialog, sends anything.** Enter in a field creates only here. A window that came to the front by itself sends nothing for a second, and takes no word on an issue in doubt ([windows.md](windows.md)). A press within half a second after the button, the project or the type changed does nothing. `tests/newTicketCallers.test.ts` looks for other callers in the source; `tests/renderer/newTicket.test.tsx`, "what goes out, and by which press".
- **What goes out is what stood on the screen.** In the window one value (`shown` of `jiraNow()`) says which fields are drawn and what the request is made of: it is there only once the types are read, this one among them, and its fields too. `tests/renderer/newTicket.test.tsx`, "nothing goes out before"; the same for main, with the account, in `tests/main/newIssues.test.ts`. One place evens the text out (`evenText()`, `contentOf()`), and the guard lets exactly that call through, once. `tests/main/newIssueRun.test.ts`, `tests/main/slackReply.test.ts`, "a note to oneself".
- **Tools that write are never in a list of allowed tools,** and here those that read are not either: only the guard allows a call. So where hooks are off nothing is read or made. A run that reads has `createJiraIssue` under an `ask` rule, and no other connector's tool of that name can run. The same tests.
- **"Start" never follows "Create in Jira" by the same press,** though it stands at the same place: for half a second after the dialog has changed no button of it does anything, and the new dialog has the keyboard itself, no button. With the tick, Enter in a field neither starts nor creates. `tests/renderer/jiraFirst.test.tsx`, "the two presses".
- **Never twice.** The ticket comes before the call, one goes at a time, and nothing is created again by itself. While one is in doubt another with the same title in that project is refused. `tests/main/newIssues.test.ts`, "without an answer", "after a refusal that only a hint tells of".
- **One issue for one ticket.** While one waits, or is there without being joined, no press makes another one for that ticket. Two that the user has separated count as that too, until the issue is done. `tests/main/issueFor.test.ts`, with days by chance: a start of the app, a session or a folder in between, answers that come late.
- **An issue from before the click is never taken by the app.** One that it knew is out of the question; one that it did not, up to two minutes older as the clocks differ, the user is asked about. `tests/main/newIssues.test.ts`, "an issue that was there before the click".
- **One ticket for one issue.** A list that brings an unknown issue of that project with these words, not older than the click, makes no ticket of it (`holdBack` in `src/main/jira/applySync.ts`): it is noted on the ticket that waits (`maybe`), and the user or the app's own look says whether it is it. That goes on for one day after he said that it is not there (`saidAt`); then an issue with that title is one like any other. One that no ticket can ask about gets its own. If a list brought it under another title, the waiting ticket goes into that one. `tests/main/newIssues.test.ts`, "a check meanwhile".
- **Nothing begins in a ticket in doubt:** Start is refused until it is settled, as it may still go into another one. `tests/main/ipc.test.ts`.
- **A refusal leaves no ticket.** Only here is a ticket ever taken away: `remove()` does it while the ticket is as it was made and its folder has no other file. An error that names a new key of the project is never a refusal. `tests/main/newIssues.test.ts`, `tests/main/issueForm.test.ts`.
- **The note goes to nobody else.** The id is the connector's own word at the beginning of the profile, read before each note, never that from a search or a name. If it cannot be read nothing goes. `tests/main/slackReply.test.ts`, "a note to oneself".
- **A check makes no second ticket of a note.** In the user's conversation with himself all messages are his own, whatever the model says. Before that conversation is known the words of the note tell, for ten minutes after the click, and only of a message whose author has another one in that report that is marked as the user's. `tests/main/notes.test.ts`, "a check that finds the note later".
- **Words alone never make a message the user's own:** a colleague can write the very same ones, and his must get its ticket. Rather a second ticket for a note than that. `tests/main/notes.test.ts`, "somebody else".
- **Nothing typed is lost when the app is closed:** the dialog goes with it, so a ticket whose issue or note was on its way then is never taken away. Its page says that nothing went there (`failed`), or that it may have. `tests/main/newIssues.test.ts`, "the app is closed while"; `tests/main/notes.test.ts`.
- **Nothing typed is lost to a refusal,** also when the dialog was closed meanwhile: the window says so, and it opens with everything in it. Opened again while the ticket is on its way, that dialog ends as the first one would have. Slack that could not be asked just now stays a choice, as the press asks again. `tests/renderer/newTicket.test.tsx`, "what comes of it", "where".

## Traps

- **What the connector answers to an issue that was made was never seen.** If it has no `key`, each new issue costs one more run, the look, and is found by that.
- **Measured on 26 December 2026** with the app's own code, the real Claude Code 2.1.358 (`haiku`) and stand-in servers: the types in 5 s; a form with 225 components and 60 versions in 4.6 s, whole; one `createJiraIssue` with several options, one, a priority, a number, a text and a description with code, quotes and right-to-left words in 5.2 s, exactly as filled in; a note to oneself in 8 s with its two calls.
- **The real `atlassianUserInfo` answers `{"data":{"accountId":"712020:…"}}`,** and that is read. Without a field `account_id` or `accountId` there is no form, and it says so.
- **A long list:** Claude Code leaves an answer of over 50,000 characters in a file, and one of over 25,000 tokens unless `MAX_MCP_OUTPUT_TOKENS` says more, which this runner sets (its page on MCP, 26 December 2026). The app then says that the list is not whole. One real field had over 200 options in 15,000 characters. The run ends with the answer, so no model reads it.
- **`total` counts fields that are not in the answer.** Only the size of a page says whether there is another one.
- **The type and a priority go by their names,** as the tool wants them; the token takes ids. Such a name is other people's text in the prompt, on one line of the call.
- **The description is Markdown to the connector,** and plain paragraphs with the token. Through Claude Code 4,000 characters are the most, as nobody tried how a model copies longer ones.
- **The id of such a Jira ticket is not its key,** as with any that was made by hand first.
- **A new issue has no status** until a list or its chip reads it, but with the token. For ten minutes a list without it does not say "Not in your open Jira list" (`jiraChange` with nothing in `from`).
- **The description of the ticket is said to be "written by others"** once it is a Jira ticket, though the user wrote it.
- **Slack keeps one draft for each conversation,** so a second note is refused while the first waits there.
- **Where the send tool is there,** its answer was never seen and hardly says that the conversation is his own: the first note then says that it may be in Slack.

## How to check it

- `npx vitest run --project node tests/main/issueFor.test.ts tests/shared/issueFor.test.ts`
- `npx vitest run --project node tests/newTicketCallers.test.ts tests/main/notes.test.ts tests/main/newIssues.test.ts tests/main/issueForm.test.ts tests/main/issueWays.test.ts`
- `npx vitest run --project node-spawn tests/main/newIssueRun.test.ts`, and the same with `tests/main/slackReply.test.ts`: real processes with a stand-in for Claude Code.
- `npx vitest run --project renderer tests/renderer/newTicket.test.tsx tests/renderer/jiraFirst.test.tsx` (the keys of a thread too; `threadKeys()` itself in `tests/shared/sameWork.test.ts`)
- In the preview a title with "fails" is refused, one with "lost" gets no answer, and one with "lost" and "two" may be two issues. For a ticket that is there the second "Look again" finds what was lost. A "Story" wants something that the app cannot fill in.
- No test here shows how the real Claude Code, Slack and Jira behave; what was measured by hand stands under Traps.
