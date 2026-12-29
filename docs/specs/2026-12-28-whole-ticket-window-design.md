# A whole ticket in a window of its own

Status: asked for by the user on 28 December 2026 ("can we do whole ticket window popup as well just like we did the claude session"). His request is the go-ahead. What is decided below is the builder's side of it and can be corrected.

## What the user sees

One press takes a ticket out of the app into a window with everything of it: the header, all its tabs, and its live terminal below. It can stand on another screen while other tickets go on in the app.

```
 screen 1: the app                          screen 2: the ticket's own window
┌ Tickets ───┬─ SHOP-214 ─────────────┐   ┌ ●●● SHOP-214 Add retry   [terminal only][pin][back] ┐
│   SHOP-198 │                        │   │ Agents Plan Exploration Graph Changes Testing Why   │
│ ⧉ SHOP-214 │ ⧉ In its own window    │   │ (the open tab, as in the app)                       │
│   APP-57   │ [Show it] [Bring back] │   ├─────────────────────────────────────────────────────┤
│            │                        │   │ > the live terminal                                 │
└────────────┴────────────────────────┘   └─────────────────────────────────────────────────────┘
```

- **Out:** a button in the ticket's header that is always there, also before the ticket was started, and "Open the ticket in its own window" in the menu of a row and of a column.
- **Back:** the back button, "Bring it back" in the app, the red button or ⌘W. None of them stops anything.
- **From one to the other:** a small window with the terminal has "Show the whole ticket", and this one has "Terminal only". It is the same window; its size is remembered for each of the two.

## How: the small window grows

It is the window of today's small terminal (`src/main/windows/popouts.ts`) with a second face, and no fourth kind. So who holds the terminal, the three places, `popouts.json`, the restore after a restart, the one question at a quit and the rules of the keyboard stay as they are. Three tickets at most are out, whichever face they show.

Rejected: a further kind of page beside the graph's (it may never hold a terminal), and the whole app a second time (rejected on 25 December: two lists could open one ticket, and about 80 MB each).

## Decided

1. **The page moves and is not copied.** While the ticket is out whole, the app shows its place with the two buttons. Otherwise there would be two cards for one plan, two fields for one comment and two drafts of one reply. What was typed and not sent goes along, both ways.
2. **What belongs to this one ticket works there:** Start and Resume, reading and answering its plan, comments on lines, a review, the chat of Why / Impact, asking for a summary, its tests, its reply in Slack, its status in Jira, To do, Mark done. The rule "nothing is approved, started or answered from a small window" was made because that window does not show what is decided. It stays for the face with the terminal alone.
3. **What is about other tickets or the app leads to the app:** settings, a new repo, merging, attaching and splitting threads, a new ticket, search, worktrees.
4. **A ticket without a session can be out too.** The page takes the room; Start is there, and its terminal then comes up in that window. The place of the terminal of an ended session offers Resume; its last screen stays in the app as today.
5. **What is out already:** a ticket whose terminal is in its small window: that window grows. Its graph's window stays, as it only reads. Its chat's window stays, and the tab says where the chat is, as the app does today.
6. **Sizes:** it opens at 1100 x 800, at least 760 x 480. Its layout does not follow `isPhone()`, which is true below 900 px: the tabs are above, the terminal below, with a line to drag.

## What must be true

- **Every call that acts is named in `gate.ts`,** and only for the window's own ticket, taken from the window and never from what the page says. A call whose first word is not the ticket (a comment, a plan, a question's id) is checked against the ticket it belongs to. Each new call of the app is refused there until somebody decides.
- **Only the click on that very plan, question, review or message acts,** as in the app. The first second without Approve, Allow and Send counts anew when the window comes to the front by itself or changes its face.
- **Nothing on the page goes stale.** The gate covers calls and not what main tells: every tab's news (plans, lines, summary, tests, findings, chat, usage of memory) must reach the window that shows the ticket. The graph that was built is told to it too.
- **It writes nothing into the storage it shares with the app.** Today the page keeps its tab and its switches there: closed in one place, not field by field.
- **No unsent word is lost or there twice** when the ticket moves, the window closes, breaks, or the app restarts, as far as the app keeps it today.
- **The random days** (`windowsSimulation`, `chatMoves`) get the new face, the move from one to the other, and a ticket without a session.

## Order

It is built after "Waiting for you" and the memory meter are merged: both change the header and bring calls that this window needs.

## Not now

Two tickets in one such window, more than three out, opening it by dragging a row.
