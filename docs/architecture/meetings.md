# Meetings: the strip above the page

## What it does

One line above the page shows today's meetings. A press on one joins its call in the browser. They are read from the Mac's own calendar, by a small helper app that macOS asks for, or through the Google Calendar connector in Claude Code. The user chooses, and nothing is read before. Why it was built so: `docs/specs/2026-12-28-meetings-design.md`.

## Files

- `src/shared/meetings.ts`: what counts as a meeting (`meetingFrom()`), which link may open (`isCallLink()`, `isEventPage()`), what is when (`stateOf()`, `momentAfter()`, `stripOf()`). Pure.
- `src/main/meetings/desk.ts`: the user's choice, when a calendar is read, what is kept, what a press opens (`createMeetingDesk()`).
- `src/main/meetings/reader.ts`: the one answer that both ways give (`Reading`).
- `src/main/meetings/macCalendar.ts` and `calendarHelper.ts` beside it: the Mac's calendar, and building, starting and reading the helper. Its source: `src/main/meetings/helper/main.swift`, `src/main/meetings/helper/Words.swift`.
- `src/main/meetings/claudeCalendar.ts`: the one call of `list_events`, and what of its answer counts (`readEvents()`). The run is that of [slack-replies.md](slack-replies.md) (`oneCall.ts`).
- `src/main/meetings/meetingsIpc.ts`: what the window can ask.
- `src/renderer/src/meetings/`: `MeetingStrip.tsx`, the list of the day in `DayList.tsx`, every sentence in `meetingWords.ts`, the clock in `useStrip.ts`. The look: `src/renderer/src/styles/meetings.css`. In Settings: `src/renderer/src/settings/MeetingsSection.tsx`.

## How it works

1. **The choice** is `meetingsFrom` in the settings: `mac`, `claude`, `off`, or absent, and then the strip asks. Only `use()` of the desk writes it, for a press. No patch of the settings has it.
2. **The Mac's way.** `use('mac')` builds the helper, has macOS ask, and reads. The helper is an app of its own with its own words for the question, and is started with `/usr/bin/open`, as macOS asks in the name of whoever is started so. It takes three words: `state`, `ask`, `events` with two times. It prints one line of JSON into a file that is deleted once it was read.
3. **Claude's way.** The app writes the call down, the guard lets exactly that one through, once, and the answer is read from the stream.
4. **When.** Both read from now to the end of the next working day. The Mac's: at the start, at each moment of the strip, and every ten minutes while the app is in front. Claude's: at the start unless the last one is less than an hour old, then once an hour, only online and while somebody is at the Mac, and 30 times a day at most (`MAX_PAID_A_DAY`). "Read again" reads now. After three failures the way through Claude stops until that press, and the Mac's when its helper cannot be built. Failures and the count are kept (`tries` in `meetings.json`), so a start of the app begins nothing anew.
5. **What is kept** in `meetings.json`: id, title, times, the user's answer, the link, the page, the calendar's id. The window gets neither a link nor a page, only what a press would open.
6. **The reminder a minute before** (`remind`) leads to the app's window by `showApp()` ([windows.md](windows.md)): nobody is in a terminal by that press.
7. **What is shown** goes by the window's own clock (`useStripClock()`): one timer to the next minute or moment, and a look when somebody comes back to the window. It reads nothing.

| The strip | Because |
| --- | --- |
| a question with two ways | nobody has answered |
| "macOS has to ask you once more" | the helper was built anew, and its permission went with the old file |
| a sentence and what helps | a no to macOS, no account in the Mac's Calendar, failures |
| nothing at all | "Not now", or hidden: `off` |

The question where the meetings come from waits until there is a ticket (`selectHasNone`): a new user has enough to answer before that.

## What must stay true

