<p align="center">
  <img src="docs/brand/hero.svg" width="100%" alt="Tallyho. See what your coding agents really do. Run them side by side. Understand every change. Trust what was seen, not what was said.">
</p>

<p align="center">
  <a href="#start">Try it</a> ·
  <a href="docs/manual.md">Manual</a> ·
  <a href="docs/architecture/README.md">How it is built</a>
</p>

<p align="center">
  <img alt="Runs on macOS" src="https://img.shields.io/badge/runs_on-macOS-20305c">
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-f5b544?labelColor=20305c"></a>
  <img alt="No account, no telemetry" src="https://img.shields.io/badge/no_account-no_telemetry-f5b544?labelColor=20305c">
</p>

## Claude says it is done. Is it?

Tallyho is a Mac app around the Claude Code you already have. Each ticket gets its own session on its own branch, and beside each session you see what the app saw: which tests ran, what changed, who waits for you.

Three sessions are open. One has waited ten minutes for your answer. One says all tests pass. One has changed nine files. **Which is which?**

![The list of tickets at the left, the page of one, and its Claude Code terminal below](docs/screenshots/list.webp)

## Four questions it answers

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/claude.webp" alt="The list, with what needs you first, and the Claude Code terminal of one ticket"><br><b>Who needs you?</b> Slack messages, Jira tickets and your own notes in one list. What needs you comes first.</td>
    <td width="50%" valign="top"><img src="docs/screenshots/tested.webp" alt="The Testing tab: tests passed on this code, and Claude says it is pushed, but one commit is not on the server"><br><b>Did the tests really pass?</b> The app watches the test runs that Claude makes on this code. Where Claude says more than the app saw, you see both.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/screenshots/people.webp" alt="What people get: two situations of a change, each with an example, what is sent back and what is kept"><br><b>What will people get?</b> Press a button before you merge, and Claude follows about twelve situations through the code of the change. It finds some of what would go wrong, not all of it.</td>
    <td width="50%" valign="top"><img src="docs/screenshots/beside.webp" alt="Two tickets beside each other, each with its live Claude Code terminal"><br><b>Can they work at the same time?</b> Up to four live sessions side by side. By default each works in a git worktree of its own, away from your folder.</td>
  </tr>
</table>

**And what did the change do?** One press, and Claude draws it: one example, how it ended before and how it ends now, the way through the code, and what can still go wrong.

![The board of one change: a refund that ended with "card not found" before, and pays 40 euros back now](docs/screenshots/board.webp)

Also:

- **One ticket for one piece of work.** When a Slack thread and a Jira ticket are about the same thing, the app asks whether to join them.
- **Comments on lines.** All of them go into Claude's terminal as one draft. You press Enter.
- **Branch names in your team's form,** suggested from the names that are in the repo already.
- **Answer in Slack and move the Jira ticket** from the same page. The app sends nothing without your click.
- **Fewer tokens.** You choose which connectors and plugins a session starts with.

## Start

**On a Mac with an Apple chip (M1 or later) and macOS 13 or newer:** get the `.dmg` of [the latest release](https://github.com/Sarthak-Aggarwal2134/tallyho/releases/latest), open it and drag Tallyho into Applications. It is not signed by Apple, so macOS stops it the first time: open System Settings, then Privacy & Security, and press **Open Anyway**. The first screen says whether git and Claude Code are there, and how to get what is missing.

**From the source:**

```
git clone https://github.com/Sarthak-Aggarwal2134/tallyho.git
cd tallyho
npm ci
npm run dev
```

Add a repo. A short tour shows [the way of one ticket](docs/manual.md#the-way-of-one-ticket), from the first message to done, and the **?** has it again. Then write down a task and press Start. [The manual](docs/manual.md) covers the rest.

## What it needs

- [Claude Code](https://code.claude.com/docs) 2.1.259 or newer, signed in (or set up with an API key or another provider).
- macOS and git. From the source also [Node.js](docs/development.md#what-you-need).
- **Linux** is early days: from the source it starts and runs on Ubuntu, Debian, Fedora and Manjaro ([how](docs/development.md#on-linux)), but nobody has worked with it there yet. There is no version for Windows.
- For Slack, and for Jira without an API token: the Slack and Atlassian connectors in your Claude Code.

## What it reads and sends

- **Slack and Jira.** It asks before the first check of Slack. A check is a run of Claude Code on your account, and about 24 run in a working day. One costs 0.8 cents on Haiku (by the app's own count), or about $0.18 where Claude has to copy with Sonnet (measured on one person's account). One switch turns it off ([more](docs/manual.md#the-watcher)).
- **What Claude reads goes to Anthropic,** as in your terminal: your tickets and sessions, what a check reads, and the beginning of each open ticket to find [tickets about the same work](docs/manual.md#tickets-about-the-same-work), until you turn that off.
- **What the app connects to itself** is little: your Jira site once you save an API token, GitHub through your `gh` for a pull request, and Codex for its limits if it is installed. A repo's own commands connect where they do. No account, no telemetry, no update check ([all of it](docs/manual.md#local-first-promise)).
- **It never answers for you.** Nothing is sent to Slack, changed in Jira or posted to GitHub by the app without your click. A ticket's session is your Claude Code with the connectors and plugins that you have not turned off for it, and what you allow it there it can do ([more](docs/manual.md#safety)).

The app runs your installed, unmodified Claude Code under your own login, also in the background when it looks at Slack and Jira. Check that this fits Anthropic's terms for your use. It is not made by Anthropic or connected with it; Claude and Claude Code are theirs.

**Taking part:** [CONTRIBUTING.md](CONTRIBUTING.md). Report a security fault in private, as [SECURITY.md](SECURITY.md) says.

**Licence:** [MIT](LICENSE). Third-party parts are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
