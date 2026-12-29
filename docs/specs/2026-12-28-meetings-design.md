# Meetings in a strip of their own, and messages from apps out of the Slack work

Status: asked for by the user on 28 December 2026 ("i am getting alerts from google calendar and stuff, ideally we should not have these in the slack message work, instead, we can create a separate sort of banner showing all the meetings and a click to it redirects to join the meet, good time to look at sapphire app"). His request is the go-ahead. What is decided below is the builder's side of it and can be corrected.

## Part 1: a message from an app is nobody who waits

A direct message from Google Calendar became a ticket "waiting on your reply". The check is asked not to look for bots, but nothing in the app holds to it.

- **What an app wrote makes no ticket, reopens none, counts as no ask and alerts nobody.** In a thread with people it stays as text, so the thread can be understood.
- **The app knows it from Slack and not from the model.** In the answer of a search the head of a hit reads `From: Name (ID: U...)  [BOT]` (looked at with the real connector on 28 December). Each line of a message begins with `>`, so nobody can write such a head. The stream of a check is read already (`slackSearches.ts`, `channelsIn()`): it also notes which messages, by channel and ts, an app wrote. A report cannot take that mark away.
- **The search is held to it too:** `include_bots` must not be true. The guard refuses it.
- **By hand, for what Slack does not mark:** in the menu of a direct message "Leave out messages from NAME". It goes by the conversation's id, is listed under Settings, Slack, and can be taken back there. The ticket that is there goes to Done.
- **Nothing vanishes without a word:** the Watcher panel says "Left out: 3 messages from apps (Google Calendar, ...)".

## Part 2: the strip

```
┌ Tickets ─────┬──────────────────────────────────────────────────────────────────┐
│              │ ▣ Now · Standup · 12 min left [Join]   12:00 PRD review   15:30 … │
│              ├──────────────────────────────────────────────────────────────────┤
│              │ (the page as today)                                              │
```

One quiet line over the page with today's meetings in their order. **A click on one joins it** in the browser. One without a link opens in Google Calendar and says so in its tip.

| State | How it looks |
| --- | --- |
| later today | time and title, quiet |
| 10 minutes or less to go | stands out, "in 8 min", and glows once |
| running | "Now", with the minutes that are left, and a Join button |
| two at a time | both, side by side |
| not answered yet | a hollow mark, "you have not answered" in the tip |
| over | gone |
| none left today | "No more meetings today", and the next one with its day |

What does not fit goes behind "+2", which opens the list of the day. The strip can be hidden there and under Settings, and is in the guide.

**What counts as a meeting:** it has a time (not the whole day), the user has not declined it, it is not cancelled, and it has a link to join or another person in it. A block such as focus time, a holiday or a place of work is none.

**No reminder of the Mac by itself:** Google sends one already. A switch in the settings gives one a minute before, off at first.

## Where the meetings come from

**Two ways, and the user chooses.** Changed on 28 December after the user's word "we can ask for user permission as well": the Mac's own calendar comes first.

| Way | |
|---|---|
| **1. The Mac's calendar, by its permission (offered first)** | Free, at once, and it tells of each change. Needs the permission of the Mac, and the Google account in the Mac's Calendar (System Settings, Internet Accounts) |
| **2. The Google Calendar connector in Claude Code** | Nothing to set up where it is connected. Each reading is a small paid run. One call, `list_events`, by the runner that makes exactly one written-down call and lets nothing else through (`oneCall.ts`). The app reads the answer from the stream; the model copies nothing. The field `conferenceUrl` holds the link (looked at on 28 December) |

Both stand behind one interface with the same answer, so what is shown does not know which one it was. Slack's messages of Google Calendar are no source: they are only a reminder in words.

**The Mac's way needs a helper.** The app runs in Electron's own bundle, whose `Info.plist` has no words for the calendar, so macOS would refuse it without asking. The helper is a small app of ours in Swift (EventKit) with its own name, "Ticket Dashboard Calendar", its own id, no window and no sign in the Dock (`LSUIElement`), and `NSCalendarsFullAccessUsageDescription`. It is started through `/usr/bin/open -W -n -g --stdout FILE`, so that macOS asks in its name and not in that of the app or a terminal. Tried on 28 December on macOS 27.2.1: built with `swiftc` in 4 s, 53 KB, signed ad hoc, answered in 0.9 s, and the state of the permission was "not asked yet". Nothing was asked for or read, so **the question itself, a yes and a no are not tried.**

- It can do three things: say the state of the permission, ask for it, and print the events of a stretch of time as JSON. It only reads, though macOS has no permission for reading alone. No argument can be anything but one of these words and two times.
- Signed ad hoc, the permission belongs to exactly this file: a new build asks again. So it is built only when its source has changed, into the data folder, and is no part of each build of the app. Without `swiftc` this way is not offered, and the reason is said.
- What it prints goes into a file in a private folder of the app that is deleted after it was read.
- It reads at the start, at each of the strip's moments, every 10 minutes while the app is in front, and by "Read again". No process stays.
- A meeting's link: the event's address, its place, then its notes, by the same rule for known hosts. A calendar can be switched off in the list of the day, as an account can bring holidays and birthdays.
- **After a yes without any calendar of Google in the Mac's Calendar** the strip says so and shows the two ways on: add the account, with a button that opens that page of the System Settings, or read through Claude.
- After a no, macOS does not ask again. Then the strip says where to change it, and offers the way through Claude.

**Cost of the way through Claude:** an event brings all its guests. So: the smallest model, today and the next working day only, at most 25 events, at the start of the app, then once an hour while the user is at the Mac, and by a press on "Read again". Never while locked, offline or away. After three failures it stops and says why in the strip.

**Only after a yes.** The first time the strip says: "Show today's meetings here?" with "Use the Mac's calendar" (free, macOS will ask you), "Read through Claude" (a small paid run each hour) and "Not now". No calendar is read before, and the app never starts the helper for anything but its state before that press. The choice can be changed in the settings.

## What must be true

- **It only reads.** The helper has no code that writes, and through Claude the guard lets one call through, letter for letter: `list_events` of the user's main calendar with the app's own times.
- **Little is kept:** id, title, start, end, the user's answer, the link and the address in Google Calendar. No guests, no description, no phone numbers, neither in the file nor in the window or the log.
- **A link opens only on a click, and only to a known place:** https, on `meet.google.com`, `zoom.us` and its subdomains, `teams.microsoft.com`, `teams.live.com`, `webex.com` and its subdomains, or the event's own page on Google Calendar. The window names the meeting and not the address. Without `conferenceUrl` the place is searched for such a link, then the description.
- **Titles are text of others:** plain text, no markup, no link.
- **Times are right** over midnight, a change of the clocks, another time zone and a sleep of the Mac. The strip counts by the clock and reads nothing for it.
- **Old numbers say so.** After two hours without a reading the strip says from when it is.
- **It never takes the keyboard** or moves a terminal while somebody types: the line keeps its height in every state.

## Sapphire

Looked at on 28 December (github.com/cshariq/Sapphire). It shows events of the Mac's calendar at 30 and 10 minutes before and at the start, with "Dismiss" and "Snooze". **Its licence is the AGPL 3.0, so none of its code can go into this app;** only ideas are taken: the few fixed moments, and one timer to the next of them instead of asking again and again. No link to join was found in the parts that were read.

## Not now

Other calendars than the main one, Outlook, answering an invitation, a meeting's notes in a ticket.
