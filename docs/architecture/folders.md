# Folders

## What it does

The second way to look at the sidebar's list: not who has to act, but what belongs together. Each Jira epic is a folder by itself, and the user makes folders of their own, for a ticket or for a whole conversation of Slack or Teams. Each folder has a page, which says in one minute how it stands there.

## Files

- `src/shared/folders.ts`: in which folder a ticket stands (`whereTicketsStand()`), and what a folder's name may be. Joined tickets have no place, but what they say of Jira's parents counts ([joined.md](joined.md)). Pure. The list asks it, and so does whatever else shows a folder.
- `src/main/folders/folderDesk.ts`: the user's folders in `folders.json`. `src/main/folders/foldersIpc.ts`: the window's calls, and what a ticket is moved into.
- `src/renderer/src/tickets/moveTicket.ts`: the window's side of these calls. The folders are in the store (`ownFolders`).
- `src/renderer/src/tickets/folders.ts`: the list made of that: the folders in their order, their rows, what stays in sight, what a heading counts. Pure.
- `src/renderer/src/tickets/FolderSection.tsx`: a folder as it is drawn, the line on top, and `useOpenFolder()`. `src/renderer/src/tickets/FoldersOffer.tsx`: the line that offers the folders.
- `src/renderer/src/tickets/MoveToFolder.tsx`: the dialog "Move to folder". `src/renderer/src/tickets/moveOptions.ts`: what it offers, and what comes first. Pure.
- `src/renderer/src/tickets/FolderMenu.tsx`: the menu of a heading, and the dialog for another name. `src/renderer/src/tickets/FolderNews.tsx`: the lines over the list, about a folder that was deleted and about what did not go.
- `src/renderer/src/tickets/dragRow.ts`: what a dragged row carries, for the headings here and for the page (`src/renderer/src/tickets/DropBeside.tsx`), and which heading is lit.
- `src/renderer/src/tickets/useLead.ts`: brings a row or a heading in sight and gives it the keyboard, once it is drawn where it stands then.
- `src/renderer/src/tickets/pageTickets.ts`: what stands on the page of a folder, in which order, and the line on top (`membersOf()`, `pageOf()`, `pageWords()`, `saidLast()`). Pure, and made of the list's own answer.
- `src/renderer/src/tickets/FolderPage.tsx`: the page. `src/renderer/src/tickets/folderPlace.ts`: the ways there and back (`openFolderPage()`, `leaveFolderPage()`, `openFromPage()`). `src/renderer/src/tickets/pageStops.ts`: its lists by keyboard.
- `src/shared/epicTasks.ts`: where an epic is in Jira (`epicUrl()`), and what the window gets of the tasks under it. `src/renderer/src/tickets/EpicTasks.tsx`, `src/renderer/src/tickets/epicStore.ts`: "Everybody's tasks" on the page. Main's half is in [search.md](search.md).
- `src/renderer/src/tickets/TicketList.tsx`: the list around them ([sidebar-and-notices.md](sidebar-and-notices.md)).

## How it works

**Where a ticket stands.** Three answers, the first one counts:

1. The user's choice for this ticket (`inFolder`): the id of a folder of their own, or the key of an epic.
2. The folder that its conversation belongs to. Only its own thread says that, never one that is attached to it.
3. Jira's parents: up from parent to parent as far as the user's own tickets lead. The first issue that is none of them, or has nothing above it, is the folder. A ring of parents has its first key as the folder.

- Each ticket is asked for by itself. A task that is moved by hand goes alone, and its subtasks stay with their epic; in the same folder they stand under it.
- An epic can be chosen as long as it is a ticket of the user's own, or one of their tickets names it. A choice for a folder that is gone counts as none, and stays noted: with the folder it is there again.
- A task without an epic is a folder for its subtasks. Once it gets an epic, what was put into it goes along (`above`).

