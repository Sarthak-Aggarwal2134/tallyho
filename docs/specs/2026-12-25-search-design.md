# Search in tickets, and in all of Slack and Jira

Asked for on 25 December 2026: "we should add a search as well for slack and jira".

## 1. In the app: at once, and free

⌘K searches the tickets, as today, by key, title, people, channels and every message.
- **Filters** in the open search: All, Slack, Jira, Manual, with the number of hits of each. Tab or a click changes them; typing `slack:` or `jira:` at the beginning does the same.
- **Why it was found:** below the title the sentence that holds the words, with the words marked, who wrote it and when. For a hit in the title alone no second line.
- Several words: a ticket has to hold each of them, in any order and place. Words in quotes stand together.
- Enter opens the ticket, and at the message that was found, which glows once.
- Done and merged tickets are found too: a done one says so, a merged one leads to where it went.
- 1,000 tickets with 30 messages each: under 30 ms for each key.

## 2. Outside the app: by a click

At the end of the hits: **"Search all of Slack"** and **"Search all of Jira"**. Never by typing alone, never by itself.

| | How | What it takes |
| --- | --- | --- |
| Jira with an API token | the app asks Jira itself, `text ~ "words"` | a second or two, free |
| Jira without a token, and Slack | one background run of Claude Code makes one search | about half a minute, and some of the usage limit. The button says so before the click |

- **The app reads the tool's own answer from the stream,** never the model's words about it. So each text stands as Slack or Jira gave it.
- **The guard** lets through one search and nothing else, with exactly the words that were typed. For Slack it keeps to the user's own answer: all, public channels only, or no Slack at all, and then the button says why it cannot.
- One search at a time. "Stop" ends it. It never runs beside a check and never delays one: a check that is due waits until it is over, at most two minutes.
- **Hits:** up to 20, newest first, who, where, when, the text, "Open in Slack" or "Open in Jira". One that is a ticket already says so and opens it. **"Make a ticket"** makes one from the hit, by the way that every report takes, so nothing is there twice.
- Nothing of it is saved but the tickets that the user makes.
- Words that a user types are data: they are quoted for JQL and for Slack's search, so they cannot become a filter or an instruction. In the prompt they stand as data as well.

## Proof

Tests first. For the guard: another query, a second search, another tool, a private search with the answer "public channels only". For the reader: the real form of Slack's answer (`docs/architecture/watcher.md`, Traps) and of Jira's old and new connector. In the preview with real keys. One real search in Slack is made by the user's own click.
