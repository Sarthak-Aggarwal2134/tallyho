# Real data round: design

Status: agreed in a chat on 22 Dec 2026. This is that agreement written down, plus what checking the facts changed.

## Why

The first day with real data (21 Jira tickets, 16 Slack messages) showed that the app reads well in the demo and poorly in real use:

- the tour lags;
- every row shows when the app saved the ticket, not when it was created, assigned or sent;
- images cannot be given to Claude Code;
- Slack tickets show raw markup and one message, so they cannot be read or acted on;
- each Slack message fires its own macOS banner, even when the app is in front.

**Goals:** a person can read a Slack ask in the app and know who asked, when, and whether it still waits on them. Times are the real ones. Notices are calm.

**Not in this round:** replying to Slack from the app (it only reads); connecting to Claude Code sessions in other repos (its own design next); Jira descriptions through the connector.

## 1. Tour

**Measured, 22 Dec** (headless Chrome, 1440x900 at 2x):
- The page's own code is not the cause: no long tasks while 37 tickets arrive at 4x CPU slowdown.
- The step animations add drawing work: 888 raster tasks over eight steps, against 589 with them off. The dimmer's `clip-path` is the largest part.
- Stalls (67 to 250 ms) are single frames and intermittent. The cause in the real window is **not proven**.

**Change:** the tour keeps moving, but only in ways the graphics chip can do alone (see section 8).
- The dimmer cross-fades: a second layer with the new cut-out fades in while the old one fades out. Each layer is painted once. The cut-out itself is never animated.
- The ring and the card glide with a spring, using `transform` only. No transition on `top`, `left`, `width`, `height` or `clip-path`.
- The tour no longer subscribes to the whole store. It measures again when the step changes, on resize or scroll, and when a target appears, goes or changes size.
- Reduce motion: no movement, as now.

## 2. Real times

- A ticket gets an optional `sourceTime: { at: number, kind: 'sent' | 'created' | 'assigned' }`. `createdAt` and `updatedAt` stay the app's own clocks and are not repurposed.
- **Slack:** `sent` is the latest message that asks for you, taken from the message's own link (`/p1797857559353509`), never from `threadTs`, which is the thread's start.
- **Jira through Claude Code:** `created`. `sync_jira` gains a `created` field.
- **Jira with the API token:** `assigned`, the last time the ticket was assigned to you, from `POST /rest/api/3/changelog/bulkfetch` with `fieldIds: ["assignee"]`. Without such an entry (assigned when it was created): `created`. If that call fails, the sync still succeeds with `created`.
- A value that is missing, not a date, or in the future is dropped.
- The row shows the age of `sourceTime.at`, or of `createdAt` without one. Its tooltip says it in full: "Assigned 3 days ago · 19 Dec, 14:02".
- The list sorts by the same time, newest first, within each group. Syncing no longer moves rows.
- Existing Slack tickets get their time from their saved link when read. Existing Jira tickets get it at the next sync.

## 3. Images and files

**Measured, 22 Dec, Claude Code 2.1.355:** a pasted image path becomes `[Image #1]`, whether raw, with spaces, backslash-escaped, quoted, or two at once.

- **⌘V with an image and no text on the clipboard:** the app saves the image to `<appData>/pasted/<random>.png` (or `.jpg`, `.gif`, `.webp`) and pastes its path. Text on the clipboard pastes as text, as now.
- **Dropping files on the terminal** pastes their paths, backslash-escaped and separated by spaces. Any file type. While a file is over the terminal, it shows "Drop to add to Claude Code".
- Both go in as one bracketed paste, never with Enter. A path with a control character is refused with a message.
- Both do nothing while the session is not running or the trust question is waiting; the app says why.
- An image is accepted only if its first bytes match its type, up to 20 MB. Saved images are removed after 7 days, at launch.
- A dropped file's path comes from `webUtils.getPathForFile` in the preload. The page never gets a general "path of" or "write file" call.
- Ctrl+V still reaches Claude Code unchanged.

## 4. Slack threads you can read

**Identity.** A thread is `channelId` + `threadTs`, both parsed by the app from the message link. The model's own channel name is only a label. Existing tickets get their `channelId` from their saved link. In a channel, each thread is its own ticket. **In a direct message, a thread is a label on a message, not a ticket of its own:** every message of the conversation, inside a thread or not, belongs to that conversation's newest ticket that is open and not started; otherwise it makes a new one. A message that a ticket already has stays there.

