# The manual

All that the app does, asks and connects to, in detail. The [README](../README.md) is the short way in; [details](details.md) has the finer points.

Tallyho is a desktop app that wraps your own Claude Code. Every piece of work (a Jira ticket, a Slack message that asks for you, or a ticket you create) is a ticket in one list, and each ticket gets its own live Claude Code session in its own git worktree. A dashboard next to the session shows what is going on: which helpers are running, what the change touches in the code, and why.

![Tallyho: the list of tickets, the page of one and its Claude Code terminal](screenshots/list.webp)

## Requirements

- Claude Code 2.1.259 or newer, installed and signed in. Versions before 2.1.352 are marked "Untested version" in Settings.
- For Slack, and for Jira without an API token: the Slack and Atlassian connectors in your Claude Code.
- macOS and git. From the source also [Node.js](development.md#what-you-need). It also runs on Linux, [from the source](development.md#on-linux), but nobody has worked with it there yet.

## Install and run

On a Mac with an Apple chip, take [the download](../README.md#start). From the source:

```
npm ci
npm run dev
```

**First steps.** The first screen says whether git and Claude Code are there and you are signed in, and has the command for what is missing ([more](details.md#what-the-app-needs)). Add the repo you work in: "Add a repo" there, or later in Settings → Repos. Then a short tour shows [the way of one ticket](#the-way-of-one-ticket), and the app asks what it may read of your Slack. "New ticket" makes your first one, and its "Start" opens Claude Code in a worktree of that repo. You need neither Slack nor Jira for that. For the direct Jira connection, enter your site, your email and an API token in Settings → Jira.

**Your data.** The app keeps tickets, settings, themes and pasted images in `~/Library/Application Support/tallyho` on macOS and in `~/.config/tallyho` on Linux. If you had the app before it was called Tallyho, the folder there keeps its old name, `ticket-dashboard`.

[Development](development.md) has the commands and variables, and how the app works inside. Before you start an older version on your data, read [Going back to an older version](going-back.md): messages can be lost.

## The way of one ticket

1. **All that waits for you is in one list:** Slack, Jira, and what you write down yourself. What needs you comes first ([more](#slack-and-jira)).

   ![The list of tickets at the left, one ticket and its terminal beside it](screenshots/list.webp)

2. **The same work is one ticket.** The app notices when a ticket in Jira and a talk in Slack belong together, and asks you ([more](#tickets-about-the-same-work)).

   ![The question whether two tickets are the same work, with Join](screenshots/same.webp)

3. **Start gives Claude a place of its own:** the texts of the ticket, a folder and a branch. Nothing that you are working on is touched.

   ![The window of Start, with the repo and a new branch](screenshots/start.webp)

4. **It is your own Claude Code.** You type to it as you always do, and the app says when it needs you ([more](#alerts)).

   ![A terminal in which Claude asks to run a command, its ticket on top of the list](screenshots/claude.webp)

5. **See what it changed,** line by line, and answer on the line ([more](details.md#changes-line-by-line)).

   ![The changed lines of a file with a comment under one of them](screenshots/lines.webp)

6. **See what the change does,** by one example, before and now ([more](details.md#what-a-change-does-before-and-now)).

   ![A board: one example, how it ended before and how it ends now](screenshots/board.webp)

7. **See whether it is tested,** by what the app saw and not by what Claude says ([more](details.md#testing)).

   ![The tab Testing: the checks that passed, and one left to try by hand](screenshots/tested.webp)

8. **Answer in Slack, move it in Jira, mark it done.** Its folder goes when nothing can be lost by it ([more](details.md#the-folder-of-a-done-ticket)).

   ![The page of a ticket with an answer written under its Slack thread](screenshots/done.webp)

## Find and read

The list groups all tickets by what they need: needs you, working, your turn, waiting on your reply, to your Slack groups, to do, not running, other mentions and done. The tiles and the buttons above it show one repo or one source alone. Slack, Jira and Teams have a button once they are connected, and with one source alone there is none. Tab stops once in it, and the arrow keys go from ticket to ticket ([more](details.md#the-list-by-keyboard)).

**To do.** The bookmark in the header, on a Slack message or, with a mouse, on a row puts the ticket in the section **To do**. "Add to To do" in the New ticket window makes a new one. So does "Add a to-do…" at the top of the section, once something is in it ([more](details.md#to-do)).

In To do, a row's age and place come from when you put it there. A ticket stays until you tick it off or take the bookmark away, whatever a check or a Jira sync finds. A ticket you have started stays in its own group, with a small bookmark.

### Search

![Search over the tickets, with where each hit was found](screenshots/search.webp)

⌘K searches all tickets at once, by key, title, people, channels and every message, and says why each one was found. Enter opens the ticket at that message. "Search all of Slack" and "Search all of Jira" stand at the end of the hits. Each is one search there, by Claude Code, and runs only when you choose it.

Rest the pointer on a ticket to read what waits for you there without opening it.

### Folders

**In folders.** The two small buttons beside "Tickets" change between the groups and folders. There each epic is a folder with your tickets in it, and a subtask stands under its task. A closed folder still shows each ticket in which Claude asks or somebody waits for you, and its heading counts the others. The line above the list counts all that need you, and a click on it goes to the next one. Tickets without an epic stand below, in the groups. Only your own tickets are in a folder, not everybody's. The epics come with the next Jira list. Each folder has [a page](details.md#the-page-of-a-folder), and on that of an epic one button asks Jira for everybody's tasks.

You can also [make folders of your own](details.md#folders-of-your-own): right click a ticket and choose "Move to folder".

### Tickets about the same work

The app notices when tickets from Jira, Slack and Teams are about one piece of work, and asks whether to join them ([more](details.md#tickets-about-the-same-work)). It joins nothing by itself.

- **What it reads.** Fixed rules compare what is saved on this Mac, and send nothing. Beside them your Claude Code gives Haiku, a small model, a list of your open tickets: of 150 at most the title, the description and the messages, the first 700 characters of each. Joined ones count as one, and what is done is left out. That goes to Anthropic. With "Do not check Slack" nothing of Slack is in it, and with "Only public channels" only channels that a check has found by a search of public ones: a private channel that was saved before stays here. With Teams turned off nothing of Teams is in it. The run has no tools, so it can answer and nothing else.
- **When.** After a check or a Jira sync has brought something new, by itself at most once an hour, while you are at the Mac and online, and not while the watcher is paused. Never for a list that was looked at before. "Look now" in Settings does it at once, with a minute between two.
- **What it costs.** A little of your Claude limit. A list of 52 tickets took about 20 seconds and $0.006 at list price (tried on 29 December 2026). Where your account has no Haiku only the fixed rules look: no other model is used.
- **How to turn it off.** Settings → Watcher → "Look for tickets about the same work". Then neither the rules nor Haiku look.

You can [join two tickets](details.md#joining-tickets) yourself too: right click one and choose "Join with …". "Separate" takes them apart. When Claude has worked in both, you say who goes on, and the other one hands over what it knows as a draft. Or choose "Keep both": nothing pauses, and the page of each says what is new in the other.

## Work with Claude

- **[New ticket](details.md#new-ticket-from-anywhere):** ⌘T opens it from anywhere, and there you can also [create it in Jira or send yourself a note in Slack](details.md#a-new-ticket-in-jira-or-slack), or [take over a session](details.md#taking-over-a-session) that you began in a terminal.
- **A Jira ticket out of a message:** tick "Create a Jira ticket first" in the Start window of a ticket that has none in Jira, and Claude works under its key. Nothing goes to Jira before you press "Create in Jira" ([more](details.md#a-new-ticket-in-jira-or-slack)).
- **Branch names** are suggested in the form of your server's branches. Without a Jira key, Start says how they begin and offers the keys that the thread names.
- **[Claude's plan](details.md#claudes-plan):** in the tab Plan you ask for one before Claude begins, comment on its steps, and send it back or approve it.
- **Tickets beside each other:** in a wide window, open up to four tickets with ⌥click, or drag their rows into the page, and each has its live terminal. What you type goes to the one you chose last ([the keys](details.md#tickets-beside-each-other)).
- **A chat in its own window:** take a ticket's live terminal out into a small window, for another screen, while the rest stays in the app. Up to three at once ([more](details.md#a-chat-in-its-own-window)). [A whole ticket](details.md#a-whole-ticket-in-its-own-window) can go out too.
- **[Model and effort](details.md#model-and-effort):** chosen at Start, and changed above the title of a started ticket.
- **[What a ticket session loads](details.md#what-a-ticket-session-loads):** Settings → Claude Code turns the connectors of claude.ai, or plugins, off for the sessions of tickets, to save tokens at each start.
- **[The code index](details.md#the-code-index):** Claude asks the app where something in your code is and who uses it, in place of many searches. The app reads the code on your computer. Settings → General turns it off.
- **[Skills](details.md#skills-that-come-with-the-app)** that come with the app tell Claude how to go about a question, a fault, an exploration or a review.
- **[A port for each ticket](details.md#a-port-for-each-ticket),** so two servers do not get in each other's way.
- **Worktrees:** every copy of your repos, with its branch, its ticket and its state. You can remove one there, and its branch is kept.
- **A done ticket** says "Done" in its header, and "Reopen" opens it again. [Its folder](details.md#the-folder-of-a-done-ticket) goes when nothing is lost by it.
- **[A folder that is gone](details.md#a-folder-that-is-gone)** comes back with one click, on its branch and with the same conversation. Before the click the app says what does not come back.

**Images and files.** Press "Attach" above the terminal, paste an image into it (⌘V on a Mac), or drop files on it: their paths go into your draft, and nothing is submitted ([sizes and formats](details.md#images-and-files)).

![Two tickets beside each other, each with its live terminal](screenshots/columns.webp)

## See what happens

### Alerts

A ticket has news when it needs you (a permission prompt or a question), when Claude finishes, and when a new Slack message asks for you.

- **With the app in front** there is no notification. The ticket's row glows for about a second and keeps a dot until you open it, or, if you have not started it, until it is answered or marked done; if the row cannot be seen, a heading glows for it. In the open ticket, the part with the news glows.
- **With the app behind other windows or hidden, or the screen locked,** you get a notification at once, and the glow waits until you are back.

Settings → Notifications has switches for tickets that need you, for those where Claude finished, for a sound (off at first) and for the Dock badge. New messages from Slack and Teams alert while the watcher is on; new Jira tickets never do. The badge (on macOS, and on Linux launchers that support one) and the status bar count the tickets that need you.

**Cmd+Shift+N** (Ctrl+Shift+N on Linux) goes to the next ticket that needs you, the one waiting longest first, and opens its terminal.

**Keep the Mac awake while Claude works**, in Settings → General, is off at first, as it uses more battery. The screen may still turn off, and closing the lid still puts the Mac to sleep.

### Questions and the page of a ticket

- **[All questions on one page](details.md#waiting-for-you):** the bell lists every question of every Claude. Allow it once, or say No and why.
- **[Changes](details.md#changes-line-by-line):** every line as it was and as it is. Comment on lines, and put the comments into the terminal at once. There you also [review a pull request](details.md#reviewing-a-pull-request).
- **[What people get](details.md#what-people-get):** for about twelve situations of a change, what is kept, sent back and shown. Claude reads it from the code, only when you press.
- **[The board](details.md#what-a-change-does-before-and-now):** what a change does, by one example. Claude draws it only when you press.
- **[Testing](details.md#testing)** and **[what the app saw](details.md#what-the-app-saw):** whether the tests passed on this code, and where Claude says more than the app saw.
- **[Why / Impact](details.md#why--impact):** the problem, how it was solved, the other ways and what it means for others. A second Claude [answers your questions](details.md#asking-about-a-change) and changes no file.
- **Agents:** the main session and its helpers, and what each is doing.
- **[Exploration](details.md#exploration):** what Claude found out, beside what the app saw it look at.
- **Which files feel it:** under Graph, the files of the change and those that rely on them. "Every function" draws the functions around the change. The app reads the code itself. The graph has [a window of its own](details.md#the-graph-in-its-own-window) if you like.
- **[Two tickets in one file](details.md#two-tickets-in-one-file):** both say so, and whether it is the same lines.
- **[One line under the title](details.md#one-line-under-the-title)** says what is most urgent about a ticket.
- **[Claude's memory](details.md#claudes-memory),** **[usage and limits](details.md#usage-and-limits)** and **[today's meetings](details.md#meetings)** stand where you can see them.
- **[Views](details.md#views-of-a-tab)** of Agents, Graph and Why / Impact, switched at the right of the tabs.

![A board: one example, how it ended before and how it ends now](screenshots/board.webp)

## Make it yours

### Settings

Small things are saved as you change them: a switch with the press, a text field when you leave it. "Remove" takes a repo away at once, with an "Undo" in its place. What changes how Claude works, or what runs on your Mac, waits for "Save": the prompts, a repo's commands, the watcher's tools and a few more. The top of Settings stays in sight and names what is not saved yet. ⌘S saves it (Ctrl+S on Linux). [Which is which](details.md#what-settings-saves-by-itself).

### Layouts

- **Three layouts**, switched in the title bar and remembered: Dashboard first (the terminal under the dashboard), Side by side (in columns) and Flip (one at a time).
- **Without the sidebar:** ⌘S hides it and brings it back (in Settings that key saves), and the pointer at the left edge of the window lets you look in ([more](details.md#hiding-the-sidebar)).
- **In a window narrower than 900 px** everything is stacked.

Drag the line beside the list, or the one between the page and the terminal, to resize them. A double click brings the first size back.

![The Side by side layout in the dark theme](screenshots/side.webp)

## Look and themes

![Settings, Appearance: the themes for light mode](screenshots/themes.webp)

Settings → Appearance has a theme for light mode and one for dark mode, and follows the system or stays with one of them. Each pick is saved at once, with Undo. "Keep the terminal dark" is for a light theme.

Built in are Light, Dark, Thread, Dracula, Nord, Solarized, Gruvbox, Catppuccin, Tokyo Night, GitHub and two high-contrast themes ([licences](../THIRD_PARTY_NOTICES.md)). You can add your own: [a theme is one JSON file](theme-files.md).

There too you choose the font for the terminal and code (JetBrains Mono at first), the font for all other text, and the size of the terminal's text ([more](details.md#fonts)).

## Prompts

Each new session starts with a prompt made from the ticket. The app's own lines come first and cannot be removed. Settings → Prompts shows the exact text for each ticket type (Manual, Jira, Slack; a ticket from Teams gets that of Slack, with "Teams" in it), and lets you add your own lines after it. You can share such lines as [a prompt pack](prompt-packs.md). It also shows the app's skills: for a question, a fault, an exploration, a review, and what a change affects ([more](details.md#skills-that-come-with-the-app)).

**Readable output for ticket sessions** (on by default) gives each session the app's output style. It needs Claude Code 2.1.353 or newer; with an older one, Settings → Prompts shows how to turn it on yourself.

### What else

"Keep the Mac awake while Claude works" is in Settings → General. What the app needs (git, Claude Code and the sign-in) stands on the first screen and in Settings → About, with the command to copy for what is missing ([more](details.md#what-the-app-needs)).

## Slack and Jira

**Slack threads.** A thread in a channel is one ticket. So are the direct messages of one conversation, until you start that ticket or mark it done. Before the start the ticket shows the whole conversation, afterwards it is folded in the header. To reply, write under the conversation: on your click the answer is sent, or put into Slack as a draft, through your own Slack connector ([more](details.md#answer-in-slack)). Nothing else in the app writes there.

A thread stands in **Waiting on your reply** until you have answered it in Slack or marked it done. Every direct message counts as a request; in a channel or a group conversation, only a message that mentions you does. One that tags a Slack group of yours and not you stands in **To your Slack groups**, without a banner or a sound. It goes to **Other mentions** by itself when somebody else has answered, as far as a check has seen it, or after three days, and at once with "Not for me" in the menu of a right click. Which groups are yours the app cannot know: when some were tagged where you write, a line in the list says so, and "Which are yours?" asks you. Settings → Watcher → Your Slack groups has their names, and ways to add one or to look again. One that says nothing but thanks waits for nobody and makes no ticket. Answered ones are in **Other mentions**. A channel thread that you marked done comes back when somebody asks you again in it. A ticket you have started stays in the group of its session; if its thread waits, a small number beside the heading of Waiting on your reply says so.

**One piece of work, one ticket.** A channel thread that names exactly one Jira ticket, and one of yours, is attached to that ticket and gets no row of its own. The Jira row then has a speech bubble, filled while the thread waits. "Show as its own ticket" undoes it. Slack duplicates from before are merged when the app starts. Nothing is deleted, and a ticket you have started never goes into another one.

**Jira tickets.** The age on a row says when the ticket was assigned to you, or without an API token when it was created. Each group is sorted by age, newest first. A done ticket whose issue left your list, or was done in Jira, opens again, with a dot, once it is in your Jira list again and open.

Click the Jira status in the header to see which changes Jira allows you, and pick one. With an API token the app asks Jira itself. Without one, Claude Code does it through your Jira connector, once the watcher has checked: opening the list is one run and making the change is another, and each costs you like any run. If it cannot be done, the status is grey and says why.

What an app writes in Slack makes no ticket and no alert. For a direct message that Slack does not mark as an app's, right click its ticket and choose "Leave out messages from…" ([more](details.md#messages-from-apps)). With your Jira site, your email and an API token in Settings → Jira the app reads your tickets itself.

### The watcher

The watcher is on by default. Turn it off with "Watch Slack and Jira" in Settings or the same switch in the status bar, which is remembered, or for one launch with [a variable](development.md#variables). The direct Jira sync goes on without it.

**What the app asks first.** Before the first check you say what the checks may read of your Slack: all that you can see, with private channels and direct messages; only public channels; or nothing. Until then none runs, and if you close the question, the status bar leads back to it. Settings → Watcher changes the answer: less is saved at once and stops a running check, more is saved with "Allow this", and nothing is deleted. The last two answers need Claude Code 2.1.353 or newer.

**What a check reads.** It runs Claude Code in the background, so what it reads goes to Anthropic. With the first answer that is:

- messages that mention you, or a Slack group that you say is yours, in channels and in group conversations,
- your direct messages,
- what you wrote yourself, which tells the app what you have answered,
- the whole thread around such a message, with what others wrote in it,
- and of Jira, only without an API token, what your search (JQL) finds: title, status, priority, dates, and the key and title of what is above it (its epic, or the task of a subtask), not descriptions or comments. Before Claude Code 2.1.353 the app can only ask for that.

["Only public channels"](details.md#only-public-channels) leaves out direct messages, group conversations and private channels: what people ask you there does not show up. With "Do not check Slack" it reads only Jira, and with an API token no check runs. Messages of bots and apps are never looked for. Which groups are yours, the app [asks you](details.md#your-slack-groups). Once after an older version, with all of Slack allowed, it also reads older open threads and up to 14 days of your own direct messages.

**When a check runs.** Every 20 minutes by default, counted from the start of the last one, while you are online, the screen is unlocked, and a key or the mouse was used in the last 30 minutes. Both times are in Settings. "Check now" runs one at once. After an absence the app reads the last three days by itself; older days, up to 14, wait for "Read them" in the Watcher panel ([more](details.md#when-checks-run)).

**Jira in a check.** By itself a check of Slack brings your Jira tickets too, once an hour, and at once after a start of the app and with "Check now". If you do not want Slack read, a check is for Jira alone, and one runs each hour. With an API token the app reads Jira itself.

**What a check costs.** Each check is a Claude Code run on your account. In most Claude only makes the calls, and the app reads the answers itself. Where it cannot, as with another Slack connector or a Claude Code before 2.1.353, Claude copies what it finds, on Sonnet, or without Sonnet on the model of your settings. After two such checks in a row it copies at once, and the app tries the calls again once a day, after an update and with "Check now". Measured on one person's account; yours will differ:

| A check | on Haiku, Claude only makes the calls | on Sonnet, Claude copies |
| --- | --- | --- |
| that finds little or nothing | 0.8 cents by the app's own count (one check of Slack and Jira, 16 seconds, 29 December 2026) | about $0.18 |
| that is the first of a day, with a whole day to read | not measured yet | about $0.70 |

Eight hours at your computer are about 24 checks. An absence costs about three by itself, however long it was. What your own checks take stands in the card behind the ring above Settings, under "Tallyho itself" ([more](details.md#usage-and-limits)).

**The model.** A new installation begins with `haiku`, which is enough for a check. At list price it usually costs a tenth of Sonnet or less (looked up on 29 December 2026). If your Claude Code does not have it, the check runs on Sonnet, and the panel says so. A model that you have picked stays, and so does `sonnet` from an earlier version: the Watcher panel then offers Haiku once. For Teams, a search in Slack or Jira and a change of a status Sonnet takes the place of Haiku.

To lower it, in Settings → Watcher: look at "Model (optional)" (empty means your Claude Code default), raise "Check every" from 20 to at most 30 minutes, or turn the watcher off for a while.

### Microsoft Teams

**Not yet tried with a real Teams account.** If you have one, [this page](testing-teams.md) leads you through a test.

It is off until you turn on "Read Microsoft Teams" in Settings → Watcher, and your answer about Slack does not count for it. Then the app also runs Claude Code once an hour to look for messages in Teams that wait for you: from chats with one person, and from group chats and channels where somebody mentions you. They become tickets like those from Slack, and are answered in Teams.

- **What a check reads.** It can read any chat you are in, and your channels. What it reads goes to Anthropic. It never sends anything, and never reads your mail, files or calendar, though the same connector could: the app is asked before each tool, and refuses all but four that read Teams.
- **What it needs.** A work or school account, a Microsoft administrator who has approved Claude's Microsoft 365 connector, that connector in your Claude Code, and Claude Code 2.1.353 or newer.
- **What it costs.** Each check uses some of your Claude limit, beside the checks of Slack and Jira. How much has not been measured.
- **What is missing.** Of a long reply in a channel Teams gives only the beginning. The ticket says so, with "Open in Teams".

The Watcher panel says when Teams was read and what came of it, and has "Check Teams now". Pausing the watcher pauses Teams too.

## The guide and the tour

The tour shows the way of one ticket in eight steps, from the first message to done: [the same way as here](#the-way-of-one-ticket). It starts the first time the app opens with a repo or a ticket in it. Skip it any time, and take it again from the guide.

The **?** button opens the guide: what the app can do, in groups, with a filter. "Show me" lights the place in the window, or says how to get there. In a window narrower than 900 px, and in any other, Settings → About opens it too. After an update a small card under the list names the three most useful new things, and "Open the guide" shows all of them. The **?** has a dot until you have looked.

## Safety

- The app never answers trust and permission prompts: they appear in the terminal and you answer them. The ticket text in a new session is a draft, and never submitted for you.
- The branch name suggested for a Slack ticket has only its key and the day it was made, as others can see a pushed branch. A ticket keeps a branch it has, and the Start window says when that name may hold words of the message. The app also asks Claude to keep the message, its link, its channel and its author out of branch names, commits and pull requests. That is a request, not a lock.
- Slack tickets start in plan mode, because anyone who can tag you can write that text. So do "No repo copy" runs, which work in your main folder. A Jira ticket with an attached thread gets the thread's waiting requests in its draft, but no plan mode for that: read the draft before you send it. The branch-name request goes with it.
- A Jira sync never closes a ticket you have started, one with a Slack thread that waits on you, one in To do, or one you opened again with "Reopen" before Jira showed it as open, and it never stops a session. A ticket done in Jira then shows "Done in Jira", and you mark it done.
- A check is `claude -p --permission-mode dontAsk` without Claude Code's built-in tools. It has the app's own two report tools and the connector tools in the watcher's list, by default ones that only read (Slack search and thread, Jira search, and the lookup of your Jira sites; see Settings → Watcher tools). From Claude Code 2.1.353 on, the app is asked before each tool, and refuses what is not in the list or what you did not allow of Slack, whatever your own allow rules say (unless your organisation turned hooks off). An older one [holds less](details.md#what-holds-a-check-back). A check that used a tool outside the list all the same is stopped. It has run by then: the app names it, so look what it changed. The watcher stays off until you press "Resume".
- A ticket's own session is your Claude Code with all of your connectors. The app does not limit it: it can write to Slack or change Jira if you allow it there.
- The app changes a Jira status only when you pick a new one, once for each click, and then shows what Jira says. Claude Code [is held to that change](details.md#the-jira-run-that-changes-a-status).
- An issue in Jira, or a note to yourself in Slack, is made only when you press the button in "New ticket" that says so, once for each press ([more](details.md#a-new-ticket-in-jira-or-slack)).
- Sessions report to a local server of the app that listens on `127.0.0.1` only. Each Claude Code process has a token of its own, so one session cannot post for another by mistake. A program that runs under your user account could read a token, so this is a hurdle and not a lock. The app never reads Claude Code's own session files.
- The Jira API token is saved encrypted with your operating system's secure storage, and never sent back to the window.

## Local-first promise

The app runs on your computer. It has no telemetry, no crash reporting, no update check and no login of its own. Settings → About lists what it connects to.

- **What the app itself connects to.** Nothing by default without Codex on this computer, apart from what a repo's own git hooks do when the app adds a worktree. When you look at a pull request in the Changes tab, GitHub, through your own `gh`: to read it, and to send a review when you press "Send" under it. A ticket that names a pull request and has no changes of its own reads that one when you open the tab, if your `gh` is signed in there. The same goes for a GitHub server of your company that your `gh` is signed in to. Once you save a Jira API token, your Jira site, to read your tickets, to make the status changes you pick and to create the issues you ask for. If you give a repo a setup command, such as `npm ci`, the app runs it in each new ticket worktree, and it connects wherever that command does. The same goes for a clean-up command, which runs in a worktree before it is removed, each time only after a press of yours. Quitting the app [stops them](details.md#setup-commands-and-quitting). If Codex is installed, the app starts Codex's own server for a moment to ask [what is left of its limits](details.md#usage-and-limits), every ten minutes while the app is in front and when you open the card, and Codex connects to its service for that. Theme files and prompt packs never cause a connection.
- **What goes to Anthropic.** Whatever Claude Code reads, as in the terminal. The beginning of each open ticket, to look for [tickets about the same work](#tickets-about-the-same-work), until you turn that off. For a check that is [all it reads](#the-watcher): private channels, group conversations and direct messages only if you allow them. For a ticket it is its text, once you send the draft, with the requests that wait in its attached Slack threads, and all you do in that session. Its title and link go along with the first message you send, even if you delete the draft, and so do a Jira ticket's acceptance criteria. The title of a Slack ticket is the sender and the beginning of the message. An answer that you write under a Slack conversation goes to Slack through Claude Code, so Anthropic gets its text too, and nothing else of the conversation. So does a note to yourself, and without an API token a new Jira issue with what Jira wants for it.
- **Where messages are kept.** The app saves messages from Slack and Teams and Jira texts as plain files in its data folder, with [a log of each session](details.md#the-session-log): your prompts, Claude's last messages and what each tool call was given, which can be what Claude wrote into a file. It writes these files for your user account alone. They stay: the app cannot delete a ticket. Before it merges tickets it copies them (`tickets.bak-…`), and keeps the oldest copy and the three newest. Claude Code keeps the conversation of each ticket session in its own history, with the message or description it began with. From Claude Code 2.1.352 on a check leaves no transcript there; before that, each leaves one of all it read.
- **Links** that you click, to Jira, Slack and Teams and inside messages, open in your browser.
- **Spellcheck** is off on Linux, where Electron would download its dictionaries from a Google server. macOS uses its own.
- **Attribution.** What Claude Code adds to commits and pull requests in ticket sessions (Co-Authored-By, "Generated with Claude Code", a session link) follows your own Claude Code setting. Settings → About can turn it off. With Claude Code older than 2.1.353 it shows how to do that yourself.
- **Updates.** The app never updates Claude Code for you, and never restarts while a ticket session is running. It tells you once when the version has changed.