**The user's folders** stand in `folders.json` beside the tickets, and main alone writes them. Each has an id, a name of 1 to 60 characters that is there once, the time of its making, and the conversations that belong to it. Which tickets are in it, it does not know: a ticket says that itself. So deleting one is one write and changes no ticket, and `putBack()` brings it back whole under its id, for as long as the app runs. Of two tickets that become one a folder that is gone does not stand before one that is there (`isThere()`). An epic is there by the same rule as above, so the desk reads the tickets for it, and only when both were put somewhere. What cannot be read counts as there.

**Moving** (`folders.put`; `move` is the word for a status in Jira, and `tests/moveCallers.test.ts` counts who says it) names the ticket, where it goes, and whether all of its conversation goes. Which conversation that is main looks up in the ticket's file. A conversation goes only into a folder of the user's own, and belongs to one at most; then the ticket has no choice of its own any more and follows it. Taken out, the conversation goes alone: every choice made by hand stays, also that of the ticket it was asked on. The folder is written first, the ticket second, in turn with reports and merges. What is not in turn, such as "Done" or a session, can change the ticket in between: the answer has it as it is after the writes, or the window would put an old one in the place of a newer.

**"Move to folder"** (`moveOptions()`) offers the user's own folders by name, then the epics, then a new one with what was typed. The very name goes first, and where the ticket stands already comes after the others, as Enter takes the first. "Take out of …" is last: for a ticket that the user has moved, else for a conversation that has a folder. What would leave the ticket where it is is not offered: an epic itself, or a way out to the same folder. With the tick for the whole conversation there are no epics. The mark stays on its entry while a sync changes the list (`whatIs()`). When that entry goes the first is marked, and the next Enter only says so. After the move `showRow()` opens what the row would be folded away in, and `useLead()` gives it the keyboard. Whoever makes their first folder is taken to the list in folders.

**A heading's menu** has "Open its page", "New ticket", and for a folder of the user's own "Rename" and "Delete folder". It opens with a right click, or with the key for menus, also Shift+F10 (`menuKey()`), and so does that of a row. After a deletion the line over the list has the way back until it is put away, another folder is deleted, or the window closes. What fails meanwhile, a drop, a deletion or the way back itself, stands in a second line below it (`folderNews` in `src/renderer/src/tickets/moveTicket.ts`). "New ticket" from there keeps the folder in what the dialog holds (`src/renderer/src/tickets/newTicketStore.ts`), and the ticket is moved once it is made, whichever of the four ways made it. A move that fails then loses no ticket, and the window says it.

**A row that is dragged** goes into the folder of the heading that it is dropped on, and stays a drag into the page elsewhere. It may be copied or moved: the page takes it as a copy, a heading as a move. A heading takes only a row of this window that is not in its folder already. A closed folder stays closed.

