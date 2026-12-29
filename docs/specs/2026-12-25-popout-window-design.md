# A chat in a window of its own: design

Status: **approved on 25 Dec 2026**, with all its picks. "Measured" and "tried" mean: with Electron 45.8.2, the app's own page and demo data, in a throwaway profile, never with a real session. What Electron can do comes from its documents. What nobody has tried yet stands at the end.

## What you get

You asked: "I can pop out that window in a monitor screen, and the rest remain in the app". One click takes a ticket's live terminal out of the app into a small window. You put it on any screen, and it stays there while you work on other tickets in the app. Closing it brings the chat back. The session never notices.

```
 screen 1: the app                                screen 2: the small window
┌ Tickets ───┬─ SHOP-214 ────────────────────┐   ┌ ●●● SHOP-214 Add retry…  [page] [pin] [back] ┐
│ ◆ SHOP-198 │ Agents | Graph | Why          │   │ ● Working · Bash npm test             Opus   │
│ ● SHOP-214⧉│ (its page, as today)          │   ├──────────────────────────────────────────────┤
│ ● APP-57   ├───────────────────────────────┤   │ [the live terminal, all the rest]            │
│            │ ⧉ In its own window           │   │                                              │
│            │ [Show the window][Bring back] │   │ > _                                          │
└────────────┴───────────────────────────────┘   └──────────────────────────────────────────────┘
```

- **Out:** a button in the header of the terminal and of a column, and "Open in its own window" in the menu of a row. It needs a session, running or ended. Dragging a row out comes later, if at all (step 4).
- **Back:** the back button, "Bring it back" in the app, the red button or ⌘W. All four do the same, and none of them ends or stops anything.
- **The small window** has two lines over the terminal: key, title and three buttons, then the state, what Claude does now, and the model as a word. The page stays in the app: "Open the page" brings the app to the front with it. It opens at 560 x 640. The smallest is the width of a column (60 characters, 501 px at the default font) by 240 px.
- **The app** keeps the ticket in its list, with a sign on the row. Its page works as before. Where the terminal was, one line says where it is, so the page gets the room. A column whose ticket goes out closes.
- **Up to three** can be out at once. **One ticket is live in one window only:** its terminal has one size, so the window that holds it decides, and nothing else may.
- **Always on top** is the pin, off at first and kept for each window. It lies over other apps, but not over an app in full screen.
- **After a restart** the windows are there again, in their places and with "Resume". No session is started by that.

## What in the app assumes one window today

| Where | What happens with a second window | What it needs |
|---|---|---|
| Keys and sizes (`src/main/ipc.ts`) | Main takes them for any ticket from any window | Main knows which window holds a ticket and refuses all others |
| Output and events (`sendAll()`) | Every window gets the output of every session | Output goes only to the window that holds the ticket. The others hear only that a session has begun to write, which ends "Starting" |
| Settings, theme, fonts | Only the window that saved gets the answer | Main tells all windows after each save |
| Saved columns, tab, sizes (localStorage) | Shared: a second store would delete the app's columns | The small window saves nothing there |
| Notes, tour, question about Slack (`App()`) | All would come twice | The small window has a page of its own without them |
| Click on a banner, a second start of the app | The banner's ticket is chosen in every window, and "the first window" comes to the front | Main picks the window that holds the ticket, else the app's |
| "The app is in front" | True when any window is. With the small one in front and the app covered, a question of another ticket gets no banner | A banner also comes when the window that shows the ticket cannot be seen |
| Dots | Each store has its own, so a dot stays in the list after you looked in the small window | The small window reports "seen" |
| Quit | The question hangs on closing a window. Tried: a quit that the app's window holds back **still closes the other windows** | One question for the whole quit, before any window closes |

The badge on the Dock, keeping the Mac awake, the watcher and the gate for pastes live in main and stay as they are. The permission check holds for all windows. The small window loads the same address and asks main which ticket it is for.

## Ways to build it

- **A. A second window with a small page and a store of its own. My pick.** Each window has one ticket at hand, so the guards that keep keys apart work in each as they do today, and main checks once more. If the small window crashes, the app goes on. **Cost, measured: 36 MB for each window (as Activity Monitor counts), 47 MB with 5,000 lines in it, and under 1 % CPU even while it prints 25 times a second.** (The process that draws for all windows is not in it: it went up and down by itself by more than that.) It has another price: the last 200 KB of a session's output come along, and older lines above that are gone from the terminal, as after a reload of the window today. The conversation itself is whole.
- **B. One page that draws into a second window.** Almost no memory (measured with an empty one), the theme and dots are right by themselves, and by its code xterm can move with all its lines. But about 150 places in the code ask the one page they run in, the guards for keys among them. And tried: once the app's window is hidden, its page draws no frames and its clocks run about once a second. macOS counts a fully covered window as hidden, so **the chat on your second screen would stand still when you cover the app**. By Electron's documents that can be switched off, and then the whole app goes on drawing while nobody sees it (not tried). And the second window goes with the app's page: tried, it closed with it.
- **C. The whole app a second time.** The least new code, but about 80 MB for each window, and everything in the table comes twice. Two lists could open the same ticket. No.