- **No calendar is read before the user's yes,** and a damaged value is none. Each reading reads the settings anew. `tests/main/meetingDesk.test.ts`, "before the user has said yes".
- **macOS asks only for a press.** `ask()` is reached by `pressed()` alone. After a start of the app the desk reads at most, and says that macOS has to ask. `tests/meetingCallers.test.ts`, `tests/main/meetingDesk.test.ts`.
- **It only reads.** The helper has no call that saves or removes; through Claude one call goes through, letter for letter. `tests/main/calendarHelper.test.ts`, `tests/main/calendarRun.test.ts`.
- **Exactly one call for each reading:** no second page, nothing where hooks are off, and no other try after a run that the guard was not asked about. `tests/main/calendarRun.test.ts`, `tests/main/claudeCalendar.test.ts`.
- **A link opens only for a press, and only to a known place.** The window names the meeting, main has the address and checks it again. Each host has its paths that join (`CALLS`), as the same hosts have links that lead on to any address, call somebody, or have a text ready to be sent. In doubt it is no call, and the event's page opens. Links of both ways are cleaned at one place (`linksIn()`). `tests/shared/meetings.test.ts`, `tests/main/meetingDesk.test.ts`.
- **No guests, no notes, no place** in the file, the window or the log. The helper prints only the links in them. `tests/main/meetingDesk.test.ts`, "what is kept".
- **"No more meetings today" is said only when a reading of today says it** (`knowsToday()`): not by an old one, not by one with more events than are read at once, and not where an event could not be read. An answer of which nothing can be read is a failure. `tests/renderer/meetings.test.tsx`, `tests/main/claudeCalendar.test.ts`.
- **The desk never looks again without a pause.** After a reading only `plan()` comes, which sets a timer. When the settings name another way than the desk has, it follows them (`follow()`). `tests/main/meetingDesk.test.ts`, "settings that change under it".
- **The line has the same height in every state,** also before main has answered (`wasShown()`), and a press with the pointer leaves the keyboard where it is. `tests/renderer/meetings.test.tsx`.
- **A press within half a second after the strip has changed does nothing,** as an entry goes and the next one takes its place. Neither way is offered before both were looked at. `tests/renderer/meetings.test.tsx`.
- **A choice ends what the one before was doing:** what it still brings is thrown away. `tests/main/meetingDesk.test.ts`, "another choice".
- **A test run reads nothing** and shows no strip (`isHeld`).

## Traps

- **The permission belongs to exactly one built file,** as it is signed ad hoc. A change of one letter in the Swift source, or in the `Info.plist` in `calendarHelper.ts`, has every user asked again. For a trial take another `bundleId`, or the answer to the real one is used up. The new name of the app was such a change: the helper is "Tallyho Calendar" now, and `build()` takes the one of the old name away once the new one stands ([name-and-data.md](name-and-data.md)).
- **`/usr/bin/swiftc` is always there.** Without Apple's tools it opens a window to install them. So their folder is asked for first.
- **`open -W` has no answer of its own:** its end says nothing about the helper. Only what is in the file counts. The helper ends by itself, as ending `open` does not end it. What a crash leaves of such a file is swept at the next start (`sweep()`).
- **`timeZone` in the call:** without it the connector takes the times for those of the zone in Google's settings, and on a Mac in another zone the morning would be missing.
- **That a meeting which runs now is among those "from now"** is taken from Google's own documents, where the lower bound is for the end of an event. It was not tried with the connector.
- **Google's own event has no page in the Mac's calendar.** One without a link opens the Calendar app there.
- **`.side` over the page has no place in the grid of `.body`:** a column without a width would squeeze it.

## How to check it

- `npx vitest run --project node tests/shared/meetings.test.ts tests/main/meetingDesk.test.ts tests/main/claudeCalendar.test.ts tests/main/meetingsIpc.test.ts tests/meetingCallers.test.ts`
- `npx vitest run --project node-spawn tests/main/calendarHelper.test.ts`, and `tests/main/calendarRun.test.ts` in the same way.
- `npx vitest run --project renderer tests/renderer/meetings.test.tsx`
- The preview with `?meetings=day`, `ask`, `refused` and the other names in `DEMO_MEETINGS`, at 1280, 900 and 420 px.
- Never tried: the question of macOS, a yes, a no, and reading a real event, by either way. Only the build and `state` were, with another `bundleId`.