**What is saved.** `slack.messages`: up to 30 messages, and up to ten more that you tagged as a to-do, each with its answer (the first one, your own latest, the latest that asks you, and the latest of the rest, so trimming never changes whether the thread waits), each `{ ts, author, text, mine?, mentionsMe?, threadTs? }`, text up to 2,000 characters. A later read adds and corrects; it never removes.

**What each check does.** The prompt gives the current time and the start of the window, as a date and as a Unix time, and asks for:
1. A search for mentions of you or your team handles since then, sorted by time, following `cursor` to the end (a page holds at most 20).
2. A search for direct messages to you in the same window.
3. A search for your own messages in the same window. This is how the app learns you replied.
4. `slack_read_thread` for each thread found in 1 or 2, for each tracked thread found in 3, and for up to 10 tracked threads that have no saved messages yet. No other thread is read.
5. One `add_to_inbox` per thread, with its messages.

A direct message is one between two people (`/archives/D…` in its link). A group conversation counts as a channel: only messages that mention you are asks. Messages of bots and apps are not looked for.

**What counts as a mention is checked by the app,** not left to the search or the model. Measured on 23 Dec: in the results a mention of a person reads `<@U…|name>` and one of a group `<!subteam^S…>`, without the group's name. The search for `<@U…>` is exact; one for a handle's name returns text that only looks similar; one for a group's id finds its mentions. So:
- The app learns the user's own id from the check's search, and marks a message that holds it. A mark that the model set stays valid.
- A team handle is a group's id (`S…`). A name alone is not searched for, and Settings says so.
- A report about a channel that no ticket knows, in which no message is marked and none holds the user's id or a group's, makes no ticket: it is sent back once, then left out and counted in the Watcher panel.

**What a check costs.** It loads only the tools it needs: every other tool that the last check saw in the user's Claude Code is named as not allowed, which takes it out of the context (measured on 23 Dec: 101,000 tokens at the start as it was, 17,000 without them). One check reads at most 24 hours. After a longer absence **today comes first**: the newest 24 hours are read, then the days before in order, one check right after the other. No moment is read twice: today is read on from there whenever an interval has passed, and a check of an older day also looks for the user's own answers since, conversation by conversation, so that nothing waits that was answered. Without these searches the day does not count as read. So a day that cannot be read never hides today's messages.
- **No check by itself sooner than one interval after the last one began.** The start of the app, waking up, unlocking the screen and coming back from idle only set the timer to when the next one is due. Only your own click (Resume, or switching the watcher on) checks at once. A failure's wait, and the days and parts of a longer absence, go on as described here.
- **By itself it goes back three days,** so that a weekend never needs a click. Older days, up to 14, are read only when you ask: one notice when you are back, and a line in the Watcher panel, "11 older days are not read. Read them (11 checks)", with a way to leave them. That outlasts a restart. What is older than 14 days is not read, and the line says so.
- After a check that ran out of time, the next one takes half of that day.

**The window** moves on only after a check that made all three searches and finished without an error, and to where that check read up to. A check where Slack was not connected or its search was refused keeps the old start.

**Waiting on you.** The app decides this from the saved messages; the model does not. This text is the truth that every test is measured against:
- **An ask** is a message of someone else that, in a direct message, is any message at all, and elsewhere one that mentions you or a handle. The app sets that mark itself where the text holds your id or your group's (see "What counts as a mention"); a message without a mark is no ask, also when the ticket's link points to it. A mark once seen is not taken back.
- **Scopes.** The messages outside threads are one scope. Each thread, its first message and its replies, is another; the first message is in both. A message without a thread label is outside threads.
- **An answer** is a message of yours. It answers the asks before it in every scope it is in, and no others: your reply in the thread under her message answers that message; your message outside a thread does not answer a reply inside one.
- **A ticket waits** when at least one of its asks is not answered, or when its thread was not read yet. Only your own message, or marking it done, ends it.
- **A text without a readable time or link** is kept apart: it is never compared by its words with a linked message. A new one goes to the open ticket without a link of that thread or conversation, made if there is none or if it has no room left, and alerts, whether the thread's own ticket waits or not. One that such a ticket has already, open or done, changes nothing. It counts as written before the app saved it: your later reply in that conversation, or in that thread, answers it. So one message that is reported once with a link and once without can make two tickets and two alerts, once.
- **Marking done, in a channel's thread,** covers every message older than the latest one the ticket had at that time. Such an ask, found only later, is saved, does not bring the ticket back and does not alert. The latest one itself brings it back when it is marked as an ask only later.
- **Marking done, in a direct message,** covers the messages the ticket has. An older one that no ticket has makes a new ticket and alerts: nobody has shown it to you yet. When a report brings several of them at once, they make one ticket and one alert.
- **A done ticket that you open again** by hand or by resuming it waits for its unanswered asks again. Marking it done again covers what it has by then.
- A done ticket comes back when it waits after a report. If you have already answered in Slack, it stays done. A message of your own never makes a ticket, reopens one or alerts; your own reply in a direct message is given to every open ticket of the conversation.

