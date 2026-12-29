# Security

## Report a fault privately

Do not open an issue for it. On GitHub, open the repository's **Security and quality** tab (it can sit behind the **⋯** menu) and press **Report a vulnerability**. Only the maintainers see the report. Say what you did, what happened and what you expected, with invented data: leave out real messages, ticket keys and tokens.

This is a project of volunteers. No time to answer is promised. Fixes go into the newest version only.

## What the app can reach

The app runs your own Claude Code under your login, with your user account's rights.

- **A ticket's session** is your Claude Code in a terminal, with all connectors and plugins that you have not turned off for it. What you allow there it can do. The app does not limit it.
- **A check of Slack or Jira** is a run of Claude Code with a short list of tools, by default only ones that read. What it reads goes to Anthropic.
- **The app itself** connects to your Jira site once you save an API token, to GitHub through your `gh`, and to Codex for its limits if it is installed. A repo's own commands connect where they do.
- **On your computer** it keeps messages, ticket texts and session logs as plain files in its data folder, and listens on `127.0.0.1` for its sessions.

The [README](README.md#what-it-reads-and-sends) and the manual's [Safety](docs/manual.md#safety) and [Local-first promise](docs/manual.md#local-first-promise) have all of it.

## What counts as a fault of security here

- Text written by others (a Slack or Teams message, a Jira ticket, a file of a repo, a theme file, the name of a branch) that becomes an instruction to Claude without your doing, or reaches a terminal, a path or HTML uncleaned.
- Something that is sent, answered or changed for you without your own click.
- A check that can use a tool that is not in its list.
- Another machine, or a page in a browser, that can talk to the app's local server.
- A key or token of yours that is written where it need not be, or shown in the window.

## Known limits

- A program that runs under your own user account can read what you can, also the token of a session. The local server's token is a hurdle and not a lock.
- A request to Claude to keep something out of a branch name, a commit or a pull request is a request, not a lock.
- The download is not signed with an account of Apple's.
