# Sidebar and notices

## What it does

The sidebar lists every ticket in groups, by who has to act, or in folders, which have a page of their own ([folders.md](folders.md)). When something happens, the ticket glows once where it stands and keeps a dot until you have looked at it. Banners of the Mac come only while you are away. Notes at the window's corner say what is about the app and not about one ticket.

## Files

- `src/renderer/src/tickets/searchTickets.ts`: which group a ticket is in, the order, the filters. The search in it has a page of its own ([search.md](search.md)).
- `src/renderer/src/tickets/headingOf.ts`: under which heading a ticket stands now, in the view that is drawn.
- `src/renderer/src/tickets/sourceFilter.ts`: which tickets a pill shows (`isFrom()`), and which pills there are (`sourcesShown()`): an app has one once the app has read it and may read it, or while an open ticket of it is there; "Manual" with the first ticket of one's own. With one source alone there is no row of pills (`pillsOf()`), and the note on Jira's sync stands without it. The filter goes with its pill.
- `src/renderer/src/tickets/TicketList.tsx`: the list in the sidebar: tiles, pills, groups with their headings. The switch of the two views has words where its line is 240 px wide, from 204 px on only "Folders", else icons (`src/renderer/src/styles/folders.css`). How the sidebar is hidden: [sidebar-hidden.md](sidebar-hidden.md).
- `src/renderer/src/tickets/TicketRow.tsx`: one row: status, bubble, who and what, dot, age, its two buttons.
- `src/renderer/src/tickets/TicketCard.tsx`: the card beside the list with the whole message or description of a row. `cardMessages()` in `src/shared/slackConversation.ts` says which messages.
- `src/renderer/src/tickets/RowMenu.tsx`: the menu of a right click: "Open" and "Open beside", and "Leave out messages from…" (`leaveOut.ts`) for a direct message in Slack in which one author alone has written beside the user (`chatToLeaveOut()`). More on columns in [window.md](window.md).
- `src/renderer/src/tickets/useRowStop.ts`, `src/renderer/src/util/useKeptFocus.ts`: the keyboard in the list, and its place when a row changes group.
- `src/renderer/src/tickets/TicketActions.tsx`: Start, To do, "Mark done" and "Reopen" in the header.
- `src/renderer/src/tickets/Dialog.tsx`: every dialog but the tour. It reports itself as open.
- `src/renderer/src/notices/noticeStore.ts`: what has a dot, what glows and since when, what waits to be shown, what is spoken.
- `src/renderer/src/notices/useGlow.ts`: where a glow and a dot can be seen: row, heading, "Tickets", or a part of the open ticket. `src/renderer/src/styles/notices.css`: the ring itself.
- `src/main/alerts/alertService.ts`, `src/shared/alerts.ts`: what is worth telling, in which words, and when a banner comes.
- `src/renderer/src/App.tsx`, `src/renderer/src/shell/Toast.tsx`, `noteList.ts`, `FileNote.tsx`, `mergeNote.ts`: the notes, and the order of the first screens.
- `src/renderer/src/watcher/slackQuestion.ts`: when the question about Slack asks by itself.

## How it works

**Groups.** `groupOf()` decides, in this order: done; then what the session does (needs you, working, your turn); without a session To do if you put it there, "Waiting on your reply" if a thread waits (`isWaiting()`), "To your Slack groups" if only a group of the user's was tagged (`isToGroup()`, page [tickets-and-slack.md](tickets-and-slack.md); it goes by the time too, so `groupOf()` takes `now`), "Other mentions" for Slack without a wait, else "Not running". "Other mentions" and "Done" fold. Rows go by the time at the source (`rowTime()`), not by the last change.

**Signs on a row.**

| Sign | Means |
| --- | --- |
| status dot | what Claude does, in shape and colour |
| filled bubble | a thread of the ticket waits on you, its own or an attached one: round for Slack, square for Teams, round for both |
| hollow bubble | there is a thread, and none waits |
| filled bookmark | it is in To do |
| round dot beside the age | news you have not looked at; in the "needs you" colour while Claude asks. A new message to a Slack group gives a row this dot and nothing else ([slack-groups.md](slack-groups.md)) |
| "+2" | two more tickets are joined to it, and a press shows them ([joined.md](joined.md)) |
| two windows | its live terminal is in a window of its own ([windows.md](windows.md)) |
| two people | a Slack group of the user's was tagged in its thread. In "To your Slack groups" its name stands below the text instead |
| two sheets | another ticket at work changes a file of this one ([same-file.md](same-file.md)) |
| "14 (bubble) 1" on a heading | 14 rows here, 1 more waits in a ticket that has a session and so stands elsewhere |