**Sidebar.** Not-started Slack tickets are in **Waiting on your reply**, or in **Other mentions (N)**, which starts folded. "Waiting on your reply" and not "Waiting on you", so it is not confused with "Needs you", which means Claude asks. A ticket with a session stays in the session groups. A new ask in a thread you marked done brings it back (confirmed by the user: "it should appear again"). If you have already answered it in Slack, the ticket stays done.

**Reading it.** A not-started Slack ticket shows the conversation in the main area: author, time, text, your own messages marked "You", and **Open in Slack**. Once started, it is a folded section in the header. Markup is shown as people wrote it: `@name`, `#channel`, link labels, `&` and `<`. Only https links are clickable, and they open in the browser. Everything is text, never HTML.

**Titles** are saved as "Author: message", without markup, for the search and the session's prompt. A direct message's label has no "#".

**Preview, not the whole message** (asked for on 23 Dec: "show the message and not like this @you in #channel"). "@you in #channel" is shown nowhere: not in the list, the search, the Start window, the Worktrees page, a suggested branch name or a banner, for tickets saved with such a title too.
- **A row** reads like an inbox: the author and the age on the first line, then the message, two lines at most. The channel is in the tooltip and the spoken label. The words stay as written; only the quote marks at the start of each line and the line breaks go. The age is that of the message shown, and **the list is sorted by the time a row shows**, in every group: one time for both.
- **Which message, in a row:** the latest ask that waits; else the latest message, with "You: " before one of yours.
- **Which message, everywhere else** (the opened ticket, the Start window, the suggested branch, the search, the Worktrees page): what the ticket is about, so the latest ask that waits, else the latest ask, answered or not, with its author. A short "on it" of yours never becomes the name of the work.
- **Texts without a time:** the newest one and its author. When it is not certain who wrote it, nobody is named.
- **An opened ticket shows the message once.** Not started: the title is who and where ("Jane Doe in #payments", "Direct message from Jane Doe"; "Direct message with Jane Doe" when only the conversation is known), and the message is below it, without a caption that repeats it. Started: the title is the start of that message, and who and where stand in the small line above it. The first line typed into Claude Code at Start says who and where, and the message follows once.
- **A banner** has the author as its title and the preview as its text.
- A ticket from before has no author saved. It shows the channel in that place until its thread is read.

**Keys** are one more than the highest `SLACK-n` in use, not a count.

The session's system prompt still quotes only the title, as untrusted data.

## 4a. One piece of work, one ticket

Said on 22 Dec: "we should ideally try to avoid duplicates as much as possible or we will defeat the purpose of the product which is claude sessions simplicity". This is a rule for the whole app.

| How a duplicate arises | What happens instead |
|---|---|
| The same thread, worded differently by the model | matched by its link (section 4) |
| Several direct messages from one person | one open ticket for that conversation |
| You are tagged again in a done thread | the same ticket comes back, with the new message and a glow |
| A Slack thread about a Jira ticket you already have | the thread is attached to that Jira ticket and has no row of its own |
| The same message posted in two channels by the same person within a day (20 characters or more; without a link in it, 60) | attached to the first one |
| Duplicates that are already in the list | merged once, at the first launch |
| Two copies of the app open on the same data | the second one brings the first to the front and closes |

