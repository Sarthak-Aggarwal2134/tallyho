# Usage: what is left of the limits, and what the app itself takes

## What it does

A ring above Settings shows how much is left of the user's limits, one for each provider that has numbers. A press opens a card with each limit, when it starts again and how old that is. Why it was built so: `docs/specs/2026-12-27-usage-design.md`. Below them the card says what the app's own runs of Claude Code took, today and in the last seven days.

## Files

- `src/shared/usage.ts`: the types, and what is judged by them: `nearestWindow()`, `levelOf()`, `isOld()`, `isGone()`, `hasRestarted()`.
- `src/main/usage/reading.ts`: the one answer that each reader gives (`UsageReading`), and `endOf()`.
- `src/main/usage/claude.ts`: the line of Claude Code (`readRateLimitLine()`), and the hand-over (`hearLine()`, `onClaudeUsage()`).
- `src/main/usage/codex.ts`: asks `codex app-server`. `src/main/usage/google.ts`: only whether `agy` is there.
- `src/main/usage/desk.ts` (`createUsageDesk()`): the last answers, in `usage.json`, and when the others are asked. `src/main/usage/pace.ts`: what is kept of each limit, and `usedUpAt()`.
- `src/main/usage/meter.ts` (`startMeter()`, `onAppRun()`): what one run took, from its own output. `src/shared/prices.ts`: list prices. `src/main/usage/appRuns.ts` (`createAppRuns()`): one line for each run in `app-usage.jsonl`. `src/shared/appUsage.ts`: the kinds of runs (`RUN_KINDS`) and the sums (`appUsage()`).
- `src/main/usage/usageIpc.ts`: the window's three calls.
- `src/renderer/src/usage/`: `UsageButton.tsx`, `UsageRing.tsx`, `UsageCard.tsx` in the frame of `src/renderer/src/shell/ButtonCard.tsx`, `AppUsagePart.tsx` in it, every sentence in `usageWords.ts`, and `usageStore.ts`. The look: `src/renderer/src/styles/usage.css`.

## How it works

1. **Claude.** Every run of the app in the background goes through `startHeadless()`, which gives each line to `hearLine()` first. A `rate_limit_event` becomes a reading for the desk. Whoever reads the output of a run in another way calls `hearLine()` with each line, as the side conversation does (`sideDesk.ts`).
2. **The others** are asked by the desk: when the card is opened, once a minute at most (`AGAIN_MS`), and every ten minutes (`EVERY_MS`) while the app is in front and somebody uses the Mac (`whoLooks()` in `alertService.ts`, a minute without a key or a move is nobody). When its time comes while the Mac is idle, the desk looks each minute whether somebody is back, as no event tells of that, and starts nothing until then. While the app is behind another or the screen is locked no timer runs: a focus or an unlock (`front()`) brings it back.
3. **Codex** gets one process for each reading, through `runCommand()` with `isAsked`: `initialize`, `initialized`, `account/rateLimits/read`, and then its whole group is ended. After 20 seconds it is ended anyway.
4. The desk joins what is new to what it knows, saves it, and tells the app's window. A small window hears nothing of it.
5. The ring takes the limit with the least left that has not started again. From 20% its number stands below it.

6. **What the app itself takes.** `startHeadless()` needs to be told what a run is for (`kind`) and has a meter for it, and the side conversation has one for each of its processes. The meter reads the tokens of each message, once by its id with the highest numbers seen, and at the end what Claude Code itself says: that counts before its own sum, with its price. A run that the app ends has no such last line, so its price is `priceOf()` of each request. One line goes to `app-usage.jsonl`: when, how long, what for, the model, the four kinds of tokens, the dollars, how it ended. The card asks for the sums when it is opened.

**Another provider** is one file with a `UsageReader`, its name in `PROVIDERS`, and a sign in `UsageRing.tsx`.

## What must stay true