**The card of a row.** It comes when the pointer has been on a row for half a second (`REST_MS`), or with → from the keyboard, which goes into it; ← and Esc go back to the row. It shows each Slack message that waits or is in To do, else the one that the ticket is about, and of any other ticket the title, the status and the description. It goes a moment (`GRACE_MS`) after the pointer has left both, with Esc, a press anywhere else, a scroll of the list, and a dialog. There is none below 900 px and none for a finger.

**A notice.**

1. Main sees a change (`alertFor()`) or a Slack message that asks (`onSlackAsk()`), and tells the window at once, with the ticket, the kind and the thread. No text of a message goes along.
2. If the app is not in front, or nobody can see the window that shows the ticket (`isShown()`), main also shows a banner. Banners are bundled: Claude's within 5 seconds, Slack's within 60.
3. `receive()` sets the dot. If nobody can see the window, or a dialog covers the open ticket, the glow is held.
4. `show()` lets it glow and says it to a screen reader. More than three tickets of one kind are a crowd: their headings glow, and one line is spoken ("5 tickets need attention").
5. `useGlow()` finds the place. A row that cannot be seen hands its glow to its heading, and that to "Tickets" (`handOver()`).
6. `markSeen()` takes the dot off when the ticket is opened, and `seenElsewhere()` when it was looked at in its own window, but not that of a Slack message. The place of a ticket that is out as a whole is no page: its dot stays.
7. With tickets beside each other all of them are on screen (`selectOnScreen()`): each glows in its column and not on its row. The dot goes only with the active one, and of another when the user goes into its column. Main knows nothing of columns: it tells everything, and of a ticket in the app's window a banner comes only while that one is out of sight or the app not in front.

**Done and Reopen.** `DoneButton()` is one button whose words change. "Reopen" calls `tickets.reopen`, and `reopened()` in `src/shared/todo.ts` opens the ticket as To do does, without the tag: what is not answered waits again.

**Notes.** One is shown, the others wait behind it in the order in which they came (`withNote()`). It goes by Dismiss or Esc, or by itself when the failed start that it tells of is solved, or Teams is read again after it had stopped, and then the next one comes. No clock takes one away. The same words twice in a row are one note. What main says about files comes after all of them, and then the days that were not read.

**First screens.** Welcome (no repo, no ticket), then the tour once there is one of them, then the question about Slack, and last the card that says what is new ([guide.md](guide.md)). Notes, also the one about merged tickets, wait until no dialog and no tour is open.

## What must stay true

- **A ticket that needs the user is never hidden in a closed folder,** also one in To do or with a session. (`tests/renderer/folders.test.ts`, `tests/renderer/noticesSimulation.test.tsx`, which plays each day in both views)
- **A filled bubble has one meaning, in every group.** Below 900 px most headings are not drawn, so the row alone has to say it. (`tests/renderer/TicketList.test.tsx`) **Where a ticket is from is said by a sign and by a colour,** never by the colour alone, and that colour is none that a status has: `sourceColors()` in `src/shared/theme.ts` finds it in each theme. (`tests/themeContrast.test.ts`, "where a ticket is from")
- **A tag of a group makes no banner, no sound, no glow and no number on the badge,** as main tells only of what waits. (`tests/main/groupTags.test.ts`)
- **A dot is never lost.** Leaving the open ticket within half a second brings it back (`takeBack()`), and a ticket that goes into another hands it on (`takeAlong()`). (`tests/renderer/notices.test.tsx`, `tests/renderer/noticesSimulation.test.tsx`)
- **A dot does not outlive its reason.** A ticket without a session that was answered or marked done loses its dot, what is held and its place in a crowd (`settled()`, `settle()`). It goes by the change: a ticket that never waited keeps its news, such as one from Jira that was opened again there. What a session did stays until it is looked at. (`tests/renderer/notices.test.tsx`)
- **A question of Claude never drowns.** It keeps the dot's colour, comes first after a pause, and crowds are counted for each kind alone. (`tests/renderer/notices.test.tsx`)
- **A glow plays once and to its end.** What comes meanwhile glows after it, so nothing blinks. (`tests/renderer/noticesSimulation.test.tsx`)
- **No note while a dialog or the tour is open, and none is lost.** A note once covered an answer and worked through the dialog, and a later one took the place of one that nobody had seen. At most 20 are kept: beyond that the oldest goes that is no error, but not the first, which may be on the screen. Errors all stay: a start that failed, a change that Jira refused, a list that could not be read. (`tests/renderer/notes.test.tsx`, `tests/renderer/noteList.test.ts`)
- **Esc closes a note only while the keyboard is in it.** In a terminal that key belongs to Claude. (`tests/renderer/notes.test.tsx`)
- **The question about Slack never comes over the welcome, the tour, a dialog or somebody's typing.** Its answer is a promise. (`tests/renderer/slackQuestion.test.tsx`, `tests/renderer/slackQuestionTyping.test.tsx`)
- **The rows are one stop for Tab, and there always is one.** The arrows, Home and End choose nothing. In folders the headings that fold are among the stops, with → and ←. (`tests/renderer/TicketList.test.tsx`)
- **A card that nobody opened costs nothing:** one set of listeners on the list, not one for each row, and none on the page. (`tests/renderer/ticketCard.test.tsx`)
- **The pointer's card never takes the keyboard,** and Esc for it still reaches a terminal or a text field that has the keyboard. One opened with → is left alone by the pointer. (`tests/renderer/ticketCard.test.tsx`)
- **The card's messages are entries of the conversation,** as main opens only links that stand there. (`tests/shared/slackConversation.test.ts`)
- **That a message was cut is said once on the card,** which is narrow, however many of its messages were. (`tests/renderer/ticketCard.test.tsx`)
- **The keyboard's focus is never dropped** by a row that moves or by "Mark done". (`tests/renderer/TicketList.test.tsx`, `tests/renderer/DashboardHeader.test.tsx`)
- **One state has one name.** Rows and header take it from `stateWords()`. (`tests/renderer/ticketHeader.test.tsx`)
- **Slack and Jira text is shown as text only,** and a notice carries at most who wrote and where. (`tests/main/alertService.test.ts`)
- **Colours are variables of the theme,** and only `transform` and `opacity` move, inside `prefers-reduced-motion: no-preference`. (`tests/themeContrast.test.ts`, `tests/motion.test.ts`)

