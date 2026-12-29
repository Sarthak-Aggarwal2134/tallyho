# Many sessions at once: what was measured

Asked for on 25 December 2026: how many chats can run side by side, what gets slow first, and what to change. Nothing in the app was changed for this page. The user picks from the list below.

**In short:** the app is not the limit. 40 sessions that all draw cost it a third of one processor core at most, and 0.3 to 0.8 GB beside the window's pictures; with very long event logs it was 1 GB for a while. Claude Code itself needs 45 MB when fresh and 140 to 280 MB after some use, for each session, and what it starts (tests, builds) comes on top. Three columns are a rule of ours, not of speed: six were as fast.

## How

- The built app of `aaf7acf` in Electron 45, throwaway profile and HOME, on a Mac with an M4 Pro (12 cores, 24 GB). Two builds of the app: as it is, and a scratch copy with the changes that were tried.
- A small stand-in for `claude` drew a spinner 10 times a second and 2 new coloured lines a second, and posted hooks. **How often a real one draws at work is an assumption:** no prompt was sent to one.
- Claude Code 2.1.358 with a fresh HOME uses the terminal's second screen ("full screen"). There xterm keeps no lines above the screen. The older way ("inline") fills the 5,000 lines. Both were measured.
- Sessions were varied with 50 tickets; 500 tickets only with 1, 5 and 20 sessions. Other work ran on the Mac (load 3 to 73), so times are more likely too high than too low.
- The window was told that it is in sight. Behind other windows it costs less.

## Memory

Main, window and network process together, in MB as Activity Monitor counts, 8 to 12 s after the last output. One run each; two readings of the same state differed by up to 90 MB, once by 170.

| Sessions | None yet | Running, one opened | All opened once | 10,000 lines each, full screen | 10,000 lines each, inline | Inline, all ended |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 168 | 195 | | 193 | 209 | 209 |
| 5 | 176 | 198 | 199 | 202 | 263 | 251 |
| 10 | 176 | 201 | 209 | 221 | 373 | 331 |
| 20 | 183 | 225 | 225 | 363, later 270 | 486 | 448 |
| 40 | 201 | 249 | 258 | 332 | 794 | 711 |

- The fourth process holds the pictures: 70 MB at rest, up to 390 MB while the window draws, by the window's size and not by the sessions. So an app without a session is 235 to 550 MB, and the 370 MB known before lie between.
- **For each session:** 1 to 3 MB in full screen, about 15 MB inline with a full terminal. The next 10,000 lines added nothing: both stores have an end.
- **Not given back:** the terminal of a ticket that was opened, after its column closes, its session ends or the ticket is done (3 of 3 were still there). Main keeps the last 200 KB of each session too, 0.4 MB in use.
- **Grows without an end:** the event logs, about 0.6 KB for each event in main and again in the window. 20 logs of 10,000 events took 130 MB of use in each. The processes were larger while hooks came in: main 695 and window 275 MB, and main still 280 MB 20 s after the last one. The window reads all logs at the start and keeps them (192 instead of 60 MB before any session runs); main reads a log at the first event of its session.
- The first ticket with a session costs about 25 MB once: terminal, diagram (React Flow) and the worker that lays it out (ELK). They were not told apart.
- 500 tickets instead of 50: 65 to 100 MB more.

## Speed

Processor time in per cent of one core; keys from the press in the page to the frame after its letter.

| All sessions draw | 1 | 5 | 10 | 20 | 40 | Goal |
| --- | --- | --- | --- | --- | --- | --- |
| One shown | 11 % | 11 % | 12 % | 16 % | 18 % | |
| Three columns | | 25 % | 23 % | 33 % | 34 % | |
| A key, median (95 of 100 within), three columns | 6 (15) ms, one shown | 8 (20) ms | 7 (15) ms | 8 (18) ms | 8 (22) ms | 50 ms |
| Longest stretch without an answer | 4 ms | 13 ms | 12 ms | 13 ms | 13 ms | 50 ms |

