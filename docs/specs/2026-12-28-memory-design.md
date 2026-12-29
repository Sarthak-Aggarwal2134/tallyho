# Claude's memory: how full it is, and what it knew before it was shortened

Status: agreed on 21 December 2026 ("a context meter", "pre-compact checkpoint"), go-ahead for building on 28 December. What is decided below is the builder's side of it and can be corrected.

## What the user sees

**The meter.** In the ticket's header, after the model and the effort: a short bar with "Memory 34%". Before a session has said anything it reads "Memory: not known yet", so the place can be found. Quiet; amber from 70%, red from 85%, never by colour alone. (First 75% and 90%, changed on 28 December: by its documents Claude Code shortens at about 367,000 of 400,000, which is 92%, so red would have come only just before.) A press opens a small card in plain words: "Claude holds about 340,000 of 1,000,000 tokens of this conversation. When it is nearly full, Claude Code shortens it to a summary and may forget details." It also says how old the number is.

**The checkpoint.** When Claude Code shortens a conversation, a line stands under the header: "Claude's memory was shortened at 14:20. See what it knew." It leads to a dialog with:
- the commands that ran in this conversation, the latest first, each with how it ended;
- the ways that were not taken and why, and the ideas, as the summary had them;
- the summary that Claude goes on with, folded ("What Claude kept").

The line goes when it was read or closed. The card of the meter keeps the way to the last five.

## Where the numbers come from

Measured on 28 December 2026 with Claude Code 2.1.358:

- The body of `PreToolUse`, `PostToolUse`, `PermissionRequest`, `Stop` and `Interrupt` has `context_window: { context_window_size: 1000000 }`. It is the size and not what is used (docs: from 2.1.345).
- What is used stands in the record of the conversation. `lastUse()` in `src/main/side/mainTranscript.ts` reads it already, with all its care: anything unexpected means "not known".
- `PreCompact` (`trigger`: `manual` or `auto`) and `PostCompact` (also `compact_summary`) come as http hooks, and `{}` as the answer changes nothing. After a `/compact` they came 6 s apart.

**The hundred percent** is where Claude Code shortens, when that is known: `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, else `modelSettings.<model>.autoCompactWindow`, else `autoCompactWindow` in the user's Claude Code settings, never more than the size of the model's window. The app only reads them. Without any of them it is the size of the window, and the card says "Claude Code may shorten it earlier".

Changed on 28 December: when it is certain that nothing is set (or "auto") and shortening is on, and the body says 1,000,000 or more, the hundred percent is 400,000, where Claude Code usually shortens such a conversation by its documents (page "Model configuration"). Otherwise the meter would stand at 37%, and grey, when it happens. It goes by the size, and only for a name that is plainly one of Claude's: a model with `[1m]` and a gateway's alias are shortened near their whole size by the same page. The header says "Memory about 85%". A conversation that already holds more was not shortened there: then the whole size counts. So it does when settings of the repo or of an organisation, which go before the user's, say something of it.

## What must be true

- **Unknown stays unknown.** No number from a guess about a model's name. Right after a shortening it says "just shortened" until Claude has answered again.
- **It costs nothing to look.** The record is read when a turn ends, when a session is taken up again, and at most every 30 seconds while the ticket is on screen and Claude works. Never for all tickets at a time.
- **The app never stands in the way of a shortening.** The hooks have the short limit of the log's hooks, no `onFailure`, and are always answered with `{}`. A checkpoint that cannot be saved is a note in the app and nothing else.
- **What is saved is bounded:** five checkpoints for a ticket, 200 commands each, the summary at 60,000 characters, and what was cut is said. A file of its own in the ticket's folder; one that cannot be read is not written over, and fields of a newer version stay.
- **A shortening is no turn.** The status of the ticket, its clock and its helpers do not change by these events.
- **Nothing is sent to Claude.** The checkpoint is for the user.
- **Text of others** is React text only.

## Not now

Giving the checkpoint back to Claude, a button that types `/compact`, the memory of helpers, a sign in the sidebar.