- **Attached to a Jira ticket:** only when the thread names exactly one Jira key and you have the Jira ticket with that key, open or not. Its asks that wait go to Claude when you start that ticket, marked as written by others. Every key counts, also one you have no ticket for, when it stands in a Jira link or belongs to a project you have tickets of: a list of keys is about more than one thing. A thread that names none, or several, stays its own ticket. A direct message is never attached. The Jira row then shows a Slack mark, sits in "Waiting on your reply" while the thread waits (unless it has a session), and glows for a new message.
- **An attached thread always has a hidden ticket of its own,** also when it was attached at once. If the Jira ticket's file is damaged, or an older version of the app drops what it does not know, the thread shows again as a ticket.
- **It can be undone:** "Show as its own ticket" on an attached thread. The app remembers that choice for the thread.
- **A started ticket is never merged away** and never loses its session, worktree or branch. Two started tickets are never merged.
- **Nothing is deleted:** a merged ticket keeps its file with `mergedInto`, and is hidden. When a start finds tickets to merge, the tickets folder is copied first, and a notice says what was merged. A merge while the app runs makes no copy: it is one ticket at a time, its file stays, and "Show as its own ticket" undoes an attached thread. When a thread has a ticket of its own already and is split off once more, that ticket takes in what is new. Asks that it had left out for the limit of 30, up to where it was once marked done, count as finished then, also when it was opened again since.
- **An ask is never hidden by attaching it:** on a ticket with a session, the Slack mark itself shows that the thread waits for you, and the count of Waiting on your reply includes it.
- When it is not sure, the app keeps two tickets: a duplicate is a nuisance, a hidden ask is a loss.

Limit: a Jira ticket that moves to another project gets a new key, and is seen as a new ticket.

## 5. Glow instead of banners

Asked for on 22 Dec: "notify the user not by adding a banner, but instead adding a glowing effect to the section where the notification was received".

One place decides: main's alert service, with its existing rules (first sight is silent, a 10 s flicker rule, merging within 5 s). New Slack threads go through it too, as a third kind, `new`.

| | macOS banner | In the app |
|---|---|---|
| App in front, another ticket open | none | the row glows twice (about 1 s) and keeps a dot until opened |
| App in front, that ticket open | none | the part that matters glows: the terminal bar for a question or permission, the status chip when Claude finishes, the conversation for a new message |
| App behind or hidden | one, merged | the dot at once; the glow plays when you come back |

- If the row is scrolled out of sight, or its group is folded, the group's header glows and shows a dot.
- When more than 3 tickets arrive within one 5 s window (60 s for new Slack messages), the group header glows once and the rows only get dots. A glow that is playing is never cut off. A first sync must not look like a light show.
- **A question of Claude's never drowns:** it is no part of such a burst, glows by itself and is said by itself, and a later Slack message on the same ticket does not replace it.
- When neither the row nor its header can be seen, the "Tickets" heading at the top glows and has the dot.
- In the background, new Slack threads merge into one banner: "5 new Slack messages". The first one comes at once, the rest together a minute later. They never hold up a question of Claude's.
- **Every question and every finish is told,** also a second question while the first one still counts as open (an approved command that runs on), and a finish after a refused one.
- "In front" means that a window of the app is focused and the Mac is not locked.
- The sound setting still applies: with the app in front, the sound plays without a banner.
- Reduce motion: a steady highlight for 2 s, no pulsing.
- Dots are not kept across launches. The Dock badge is unchanged.
- Screen readers get one polite announcement per notice, for example "ABC-123 needs you".

## 6. The refused Jira lookup

Both real checks ended with a warning because `getAccessibleAtlassianResources` is not on the allow-list. It lists the Jira sites you can open, and it only reads.

It is allowed for a check whenever that same connector's `searchJiraIssuesUsingJql` is allowed. This is worked out at each check, not saved, so it also reaches a saved tool list and any connector name. Settings says so under the list.

## 7. Bug hunt

Five reviewers each read one part of the existing code (v1 and v1.1) as a whole. A finding counts when a failing test, or an exact path through the code, shows it. Confirmed ones are fixed in this round with that test, before the features that touch the same files. The report says what was and was not covered.

## 8. Motion: more of it, and cheaper

Asked for on 22 Dec, pointing at the Sapphire notch app: "very heavy on animations, but is too smooth still".

**Why Sapphire is smooth** (from reading its source): what moves is a layer's transform, opacity or, briefly, blur, handed to the system's compositor. Movement uses springs that carry on from wherever they are when interrupted. Endless pulses are kept to 15 to 30 frames a second and stop when out of the window.

