# A port for each ticket, and taking over a session that is there already

Status: agreed on 21 December 2026 ("worktree setup and ports", "import from Claude Code's own Agent View"), go-ahead for this group on 28 December. What is decided below is the builder's side of it and can be corrected.

## Part 1: a port of its own

**Why.** Two tickets that both start a dev server on 3000: the second fails, or the user looks at the code of the wrong ticket.

**What the user sees.** In the ticket's header, once it is started, "Port 41020". While something listens there it is a button that opens `http://localhost:41020` in the browser. In Settings, at each repo: "Name of the variable with the port", `TD_PORT` at first, and "Clean-up command", empty at first.

**How.**

- Each ticket has one number for good, from 41000 on in steps of ten, so that a server may use the few next to it. It is kept in the ticket.
- The session, the setup command and the clean-up command get it in the environment, under the name of the setting. **Not as `PORT` by itself:** everything that a session starts would take it, tests and tools among them. Whoever wants that writes `PORT` into the setting.
- One line of the system prompt tells Claude which port is this ticket's and to use it for a server that it starts. A conversation that began before keeps its old prompt until it is shortened; the variable is there all the same.
- Before a launch the app looks whether the number is free on this Mac. If something of nobody's listens there, the ticket gets the next free one and the header says so once. **The app never ends what listens there.**
- "Something listens" is asked only while the ticket is on screen, at most every 10 seconds, by a try to connect to 127.0.0.1.
- The clean-up command runs in the worktree when the user removes that by the app, before it goes, with the same care, time limit and window as the setup command. When it fails the user is asked whether to remove the folder all the same.

## Part 2: taking over a session

**What the user sees.** In "New ticket" a third way: **From a Claude Code session**. It lists the sessions that Claude Code knows on this Mac and no ticket has: name, folder, since when, at work or not. A press makes a ticket with that name, that folder and that conversation.

**Where from:** `claude agents --json`, Claude Code's own list for scripts: `sessionId`, `cwd`, `name`, `kind`, `status`, `startedAt`, `pid`. It is asked when the user opens that way and by "Look again", never by itself.

**Measured on 28 December 2026 with Claude Code 2.1.358:**

| Tried | What came |
| --- | --- |
| The same conversation taken up by a second process while the first has it open | It works, without a word of warning, under the same id. **The open one never hears of what was said in the other** |
| A run with `-p` | Is not in the list |
| Taken up from another folder than it began in | It works, with everything that was said |

**So:**

- **A conversation that is open somewhere else is not taken up.** The ticket is made and says "Still open in another terminal. Close it there, then press Resume." Resume asks the list again and refuses while a process of somebody else has that id. If the list cannot be read, the user is told that nobody knows, and may go on by a second press.
- The same guard helps every Resume of today, as a user can have taken up a ticket's conversation by hand.
- **Its folder is not the app's.** It may be a worktree that the user made, the main checkout, or no repo at all. The app starts there as the user did, with his own permission mode, and never offers to remove, restore or clean up that folder. Without a repo the tabs that need git say so in one sentence (`repoProblem()`), and there is no warning about the same file.
- A main checkout is opened by the app only in plan mode today, as a new ticket must not work there unseen. A session that the user himself runs there goes on as it is; its header says "In your main folder".
- What was before is not in the app's log: the tabs begin at the take-over, and say so. The conversation is whole in the terminal. Its system prompt stays the old one until Claude Code shortens the conversation.
- The names and folders of the list are private: they are shown and not logged, and of a session that is not chosen nothing is kept.

## Not now

Sessions in the cloud or on another Mac, conversations that ended long ago, taking over a session without closing it.
