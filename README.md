<p align="center">
  <img src="docs/brand/hero.svg" width="100%" alt="Tallyho. See what your coding agents really do. Run them side by side. Understand every change. Trust what was seen, not what was said.">
</p>

<p align="center">
  <a href="#start">Try it</a> ·
  <a href="docs/manual.md">Manual</a> ·
  <a href="docs/architecture/README.md">How it is built</a>
</p>

<p align="center">
  <a href="https://github.com/Sarthak-Aggarwal2134/tallyho/stargazers"><img alt="Stars on GitHub" src="https://img.shields.io/github/stars/Sarthak-Aggarwal2134/tallyho?style=flat&logo=github&logoColor=white&label=stars&labelColor=20305c&color=f5b544"></a>
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-f5b544?labelColor=20305c"></a>
  <img alt="Runs on macOS" src="https://img.shields.io/badge/runs_on-macOS-20305c">
  <img alt="Runs your own Claude Code" src="https://img.shields.io/badge/runs-your_own_Claude_Code-f5b544?labelColor=20305c">
</p>

Tallyho is a desktop app around the Claude Code that you have already: your work from Slack and Jira stands in one list, and each piece of it gets a Claude Code session of its own, in its own copy of the repo and on its own branch. A page beside each session says what is going on, what needs you, and what the change does.

![A board of a change: one example, how it ended before and how it ends now, with the way through the code and what can go wrong](docs/screenshots/board.webp)

![The list of tickets at the left, the page of one and its Claude Code terminal](docs/screenshots/list.webp)

## What you get

- **One list of what waits for you:** Slack messages, Jira tickets and your own notes, with what needs you first.
- **A place of its own for each piece of work:** a Claude Code session in its own copy of the repo, on a branch that is named the way your team names them. Several run side by side.
- **The same work once:** the app notices when a Slack thread and a Jira ticket are about one thing, and asks whether to join them.
- **What the change does, and not only its lines:** a board with one example, how it went before and how it goes now. Your comments on the lines go back to Claude together.
- **What was seen, not what was said:** whether the tests passed, on this very code.
- **The end of it:** answer in Slack and move the ticket in Jira from the same page. The folder goes once nothing can be lost by it.

## Start

**On a Mac with an Apple chip:** get the `.dmg` of [the latest release](https://github.com/Sarthak-Aggarwal2134/tallyho/releases/latest), open it and drag Tallyho into Applications. It is not signed with an account of Apple's, so macOS stops it the first time: open System Settings, then Privacy & Security, and press **Open Anyway**. The first screen says whether git and Claude Code are there, and how to get what is missing.

**From the source:**

```
git clone https://github.com/Sarthak-Aggarwal2134/tallyho.git
cd tallyho
npm ci
npm run dev
```

Add a repo. A short tour shows [the way of one ticket](docs/manual.md#the-way-of-one-ticket), from the first message to done, and the **?** has it again. Then write down a task and press Start. [The manual](docs/manual.md) has all that the app does.

## What it needs

- [Claude Code](https://code.claude.com/docs) 2.1.259 or newer, signed in (or set up with an API key or another provider).
- macOS and git. From the source also [Node.js](docs/development.md#what-you-need). On Linux it is early days: from the source it starts and runs on Ubuntu, Debian, Fedora and Manjaro ([how](docs/development.md#on-linux)), but nobody has worked with it there yet. [Say how it goes](CONTRIBUTING.md).
- For Slack, and for Jira without an API token: the Slack and Atlassian connectors in your Claude Code.

## What it reads and sends

- **Slack and Jira.** It asks before the first check of Slack. A check is a run of Claude Code on your account and costs, some 24 times in a working day: 0.8 cents on Haiku (one check, by the app's own count), or about $0.18 where Claude has to copy with Sonnet (measured on one person's account). One switch turns it off ([more](docs/manual.md#the-watcher)).
- **What Claude reads goes to Anthropic,** as in your terminal: your tickets and sessions, what a check reads, and the beginning of each open ticket to find [tickets about the same work](docs/manual.md#tickets-about-the-same-work), until you turn that off.
- **What the app connects to itself** is little: your Jira site once you save an API token, GitHub through your `gh` for a pull request, and Codex for its limits if it is installed. A repo's own commands connect where they do. No account, no telemetry, no update check ([all of it](docs/manual.md#local-first-promise)).
- **It never answers for you.** Nothing is sent to Slack, changed in Jira or posted to GitHub by the app without your click. A ticket's session is your Claude Code with the connectors and plugins that you have not turned off for it, and what you allow it there it can do ([more](docs/manual.md#safety)).

The app runs your installed, unmodified Claude Code under your own login, also in the background when it looks at Slack and Jira. Check that this fits Anthropic's terms for your use. It is not made by Anthropic or connected with it; Claude and Claude Code are theirs.

**Taking part:** [CONTRIBUTING.md](CONTRIBUTING.md). A fault of security goes in private, as [SECURITY.md](SECURITY.md) says.

**Licence:** [MIT](LICENSE). The parts of others are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