- **A terminal out of sight costs nothing that could be measured:** xterm reads its output but does not draw it. A session that draws unseen costs about 0.2 % of a core.
- **Opening a ticket:** page after 14 to 19 ms, terminal with words after 24 to 31 ms, with logs of 300 to 10,000 events. The very first one took up to 63 and 87 ms. Goal: 100 ms.
- **Start until the list is there:** 0.6 s with 50 tickets, 0.8 s with 500 (median of 5); quiet after 0.8 and 1.4 s. The first start of the day took 2.5 s, once. Goal: 1.5 s.
- **Hook events** with logs of 10,000: 1 to 2 ms of main and of the window for each. The longest stretch was 3, 6 and 26 ms with 300, 3,000 and 10,000 events: the only number on its way to a goal.
- **20 sessions that print as fast as they can** (16 MB a second together): the window kept 120 frames a second. How long a key takes then could not be measured well: 5 of 15 were caught, the slowest after 0.2 s.

## The real Claude Code

| | Memory of its own |
| --- | --- |
| Three started with an empty HOME, no network, no prompt | 43 to 45 MB each, the same after 30 s |
| Two that were open for three days on this Mac (read from the process list only) | 138 and 140 MB |
| One that had worked for 14 hours | 276 MB |

An estimate, with 8 GB left for macOS and other programs and 276 MB a session: about 25 sessions on 16 GB, about 50 on 24 GB. If each also runs tests or a build of 1 GB: 6 and 12. Our app is 0.3 to 0.7 GB in full screen, pictures included, nearly the same for 5 and for 40.

## What to change, best first

| | Where | Number | Smallest change | Saves | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | `add()` in `src/main/sessions/scrollback.ts` | Copies 200 KB for each piece of output: most of main's work | Cut only when a quarter over the limit, and to the limit when it is read | Tried, 20 sessions, two runs: main from 5.5 to 1.7 and from 3.6 to 1.2 % of a core | Very small: 50 KB more a session; its 9 tests pass. Without the cut in `text()` 4 of them fail |
| 2 | `createAlertFeed()` in `src/main/alerts/alertService.ts`, `deriveStatus()` in `src/shared/status.ts` | Main keeps each log and reads all of it for each event | Keep the state and the last 50 events | Tried, 20 logs of 10,000: 148 to 31 MB in use; with 1, main from 13.2 to 7.5 %. The size of the process was no smaller 20 s later | Small: 285 tests of both parts pass |
| 3 | `TerminalDrawer.tsx`, `entries` | Terminals stay for ever, 11.5 MB each when full and inline | Let go those of ended sessions that are out of sight; or keep the last 6 | Tried with 6, 40 inline: 794 to 382 MB. In full screen about 1 MB each | Middle: place and selection are lost, 23 instead of 6 ms to open, and fault A below |
| 4 | `appendEvents` in `src/renderer/src/store.ts` | The same as 2, in the window; the diagram also reads the whole log | As 2, and logs of tickets never opened only as a state | Not tried. Up to 130 MB with 20 logs of 10,000, and the stretch of 26 ms | Middle: events can come out of order, and many parts read the list |

**Fault A, found on the way, with the stand-in:** a full screen session that only moves its spinner for more than 200 KB (some minutes) has nothing else in main's copy. A window that loads again at the same size then showed 1 line of 18, until the next whole drawing. A first opening is safe, as the new size makes Claude Code draw all of it (seen with the real one). Change: ask for a whole drawing after each replay, by a size that is one row off and back.

With normal use 1 and 2 are not felt. 1 is worth its few lines. 3 matters only to who uses the inline way.

## More columns, and a second window

- **Four or more columns:** no problem of speed. In a window of 3,000 px (wider than this screen), all with full terminals: three 26 % of a core, four 29 %, six 31 %, a key 8 ms each time. With 30 lines a second in each of six 80 %, a key 11 ms. The width decides: with 60 characters at 13 px four need a window of 2,278 px, at 11 px 1,990.
- **A second window** with the whole page and a terminal cost about 95 MB more, and with five sessions that draw 16 instead of 8 % of a core, as a second terminal is drawn. A window with a terminal alone should cost less; not measured. To solve first:
  - A session has one size, and the window that spoke last sets it. So a ticket stands in one window at a time.
  - Fault A: a terminal that moves is filled from main's copy.
  - Closing a window asks whether to quit when sessions run, as `createWindow()` in `src/main/index.ts` is now, and columns are saved in one place for all windows.

## Not measured

A real session at work, a whole day, a window hidden by others, battery, and keyboard and screen themselves in the time of a key.