## How it works

1. **Out.** You press the button. Main notes that the new window holds the ticket. From then on it refuses keys and sizes for it from the app's window, which takes its terminal of that ticket away.
2. **Nothing is lost on the way.** The new window listens first and then asks for the output so far. Each piece has a number, so nothing is missing and nothing comes twice. That is how a reload works today. A first message that waits to be typed is main's, and goes in as before.
3. **One new size.** The new terminal measures itself and tells the session once.
4. **Back** is the same the other way. A small window that does not load within 10 seconds, or crashes, gives the ticket back by itself.
5. **Place.** Electron remembers size, place and screen by a window's name, and says that it adapts when a screen is gone. There are three names, not one for each ticket: the next chat opens where you had the last one. Which ticket is out, and the pin, main keeps in a small file. A crash of the app is then like a restart. The windows are not tied together (`parent`): on a Mac the small one would then move along with the app and always lie above it.

## Keys between windows

- macOS gives keys to the window in front. In it the rule of today holds: the session chosen last there, or none. Each window has its own `resting` and `byUser`.
- **Out:** the small window comes to the front with the keyboard in its terminal: you pressed for that ticket. A key you still hold does nothing until pressed anew.
- **Back, or a small window that goes away by itself:** macOS brings another window to the front. There the keyboard rests outside every terminal until you choose one.
- **At the start** the small windows open behind the app and take no keys. **⌘⇧N, "Open the terminal" and a click on a banner** go to the window that holds the ticket. ⌃⌘← and ⌃⌘→ stay within the columns.

## The cases

| Case | What happens |
|---|---|
| Claude asks in a small window | "Needs you" and a glow there, a dot on its row, the badge as today. A banner while the app is not in front, or that window cannot be seen |
| A click on its row, or a search hit | Its page opens in the app. The small window stays where it is |
| "Open beside" for a ticket that is out | Greyed: "It is in its own window" |
| Marked done, or merged into another ticket | Done: it stays and says so until you close it. Merged: it shows the other one, or closes if that has a window or a column already |
| The app's window is closed | As today: it asks if sessions run, then all windows close and the app quits. With Cancel all of them stay |
| The app is hidden or minimised | ⌘H hides all windows, as in every Mac app. The yellow button takes only its own window |

## What must never happen

- **A key that reaches a session nobody chose,** also not in the moment when a window opens, closes or comes to the front by itself.
- **A session ended by closing a small window,** or a cancelled quit that still took windows away.
- **Output lost or shown twice** while a chat moves, or two windows that tell one session two sizes.

## How it is proven

- **Tests in main:** keys and sizes from a window that does not hold the ticket are refused; output goes to one window; a cancelled quit leaves all windows; a file that cannot be read is left alone.
- **Random days, as for the columns,** with two windows: out, back, close, crash, start, end, banner, held keys. Each letter arrives in the session of the window and ticket that was chosen. While a chat moves, a counter is printed, and each number is there once. **The preview** shows the small page in every theme and by keyboard. Then the real app with two throwaway sessions, and the list at the end.

## Size and steps

Large, about like the columns. Each step can stand alone:
1. **Main knows its windows:** who holds a ticket, output to the holder, settings told to all, one question at a quit. Nothing looks different.
2. **One small window:** button, menu, back, keys, the words in the app, dots and banners. This is what you asked for.
3. **Three of them:** places, the pin, and there again after a restart.
4. **Dragging a row out of the window,** only if you miss it. A cancelled drag looks almost the same to the app.

**Not in it:** the page, diagram or tabs in a small window, two tickets in one, the same chat live in two places, a window over apps in full screen (by Electron's documents that hides window and Dock for a moment each time it is set), and older lines beyond the last 200 KB.

## Open questions

For you:
1. How many at once? **Three:** about 140 MB with 5,000 lines in each, and three places to remember.
2. A click on the row of a chat that is out: its page, or its window to the front? **Its page.** "Show the window" is one click away, and the small window may lie over what you read.
3. Close the app's window while small ones are open: quit, or let them live on? **Quit, as today.** Without the list nobody would see the other sessions.
4. A banner although the small window is in sight, while you work in another app? **Yes.** The app cannot know that you look at it.
5. Are the last 200 KB of output enough when a chat moves? **Yes for now.** Keeping more costs memory for every session.

To try in the real app, before step 3 is called done:
1. Does the window come back on its screen after a restart? And where is it when that screen is unplugged while it is open? **Expected: back in its place, and on a screen that is left.** Electron calls this part experimental.
2. The app in full screen: where does a new small window open? And which window does macOS bring to the front when one closes? **Promise nothing until seen; no key goes anywhere either way.**
3. Claude Code after a move to a narrower window: is its screen drawn cleanly? **Expected: yes, as after a change of size. Older lines may be broken in odd places.**