**What ours does wrong (measured, 22 Dec, 3 s, nothing clicked, demo page):** 360 paints, 542 raster tasks and 211 layouts, against 88, 41 and 45 with the endless animations off. The terminal's sweep moves by `left` (a layout per frame), and the pulsing dots animate `box-shadow` (a repaint per frame), for as long as Claude works.

**Rules, checked by a test over every stylesheet:**
- Keyframes, and transitions that move or resize, use `transform` and `opacity` only. Short colour changes on hover stay.
- An endless animation stops when its element is off screen, folded away, or the window is hidden.
- Two springs, as CSS variables: `--spring-snappy` (small things: chips, dots, toggles) and `--spring-soft` (cards, rows, panels). Both can be interrupted. No bounce on text.
- Reduce motion turns all of it off, as now.

**What gets motion:** a ticket's row slides to its new group instead of jumping (not when more than 12 rows move at once); a new row fades and settles in; group counts tick; dialogs and the helper card open from a slight scale; the tour as in section 1; the glow as in section 5.

## 9. Keep the Mac awake while Claude works

From the same app. A long session stops when the Mac goes to sleep on its own.

- Settings, General: **"Keep the Mac awake while Claude works"**, off by default because it changes how the battery is used.
- On: Electron's `powerSaveBlocker` (`prevent-app-suspension`, so the screen may still turn off) runs while any session is working or its helpers are, and for 60 s after the last one stops.
- It is not held while Claude waits for you, and never by the watcher. Closing the lid still puts the Mac to sleep.
- The status bar shows a small cup while it is active, with the reason as its tooltip.

The status chip also shows how long the current turn has run: "Working · 3 helpers · 4:12".

## 10. Taken from Sapphire, and what is not

Sapphire is AGPL-3.0 and written in Swift. **No code or artwork is copied**: AGPL code would put this whole app under AGPL, and Swift does not run in Electron. Only ideas are used, written again from scratch.

Next, each with its own design: a small live pill at the top of the screen, so the glow is also seen when the app is hidden; usage from the local transcripts (already on the v1.2 list); replying to a session that runs in Terminal or iTerm (goes with connecting to other sessions).

Not useful here: music, weather, calendar, battery, window snapping, clipboard, lock screen, and anything built on private macOS interfaces.

## 11. To do: look at it later

Asked for on 22 Dec: "todo is something that you can add, can come in handy especially for slack messages where we tag todo a message and it stays in a separate section to have a look later".

- **Tag:** "To do" on every ticket row (on hover, and in the header) and on every message of a Slack conversation. Tagging a message marks that message, and its thread's ticket moves to the section.
- **Add:** a line at the top of the section, "Add a to-do…". Enter saves it as a manual ticket, which can be started with Claude like any other.
- **The section "To do"** stands after "Waiting on your reply". Newest tag first. A row shows the tagged message, not the thread's title.
- **It stays** until you tick it (done, and that can be undone) or take the tag off (the ticket goes back to where it was). No check, sync, merge or restart clears it, and a Jira sync does not close a ticket that is in To do.
- The first one is found without a list for it: "To do" in the header of every ticket, on a row under the pointer, and "Add to To do" in the New ticket window.
- **Still one row per piece of work** (section 4a): a to-do is a mark on the ticket, never a copy. Two tagged messages in one thread are one row with "2 messages". A ticket with a session stays in the session groups and shows a small mark.
- A new message in a tagged thread glows and gets a dot, and the ticket stays in To do.

Limit: the tag lives in this app. Tagging from Slack itself, for example with an emoji, is not part of this.

## 12. Change the Jira status from the app

Asked for on 22 Dec: "we can add jira ticket status, so that we can change the status of jira right there, it can either trigger a jira api workflow or a claude code call as a fallback if it has access, if not, it should stay greyed out".

**The status chip** is in the header of every Jira ticket. A click lists the moves Jira allows from the current status, for you, on that issue. Picking one makes the change.

| What the app has | What happens |
|---|---|
| A Jira token in Settings | the app asks Jira directly |
| No token, but Claude Code's Jira connector can change statuses | a background Claude Code run reads the moves, and another makes the one you picked. Slower, so the chip says "Asking Claude Code…" |
| Neither, or no moves are allowed, or the Mac is offline | the chip is grey, shows the status, and its tooltip says why and what to do |