**The list in folders** (`listView` in the store, kept in the window's storage; below 900 px there are none):

- It goes by all tickets and not by those that a filter shows. What has no folder stands below, in the groups. So does an epic with nothing but done tickets.
- A folder of the user's own stays: empty it stands where the time of its making has its place, and with only done tickets it keeps them. A filter that hides all of its tickets hides it too, but not an empty one.
- A closed folder draws the rows of `staysInSight()`: Claude asks, or `isWaiting()`. The others are counted (`countWords()`), "Your turn" too, and their news goes to the heading.
- Which folders are open is kept until the app is closed (`openFolders`). All begin closed.
- By status a line offers them once two open tickets of the list share an epic, or one is in a folder of the user's own (`sharedEpics()`). Any choice of a view ends it for good (`isViewChosen`), and its cross is one: "by status". It waits while the question about Slack or the meetings stands there, and until main has said whether there is one.
- The line on top (`NeedsLine()`) counts what asks and what waits, in this list, and leads there. It takes the place of the small number at "Waiting on your reply".

**The page of a folder** opens by the small button on its heading, by ⌘Enter there, or from the menu, and none of these folds the heading.

- **It is a view of the window** (`view` is `folder`, and `folderPage` says whose), as Settings is, and is kept nowhere else. So every way to a ticket leads away from it, and nothing of the tickets behind it is written: which one is at hand, the columns, the fold, the face in Flip. Escape, the cross and "Tickets" in the rail lead back; while tickets are marked the first Escape takes the marks back. An Escape in a terminal, a field, a menu, a dialog or the tour is for that. A ticket that is made from "New ticket" there opens.
- **Around it:** columns step aside, as for Settings, and wait. In Dashboard first and Side by side the terminal of the ticket at hand stays where it is, also folded, and then its bar names the ticket. In Flip the page has the place, and after it the face is the one from before. A ticket in a window of its own has a line that says so, and cannot be opened beside others. With a hidden sidebar the page has all of the width, and one that lies over the page goes. Below 900 px there are no headings, so no way to a page; one that is open when the window gets narrow stays, without "Open beside each other".
- **The line on top** counts each ticket once: who asks, else where somebody waits, else the user's turn, else at work, else open. A filter of the list says nothing on the page.
- **A row** says what goes on, the key, or who wrote it, the first sentence of what the summary says was changed, the tests, and the age that its row in the list has. What there is nothing of leaves no gap. The key of the epic stands on top, and its own ticket is "the epic itself".
- **The ring of the tests** asks nobody to look at the code (`useTestingAtRest()`), as that runs git. So it is red where a run failed, and never green; where only a look could tell, it says that the ticket's page does (`restLine()`).
- **"Open beside each other"** first lets the user mark rows, then opens as many as fit, in the order of the page (`openTogether()`). `together()` in the store says before the press which ones that are, and which tickets lose their place: every one that is kept, also those that wait for a wider window, behind the watcher or behind a ticket in its own window (`tests/renderer/columns.test.ts`, random worlds). Nobody has chosen a terminal by it, so the keyboard rests on the first column. After ⌥Enter or ⌥click on a row it is on the row of that ticket in the list, or on its column (`besideFromPage()`).
- **"Everybody's tasks"** stands below, for an epic alone. Its button says what a press takes, and the press sends that along. `lookAtEpic()` only reads what main has in memory and how Jira could be asked, and starts no program, when the page opens, when a check, a search or a question begins or ends, and when a token or a setting is saved. A question outlasts the page, and what was found before stays when a new one fails. A row opens the user's own ticket, also one without an address or that went into another, or else the issue in Jira. Only what is right under the epic is asked for (`parent = KEY`), so a subtask of the user's own stands above and not here. Done ones are folded. The page of a story with subtasks is that of an epic, here too.
- A folder that is deleted while its page is open leaves a line that says so, and is there again with "Undo". An epic with only done tickets is no folder in the list any more, and its open page stays.

## What must stay true

- **The page and the list never disagree** about who is in a folder and who needs the user: both ask `inFolders()`. `tests/renderer/folderWorlds.test.ts` compares them in 2,000 random worlds, also under a filter.
- **Without a press the page runs no git, starts no Claude and asks nobody.** `tests/renderer/folderPage.test.tsx`, "sixty tickets", notes every call. Jira is asked by `askForTasks()` alone, which one button calls (`tests/searchCallers.test.ts`), and a held key or a double click asks once (`tests/renderer/epicTasks.test.tsx`).
- **What stood there before the page is there after it as it was,** with the same terminals, and a session hears of one new size there and one back at most. `tests/renderer/folderPage.test.tsx`, "the way back"; `tests/renderer/columns.test.ts`, "the page of a folder".
- **No session takes the keyboard from the page** when it comes up. `tests/renderer/folderPage.test.tsx`
- **Each ticket stands once in each view,** whatever names what as its parent and whatever was put where. `tests/shared/folders.test.ts`, `tests/renderer/folders.test.ts`
- **A ticket that needs the user is never hidden in a closed folder,** also one in To do or with a session. `tests/renderer/folders.test.ts`, `tests/renderer/noticesSimulation.test.tsx`
- **Only the user sets the folder of a ticket and takes it off.** No check, sync, done mark or split changes it. Of two tickets that become one the choice of the one that stays counts, else that of the other (`withFolderOf()`). `tests/main/folderPaths.test.ts` has one test for each path.
- **`folders.json` is never replaced while it cannot be read,** and what this version does not know in it stays: fields, conversations, whole folders. `tests/main/folderDesk.test.ts`
- **A value of `inFolder` that this version does not know stays in the file, in whatever form, and counts as no choice** (`choiceOf()`). `tests/main/folderPaths.test.ts`, `tests/shared/folders.test.ts`
- **After a move the row is in sight and has the keyboard,** also in a folder or a group that was closed. `tests/renderer/ownFolders.test.tsx`
- **After a deletion the keyboard is on "Undo",** unless the user has gone on elsewhere, and after that on the heading that is back. `tests/renderer/ownFolders.test.tsx`
- **The way back from a deletion stays while other things fail.** `tests/renderer/ownFolders.test.tsx`
- **The two places for a dragged row do not get in each other's way:** the one over the page goes with every drop, and at the latest with the next move of the pointer. `tests/renderer/ownFolders.test.tsx`, `tests/renderer/splitView.test.tsx`
- **A drag that ends in any way leaves no heading lit:** `putOut()` alone clears it, for a drop, Escape, a row that is another element by then, and a window that loses the drag. `tests/renderer/ownFolders.test.tsx`
- **What the user opens is not hidden in a folder,** nor what stands beside it, nor does it go out of sight later, unless they closed the folder over it. `tests/renderer/folderList.test.tsx`
- **The line that offers the folders moves no row under the pointer:** it comes only while that is not over the rows, and when it goes while that is on it or on them, a press on the rows does not count for half a second. It never takes the keyboard. `tests/renderer/foldersOffer.test.tsx`
- **The title of an epic and the name of a conversation are text of others:** shown as text, and in no prompt. `tests/renderer/folderList.test.tsx`, `tests/main/jiraParent.test.ts`

## Traps

- **The field is `inFolder` and not `folder`.** Versions from before it tell the answer to a Start by `folder`: a ticket with that field would be taken for one whose worktree is gone.
- `FolderPage.tsx` and a file `folderPage.ts` beside it would be one and the same import on a Mac's disk. So the rules of the page are in `pageTickets.ts`.
- `standingOf()` works the places out once for each state of the tickets and of the user's folders. Whoever asks with other folders than the store has gets another answer.
- `scrollIntoView` gives a promise in today's Chrome and nothing in jsdom. An effect that hands it on to React takes the whole window down: write such effects in braces.
- A row that was dropped into a folder is another element at once. The browser tells `dragend` to the old one, so the window never hears of it: who has to know listens on the row itself (`carryTicket()`). With Escape it is the other way round: the heading hears no `dragleave`, and only the window that it is over. Neither can be seen in jsdom.
- Main tells of a change of the folders before it answers the call that made it. So the list is drawn once between the two.
- The app gives a ticket from Slack its key. It can look like that of an epic, and is none.
- `choices` in the store goes up with each `select()`, also of the ticket that is open already. Without it a second click on a banner would find its folder closed.

## How to check it

- `npx vitest run --project node tests/shared/folders.test.ts tests/main/folderPaths.test.ts tests/main/folderDesk.test.ts`
- `npx vitest run --project renderer tests/renderer/folders.test.ts tests/renderer/folderList.test.tsx tests/renderer/foldersOffer.test.tsx tests/renderer/moveOptions.test.ts tests/renderer/ownFolders.test.tsx tests/renderer/pageTickets.test.ts tests/renderer/folderPage.test.tsx tests/renderer/folderPageLife.test.tsx tests/renderer/epicTasks.test.tsx tests/renderer/folderWorlds.test.ts`
- In the preview `?folderpage=12` opens the page of an epic with twelve tickets in every state; `1` and `60` are worth a look too. With `&tasks=60` Jira was asked already, and with `&tasks=fails` it cannot be.
- In the preview `?folders=1` has folders with 30 threads, with nothing and with a name of 60 letters.
- With 500 tickets, 200 of them in one folder: the preview with `?epic=200`. On 25 Dec 2026 opening that folder took about 40 ms of work in the development build, and a notice or a key in the search no longer than in the groups.
