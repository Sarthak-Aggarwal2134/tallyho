# Why / Impact: the ways not taken, what helps to know, and a sub-session that answers

Status: approved by the user on 27 December 2026 ("The prototype looks good").

## Why

The user reads what Claude changed and learns little from it: the page has five short texts. He wants to be told, to ask, and to know why other ways were not taken. No wall of text.

## What he sees

1. **The problem and the answer,** in a headline and two or three sentences.
2. **The ways to solve it:** the one taken and up to five others, as roads from one point. One is open at a time: what spoke for it, why not, when it would be right. Each says whether it was **weighed while working** or **thought of afterwards**.
3. **What helps to know:** up to four ideas behind the change, each in two sentences, with "Go one step deeper".
4. **What it means for others:** impact, side effects, undoing it.
5. **A chat beside it:** a sub-session of the ticket's main session. It offers to walk him through, answers, and can ask him a question to check that he understood. "Ask about this" stands at every part. "Hand this to the main session" puts a draft there that he sends himself.

"By change" (per file) stays as the other view.

## The sub-session

- `claude -p --resume <main> --fork-session --no-session-persistence` with stream-json in and out: one process for each open chat, closed after a while without a question.
- It reads and searches only (`Read`, `Grep`, `Glob`, `dontAsk`). The app's call: two sessions that write in one folder would undo each other's work. No plugin and no token of the ticket: its events must not move the ticket's status.
- It is told that it is a side conversation, that it must not go on with the main session's task, and that the main one may be further by now. The panel says up to when it knows; "Bring it up to date" branches off again.
- No transcript is left behind, so the app keeps the chat with the ticket.
- The main session need not run. Without one that was ever started there is no chat, and the page says why.
- Nothing is spent before the first question. Before a first question that is dear, the panel says about how much.

Measured with Claude Code 2.1.358: opened in the middle of a turn, the main session went on undisturbed; first word after 4 seconds, then 2.

| At list price, Opus 5.6 | used within the hour | later |
|---|---|---|
| 60,000 tokens of conversation | a few cents | about $0.50 |
| 115,000 | a few cents | about $0.90 |
| 355,000 | about 10 cents | about $2.80 |

"Later" is what Resume of the main session costs too. The last two rows are worked out from the first.

## The words come from the main session

`update_summary` takes two more lists, `ways` and `ideas`, with limits, cuts and times as `affected` and `story` have. A way that is not marked as weighed while working counts as thought of afterwards. Nobody asks Claude to invent some: none is an answer too.

## Settled for the build

- **Only reading, tried on 27 December with allow rules for everything in the settings:** with `--tools Read,Grep,Glob` there is no Write, Edit or Bash, also none for helpers. But a tool of an MCP server that the settings allow **did run**: `--strict-mcp-config` without a `--mcp-config` leaves no server, so it is always passed.
- **Cost, measured again:** right after a turn of the main session, a fork with three tools and another prompt read 86,000 tokens from the cache and wrote under 5,000.
- **No sums of money in the panel.** Prices change and many users have a plan. It says how many tokens have to be read first, and that Resume costs the same.
- **What an answer brings beside its words** stands in one last line of it, `<panel>{"choices":[...],"next":[...],"forMain":"..."}</panel>`, each part optional. The app takes the line out, while it is being written too. One that cannot be read is left out, and the answer stays. A press on a choice or on a next question sends its words as the user's own question.
- **"Hand this to the main session"** stands only under an answer with `forMain`, shows these words before, and types them as a draft. The user can change them there and presses Enter.
- **Before anything was said** the panel offers fixed questions: "Walk me through it", "Why this way and not another?", "What could go wrong?", "Check whether I understood it". They work for any ticket with a conversation, also without a summary.
- **A summary from before this version** has no `ways` and no `ideas`. Its five texts fill the page as they are, and in the place of each missing part stands what belongs there with "Ask Claude for it", the request that Refresh and the Graph tab use.
- **Where the five texts go:** `what` is the headline, `why` the lead, `impact`, `sideEffects` and `architecture` stand under "What it means for others", each with its details and files.

## Approaches

- **A sub-session (chosen):** knows all that the main one knows.
- **Questions typed into the main session:** free of a second process, but they stop its work and fill its memory.
- **A fresh session with the diff alone:** cheaper after a long pause, but does not know what was weighed.