- **Only your click changes Jira.** No check, sync or session does it, and nothing is changed as a side effect of Start, Done or a merge.
- **The Claude route is locked to your choice.** The run may use only the tools for reading an issue's moves and making one. Before each call, the app compares the issue key and the move with what you picked and refuses anything else; if the app cannot be asked, the call is blocked. The prompt holds only the key and the move's number, no text from Jira.
- **The chip shows only what Jira confirms.** It says "Moving to In Review…", then the app reads the issue again. If it failed, the old status stays with Jira's reason. A change is never sent twice by itself.
- A move that needs more fields (a resolution, for example) says "Needs more details" and opens the issue in the browser. Through Claude Code the app does not know that beforehand, since asking for the fields brings back up to 150,000 characters; when Jira refuses for that reason, it says so and offers "Open in Jira".
- **After a failure the app says only what it knows:** what Jira says now, and what came back. "Jira did not make the change" is said only when Jira itself refused it.
- A list of moves is good for five minutes, and only while the issue still has the status it was read with. Closing the app while a change is under way asks first.
- A list or a check that was read around a confirmed change does not write the old status back.
- After a move to a done status, the app offers "Mark done here too". It never does it by itself.
- About, the network list and the README say that the app can change a Jira status when you ask for it.
- **An issue that is reopened comes back.** When a ticket that is done here had left your list in Jira and is listed again as not done, it is open again, with news. One that you marked done while Jira still lists it stays done.

## 13. After this round

In this order, each with its own short design:
1. **Restore the folder and resume.** the user, 22 Dec: "this is a great suggestion, can we have a look at this once the current set of tasks are done". When a ticket's folder is gone, the app makes it again on the ticket's branch, runs the setup command, and carries on the same conversation instead of starting a new one. Claude Code's docs say that `--resume <id>` finds a conversation from any folder. To check first: that it does so after the folder was made again, what Claude sees of files that were never committed (they are gone with the folder), and what happens when the branch is gone too or is open in another folder.
2. **Exploration and Testing tabs** (`2026-12-22-exploration-testing-design.md`, agreed).
3. **The live pill** at the top of the screen.
4. **Connecting to Claude Code sessions in other repos.**
5. **A plan annotator in the app** (asked on 23 Dec, after looking at Plannotator, `backnotprop/plannotator`, Apache-2.0; the idea, not its code). The user: "bring the idea, we can finetune it with our system prompts [...] a good to have feature is having some sort of plan annotator in the app itself". So plans come first, comments on code changes later. The app's own lines in the prompt ask for a plan in a shape that can be commented step by step; Settings, Prompts shows them, as it shows the rest. It brings together the diff review and the approvals queue that were decided for later in the v1.1 design. Known: a `PermissionRequest` hook for `ExitPlanMode` can answer with allow (needs `updatedInput`) or with deny and a message. To measure first: whether the terminal can still be used to answer while the app waits.

## Approaches considered

- **Learning that you replied:** re-reading every open thread at each check is simplest but costs a tool call per thread every 20 minutes. Chosen: one search for your own messages, then reading only the threads it matches. Its limit: a reply from someone else that does not mention you is only seen when the thread is next read.
- **Who decides "waiting":** the model could judge whether a message needs an answer, but its answer varies between runs and the text is untrusted. Chosen: a fixed rule over the messages. Its limit: "thanks @you" counts as waiting until you mark it done.
- **Jira status through Claude:** typing the request into the ticket's own session would mix it with your work and need a running session. Chosen: a separate background run, as the watcher does.
- **To do as its own list of items:** would give one thread two rows. Chosen: a mark on the ticket.
- **⌘V:** sending Claude Code its own Ctrl+V needs it to read your clipboard, which could not be checked without overwriting yours. Chosen: save and paste the path, which was seen working.

## Privacy

Slack messages and names are stored only in the app's data folder, like the tickets today. Nothing new leaves the Mac except the changelog request to your own Jira site, which is added to the network list. Test fixtures are invented.
- **A branch name holds no Slack message.** The name that Start suggests for a Slack ticket is made of its key and the day the ticket was made (`slack-9-2026-12-23`), whatever the repo's template says, since a pushed branch is seen by everybody with access to the repo. You can type another one. The prompt also asks Claude not to quote the message in commits and pull requests; that is a request, not a lock.
- **Private messages are read only after you said so once.** Slack's search for private channels and direct messages wants the user's consent, and a check gives it in your name. So before the first check the app asks: read all that you can see, only public channels, or do not check Slack. Until you have answered, no check runs. Settings shows the answer and changes it.