- **No run of Claude Code is made for this,** and a reading makes no check fail or wait. `hearLine()` never throws, and saving is the desk's own affair. `tests/main/claudeUsage.test.ts`, `tests/main/usageRuns.test.ts`
- **Every run in the background is heard.** Whoever writes the arguments of one uses `startHeadless()` or `hearLine()`. `tests/main/claudeUsage.test.ts`
- **Only a line of Claude Code itself counts.** The same words in a Slack message stand inside a result, and are nothing. The same file.
- **Codex is asked for the limits and for nothing else,** and nothing of it stays behind, whether it answers, hangs or ends by itself. `tests/main/usageRuns.test.ts`
- **Codex stands in Settings, About, among what the app connects to,** as soon as it is found (`networkList()`, `CODEX_CONNECTION`), since the app starts it without a click. `tests/main/networkList.test.ts`
- **No sign-in file and no key is read.** Codex reads its own.
- **Only the app's own runs are counted,** never a session of the user's, and the card says so. In the side conversation `total_cost_usd` has the price of the ticket's session in it, so there only `modelUsage` counts, which goes up for as long as the process lives. `tests/main/appRuns.test.ts`, `tests/main/sideDesk.test.ts`
- **Every run has a kind.** The types ask for it, so a new one cannot be left out. A kind without a name in `KIND_NAME` does not build.
- **No word of any content is in the file:** numbers, words of the app's own, and a model name checked by its pattern. `tests/main/appRuns.test.ts`
- **A damaged line stops nothing and stays,** as does one of a newer version. A file that cannot be read is left alone. It holds the newest 6,000 lines or a few more, which is more than a week also with a check every five minutes. None goes for its age: a clock that is ahead for a moment would take all of them. The same file.
- **A price is only one that somebody has named:** Claude Code, or the list for exactly that version. Else there are tokens alone, and the card says how many runs have no price. `tests/shared/prices.test.ts`, `tests/renderer/appUsage.test.tsx`
- **A limit that refuses has nothing left** (`status: rejected`), whatever number stands beside it: `isUsedUp`, and the words "used up". A 0 of Codex is a rounded number and stays "0% left". `tests/main/claudeUsage.test.ts`
- **When Codex says that nothing more may be used, that stands above its numbers** (`stopped`), and its ring is empty. It takes only Codex's own yes to end it: no percentage, no end that has passed, and not a `null`, which means "unavailable". An older Codex, which does not have that word at all, is taken by the limits it calls reached. With credits left the words are others, as Codex may go on. `tests/main/usageRuns.test.ts`, `tests/main/usageDesk.test.ts`, `tests/renderer/usage.test.tsx`
- **An unknown limit gets no name.** It is left out and counted. `tests/main/claudeUsage.test.ts`, `tests/main/usageRuns.test.ts`
- **A pace is never a guess:** two readings of the same stretch, far enough apart (`APART_MS`), with at least 5 points of use between them (`LEAST_USE`), as the numbers come in whole percent. `tests/main/usageDesk.test.ts`
- **No number of a stretch that is over,** and an old one says its age. Without a known end a number is there for as long as its limit lasts (`lasts`, `isGone()`), and an hour if that is not known either. One that was read ahead of the clock, which was set back, has no age and counts as old (`isAhead()`). `tests/renderer/usage.test.tsx`
- **It has one name wherever it is shown:** "Usage and limits" (`USAGE`). Without numbers it says which run brings them, and promises no check while none runs (`noNumbersWords()`); of Google's Antigravity, which gives none, nothing is promised. `tests/renderer/usage.test.tsx`
- **Nothing is told by colour alone.** Each provider has a sign, and a low ring its number, in the colour of text. `tests/renderer/usage.test.tsx`, `tests/themeContrast.test.ts`
- **No alarm, no banner and no resume comes from here.** That is a step of its own.
- **What `usage.json` holds in another shape is never replaced:** the whole file, all of one provider (the user is told of these two), or one limit in its list. Fields that are not known stay, those of a limit too, and a field of this version that is no longer told goes. `tests/main/usageDesk.test.ts`
- **A time outside of the years 2001 to 2100 is none** (`endOf()`, and the schema of the file). `Intl` throws at some of them, and the window would be empty. `tests/main/claudeUsage.test.ts`, `tests/main/usageDesk.test.ts`

## Traps

- **A run without a single token leaves no line,** such as a check of Teams that ends before a model is asked.
- **An ended run may have taken a little more than is counted:** what was on its way is not in its output, and the lines of a message may come before its last number of written tokens. Not looked at with a real run.
- **Haiku 5.5 costs five times as much** in a request with more than 100,000 tokens in it (`LONG` in `prices.ts`). An older version of a name costs something else. Whoever looks the prices up anew changes `PRICES_FROM` too.
- **Tab in the card** goes to its buttons and to `summary` (`ButtonCard.tsx`): another thing to press needs its name there.
- **`resetsAt` of Codex:** its documents say seconds in one place and milliseconds in another. `endOf()` takes both.
- **An older Claude Code names one limit in each line,** and often not how much is used. Such a reading `isPart`: the other limit stays, with its own age.
- **An answer that names no known limit** takes none away: the old numbers stay with their age.
- **Two sign-ins of Claude look like one:** the line does not say whose limits it tells of. If both have a limit that ends within 5 minutes of the other's, a pace can come from two accounts.
- **A run that the app ends early** may be gone before that line comes. Then the next one brings it.
- **Codex can be renewing its sign-in when its time is over.** So it gets a polite signal first, and a second to end.
- **The card is no menu and no modal dialog.** What asks for those two, such as `useLeave()`, knows it by `data-of-sidebar`.
- **In the small window's header** two rings with numbers need 401 px. Below that "New ticket" goes to a line of its own (`shell.css`), at 360 and at 320 px too. Measured in Chrome, as jsdom has no layout.
- **At 900 px, beside a Mac's traffic lights, two rings with numbers are wider than the title bar's side.** The search gives way (`usage.css`). The preview has no traffic lights: add `has-traffic-lights` to the bar to see it.
- A test run (`TD_E2E`, `TD_SMOKE`, `TD_SCREENSHOT`) looks for no other provider, or it would start the user's own Codex.

## How to check it

- `npx vitest run --project node tests/main/claudeUsage.test.ts tests/main/usageDesk.test.ts tests/main/appRuns.test.ts`, `--project node-spawn tests/main/usageRuns.test.ts`, `--project renderer tests/renderer/usage.test.tsx tests/renderer/appUsage.test.tsx`
- The preview with `?usage=three`, `low`, `old`, `again`, `stopped` and `none`: in the rail, with the sidebar hidden, and at 420 px.
- Never tried with a real Codex or a real `agy`: neither was on the Mac where this was written.