## Traps

- The heading of a ticket is asked for in two places: `useHeadingNews()` knows which folders are open, `show()` in the notice store does not and takes the folder (`headingOf()`). A heading that is not drawn hands its glow to "Tickets".
- `change()` in the notice store merges with `setState`: deleting a key at the top level does nothing. Set it to null.
- Each glow ends by a timer that knows when it began (`endLater()`). Set a glow without one, and it stays for ever.
- A row that changes group is a new element. Its animation and the focus start over unless `--glow-delay` and `useKeptFocus()` carry them along.
- jsdom has no layout, no animation and no real `:focus-visible`. Where something glows, what is cut and where Tab goes has to be looked at in a browser.
- A locked screen gives the window no blur, and its unlock no focus. Main says whether anybody can see the app.
- The events behind a notice may still wait for the next frame: `flushEvents()` comes first, or the row glows in its old group.
- The tour is a dialog of its own kind (`src/renderer/src/onboarding/Tour.tsx`), so `useDialogOpen()` does not know of it. Whoever waits for dialogs asks for both.
- A dialog that opens takes the notes away, and with them the keyboard, if it was in one. So a dialog and the tour ask `openerNow()` where the focus goes back to, and not the page.
- What `App()` listens to draws the whole window again. The notes listen for dialogs by themselves (`Uncovered()`), or each dialog would cost two full draws.
- `DoneButton()` ignores the second click of a double click and an Enter that is held down, or the first press would be taken back. Any other key goes on, or a held Tab would stop there.
- The card listens to moves of the pointer and not to what comes under it: rows change places by themselves, and a card would come over the page while somebody types. After a press the row's card stays away until the pointer was elsewhere, or it would cover the page that the press has opened.
- A row's text has no tooltip where there is a card: the two would say the same side by side.
- Between the rows stand a few controls that are stops of their own: the count, the line that adds a to-do, the folding headings.
- After a merge or an answer a crowd is smaller. Without `crowdOf()` the next ticket in it would never be spoken.
- Main drops waiting Slack banners for a done ticket, not for an answered one.

## How to check it

- `npx vitest run --project renderer tests/renderer/notices.test.tsx tests/renderer/notes.test.tsx tests/renderer/TicketList.test.tsx`
- `SEEDS=250 npx vitest run --project renderer tests/renderer/noticesSimulation.test.tsx` plays random days: notices, answers, ticks, merges, dialogs, a window that goes away. Run it after every change in the notice store.
- In the browser preview, with real keys: dark, light and one more theme, at 1280 and at 420 px. Look at a glow in the list, on a folded group and on the open ticket, and at the first start with `?empty=1&tour=1&ask=1`.
