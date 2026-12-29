# Usage: what is left of the limits, of Claude and of other providers

Status: asked for by the user on 27 December 2026 ("add above the settings button, the usage stats ... how much limit is remaining etc from claude and other providers at the same time"). First on the list of 21 December ("Usage and limits, with pacing").

## What he sees

In the icon rail, right above Settings, one small ring for each provider that has something to say. It shows how much is **left** of the limit that is nearest to its end, with a number for a screen reader and in the tip. Quiet as long as there is plenty; amber from 20% left, red from 5%, and never by colour alone.

A press opens a small card with one part for each provider:
- each limit by its name ("5 hours", "This week"), a bar, "67% left", and when it starts again, in his own time ("today 16:50", "Mon 14:30");
- pacing, only when it can be told from at least two readings of the same window some time apart: "At this pace it is used up at 15:40, before it starts again." Otherwise nothing, never a guess;
- how old the numbers are. Older than an hour they are drawn pale and say so. A window whose end has passed says "Has started again", not the old number;
- a provider that is on this Mac and cannot be read says why in one sentence. One that is not installed is not in the card, only as one line at the end: "Codex shows up here once it is installed."

## Where the numbers come from

| | Source | Cost |
|---|---|---|
| Claude | `rate_limit_event` in the output of every `claude -p` that the app runs anyway: the background checks, the side conversation, Jira and Slack calls. Tried on 27 December with 2.1.358 on a Team plan: `rate_limit_info.unifiedWindows.{five_hour,seven_day}` with `utilization` (0 to 1), `resetsAt` (seconds) and `status` | none, and **no run is made for it** |
| Claude, further on | the `rate_limits` of a status line, which Claude Code gives to subscribers after the first answer of a session (statusline docs: Pro, Max, Ultra). Not used now: it would take the place of a status line that the user has set | none |
| Codex | `codex app-server`, method `account/rateLimits/read`: `primary` and `secondary` with `usedPercent`, `windowDurationMins`, `resetsAt` (codex docs). Read when the card is opened and at most every 10 minutes while the app is in front | none |
| Google | The Gemini CLI was replaced by the Antigravity CLI (`agy`) in June 2026. It shows limits only in its own `/usage`. No documented way for another program is known, so the card says that and guesses nothing | |

Neither Codex nor `agy` is on the user's Mac, so both are built against their documents and a stand-in, and this is said in the report. The app asks for no key and reads no sign-in file of any provider.

## Built so that another provider is one file

`src/main/usage/` has one small reader for each provider with the same answer: `{ provider, windows: [{ name, left, resetsAt }], at }` or a reason. The desk keeps the last answer of each in `usage.json` in the data folder, so that the ring is there after a start.

## Working with Codex and Google's tool as a whole

This is the first step only. That a ticket runs with another tool than Claude Code needs a design of its own: today the hooks, the plugin, the prompts, the resume and the tools of a session are Claude Code's.

## Approaches

- **Take it from what runs anyway (chosen):** no cost, and no private interface.
- **Ask Anthropic's usage address with the sign-in of Claude Code:** always fresh, but it is not documented, and the app would have to read the user's sign-in.
- **Count tokens in the records of sessions:** knows what was used here and not what is left of a limit.
