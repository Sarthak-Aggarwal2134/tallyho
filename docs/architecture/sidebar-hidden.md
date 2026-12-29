# Hiding the sidebar, and the window's two keys

## What it does

⌘S hides the sidebar, that is the rail and the list, and brings it back, as a button in the title bar does. While it is hidden, the pointer at the left edge of the window brings it over the page for a moment. ⌘T opens "New ticket" from anywhere in the app's window. While Settings is open ⌘S saves there instead ([window.md](window.md)), and the button hides the sidebar. Elsewhere than on a Mac both are with Ctrl. What stands in the list is in [sidebar-and-notices.md](sidebar-and-notices.md).

## Files

- `src/renderer/src/shell/appKeys.ts` (`handleAppKey()`, `useAppKeys()`): the two keys. `src/renderer/src/shell/shortcuts.ts`: how they are written.
- `src/renderer/src/shell/sidebarPlace.ts`: where the sidebar is now (`useSidebarPlace()`: beside, over, away), hiding and showing it (`setSidebarHidden()`, `closePeek()`, and `givePeekUp()` for Esc), and what becomes of the keyboard (`keepKeyboard()`).
- `src/renderer/src/shell/Sidebar.tsx` (`Side()`): the sidebar as a whole, the edge that the pointer goes to (`Edge()`), and when it goes again (`useLeave()`).
- `src/renderer/src/shell/SidebarButton.tsx`: the button, with what would be seen in the sidebar.
- `src/renderer/src/store.ts`: `sidebarHidden`, kept in `td.sidebarHidden` of the window's storage, `sidebarPeek`, and how many columns fit (`roomNow()`).
- `src/renderer/src/styles/sidebar.css`: the look of all of it.
- `src/renderer/src/App.tsx` (`openNew()`, `closeNew()`): "New ticket", and where the keyboard is after it.

## How it works

1. The rail, the list and its line are always the same elements. Hidden, they are inert and out of the window, so nothing that was typed or scrolled in there is lost, and Tab does not lead there.
2. Hiding changes `sidebarHidden` and the room for columns in one step. The page has its new width at once, and only the sidebar itself slides.
3. The pointer stays at the edge for `EDGE_MS`: the sidebar lies over the page. The edge is the margin beside the panel, so it takes no click from anything. The pointer is away for `LEAVE_MS`: it goes. Not while a menu, a dialog, a drag or the keyboard is in it. Whoever has only clicked a button there is not in it with the keyboard (`:focus-visible`). Esc closes it too and gives the keyboard back to where it was before, or to the button. A menu, a dialog or a row's card goes first, a field with text in it has the first Esc for itself, and in a terminal the key is Claude's.
4. A click in there that opens a ticket, or another page, closes it. "Open beside" does not, so that several can be opened.
5. A walk of the guide that points at something in the sidebar shows it over the page for that step (`useIsPointedAt()`). The card about what is new stands in the sidebar and comes only once, so it waits until that can be seen.
6. The button counts the tickets that need the user as the status bar does (`selectNeedYou()`), and has a dot for news of other ones, and one at its icon while something in Settings is not saved. All of it is in its name. That the guide has news is not said there.
7. What is left of the limits ([usage.md](usage.md)) stands in the title bar meanwhile. Its card, opened in a sidebar that lies over the page, keeps that one there (`data-of-sidebar`).
8. A to-do that could not be saved while the sidebar is away is a note in the window's corner (`onTodoNews()`), as its message in the list would not be seen.

## What must stay true

- **Neither key ever reaches a session with ⌘,** nor what it repeats. The keys are caught on the way in, before the terminal. When ⌘ is let go first, the letter goes on alone as an s or a t: `ignoreHeldKey()` silences it, and `src/renderer/src/terminal/presses.ts` does so for every letter that went down with ⌘, in a small window too. `tests/renderer/sidebar.test.tsx`, "the two keys and a session"; `tests/renderer/smallWindow.test.tsx`.
- **With Ctrl nothing happens inside a terminal:** there Ctrl+S puts Claude Code's prompt aside, and both belong to the shell. The same test.
- **⌘S does one thing on a page:** in Settings it saves, also when there is nothing to save and below 900 px, and the sidebar's button does not name it. `tests/renderer/settingsBar.test.tsx`, "⌘S in Settings".
- **Neither does anything on a repeat, or with a dialog, the tour or the guide open.** Below 900 px ⌘S does nothing outside Settings, and the sidebar is there whatever was chosen. ⌘T works there too. The same file.
- **A session hears of one new size at most for each hide or show, and of none when somebody looks in.** Side by side it hears of none, as the terminal's column keeps its width. `tests/renderer/sidebar.test.tsx`, "sizes".
- **The keyboard is never left in a sidebar that is gone:** the button gets it, also when it was in the menu of a row (`data-of-sidebar`), and when a window that grows past 900 px puts the list away. From a menu of the page's header it goes back to the chip. Whoever is in a terminal stays there. When a ticket is picked in the sidebar over the page, its terminal takes the keyboard first, and the button gets it only when that did not. `tests/renderer/sidebar.test.tsx`, "the keyboard" and "looking in"; `tests/renderer/splitSimulation.test.tsx`.
- **The second click of a double click does nothing in the page** that lies there once the first has closed the sidebar (`src/renderer/src/terminal/presses.ts`). `tests/renderer/sidebar.test.tsx`.
- **A walk only points:** it does not change what the user has set, and no session hears of it. `tests/renderer/sidebar.test.tsx`, "what points into the sidebar".

## Traps

- **At rest the sidebar has no `transform`.** The card of a row is fixed to the window, and any transform around it would make it fixed to the sidebar. jsdom does not show this.
- **It is not under the pointer yet while it slides in,** and a pointer that rests sends no more moves. So `useLeave()` goes by its place too. Without that it went at once, in Chrome alone.
- **A drag tells of no moves of the pointer,** and its end comes from what was dragged, wherever the pointer is. So `useLeave()` goes by the place of that end. For the browser the pointer also leaves the page as the drag begins.
- **When the window crosses 900 px each part of the page is drawn anew by itself,** the sidebar before the title bar. So the keyboard goes to the button in the next frame. In jsdom all of it comes at once.
- **An element that becomes inert loses the keyboard a moment later,** and in jsdom never. Ask before the change whether somebody was in there.
- **On a Mac nobody hears that a letter goes up while ⌘ is down.** A key can look held for long after; the next press puts that right.
- **The hidden list stands beside the window, and its rows count as seen** (`viewOf()` in `src/renderer/src/notices/useGlow.ts`). Cut at the window's edge, "Tickets" said that news was out of sight, and went on saying so when somebody looked in.
- **The traffic lights end at 72 px,** as a plain window on a Mac showed. The button begins at 80.
- **It lies at 9:** over all in the page (8 at most) and under dialogs (10).
- `Sidebar.tsx` and a file `sidebar.ts` beside it would be one and the same import on a Mac's disk.
- Electron's own menu, which the app leaves as it is, has neither ⌘S nor ⌘T. That was read and not pressed.

## How to check it

- `npx vitest run --project renderer tests/renderer/sidebar.test.tsx tests/renderer/dividers.test.tsx`
- `SEEDS=50 npx vitest run --project renderer tests/renderer/splitSimulation.test.tsx`, and the same with `MAC=1`, which has the keys of a Mac. `FIRST=51` begins at another day.
- In the preview: hide it, look in from the edge, rest on a row for its card, drag the line out over the page. In all three layouts and with columns, dark and light, at 900, 1280 and 1700 px.
