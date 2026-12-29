# Claude's memory: how full it is, and what it knew before it was shortened

## What it does

The header of a started ticket says how much of its conversation Claude holds. When Claude Code makes a conversation shorter, the app keeps what Claude knew until then: the commands with how each ended, the ways that were not taken, the ideas, and the summary that Claude goes on with. It is for the user alone, and nothing of it goes to Claude. Why it was built so: `docs/specs/2026-12-28-memory-design.md`.

## Files

- `src/shared/memory.ts`: the types, the limits, and what is judged by them: `percentOf()`, `levelOfMemory()`, `untold()`.
- `src/main/memory/memoryDesk.ts` (`createMemoryDesk()`): decides everything: when a record is read, what is known by it, and what is kept of a shortening.
- `src/main/memory/limit.ts`: where the user's own Claude Code shortens, from the environment and the user's `settings.json` (`limitIn()`), and the hundred percent that comes of it (`hundredOf()`). `src/main/memory/otherSettings.ts` (`othersMaySet()`): whether settings that go before the user's say anything of it.
- `src/main/memory/checkpoint.ts`: what goes into a checkpoint, from the log (`commandsOf()`), the ticket's summary (`thoughtsOf()`) and the hook's body (`summaryIn()`).
- `src/main/memory/files.ts`: the two files in the ticket's folder, `memory.json` (the last reading) and `checkpoints.json`.
- `src/main/claude/transcript.ts` (`readUse()`): what the conversation held with Claude's last answer, from the end of Claude Code's record.
- `src/main/claude/ownHelpers.ts` (`createOwnHelpers()`): tells Claude Code's own helpers from real ones, before an event is written down.
- `src/main/memory/memoryIpc.ts`: the window's calls. What changes is told to the app and to the ticket's own window. `src/renderer/src/memory/`: the meter with its card, the line, the dialog, and every sentence in `memoryWords.ts`. The look: `src/renderer/src/styles/memory.css`. The frame of the card is that of the limits (`src/renderer/src/shell/ButtonCard.tsx`).

## How it works

1. **The size.** From 2.1.345 on the body of most hooks has `context_window.context_window_size` and `model`. The server hands each body to the desk along with its event (`onEvent()`), and the last size of the main Claude is kept with its model.
2. **What is used** stands in the record alone. The desk reads it a second after a turn has ended (`BEHIND_MS`, as Claude Code writes it a little late), when a process of the ticket has started, and while the window says that the ticket is on screen (`look()`): then every 30 seconds at most (`AGAIN_MS`, and a call that comes a little early counts), and only while the main Claude works. At rest such a look reads the settings alone, so that a new `/autocompact` shows when the ticket or the card is opened. Up to four columns can be on screen, each with its own 30 seconds.
3. **The hundred percent** is `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, else the size of this model in `modelSettings`, else `autoCompactWindow`, and never more than the model holds (`own`). When it is certain that none of them is set, or "auto", the hook says 1,000,000 or more, and the model is plainly one of Claude's, it is 400,000, where Claude Code's documents say that it usually shortens such a conversation (`usual`): the header then says "about". In every other case it is all that the model holds (`unknown`), and the card says that Claude Code may shorten it earlier.
4. **A shortening** is two hooks, `PreCompact` and `PostCompact`, and two events of the log, `memory-shortening` and `memory-shortened`. At the first one the checkpoint is taken, at the second it gets its end and the summary. If only the second comes, or five that were done left no place for it, it is taken then, with what the log had when it began.
5. The line under the header tells of the latest one that is over, until it was read or put away (`isRead` in the file). The card of the meter has the last five. A window that had the terminal alone reads all of it anew when it has the page again (`readAnew.ts`).

## What must stay true

- **What is not certain is not known.** No size from a model's name, none of a helper, none of another model than the one that answered, none smaller than what is used. After a change of the model it waits for the next answer. With `/clear` and `/resume` inside a session the number goes at once, though the ticket names the old conversation until the next message. `tests/main/memoryDesk.test.ts`, "how full it is".
- **The user's settings are read and never written,** and a value that may mean something else is not used, nor is the next one in its place: a short name such as `opus`, a setting below 100,000 (the variable is taken as 100,000 then, as the documents say), a share of the size (`CLAUDE_AUTOCOMPACT_PCT_OVERRIDE`). `tests/main/memoryLimit.test.ts`.
- **400,000 stands only where nothing speaks against it.** It goes by the size in the hook's body, and only for a name that is plainly one of Claude's (`isPlainlyClaudes()`): by the documents a gateway's alias, and an older model that holds 1,000,000 only by `[1m]`, are shortened near the whole size. An answer that held more was plainly not shortened there. Settings of the repo, or of an organisation on this Mac, that say anything of the shortening or cannot be read make the user's own uncertain too, and of a profile of a managed Mac only its being there is seen. The same tests, "settings that go before those of the user", and `tests/main/memoryDesk.test.ts`, "is out of what is certain when".
- **Right after a shortening there is no number,** also when the record is behind and still ends with an answer from before: only one that is newer than the shortening counts. The same tests, "right after a shortening".
- **Looking costs nothing.** With 20 sessions at work and one ticket on screen only that one is read. The same tests, "when the record is read".
- **Nobody ever waits for a checkpoint.** Both hooks have the 5 seconds of the log's hooks and no `onFailure`, and are answered with `{}` at once, also when the disk hangs. Nor does a checkpoint wait for settings: no pipe and no device is opened, and after a second (`SETTINGS_MS`) they are not known. `tests/main/memoryServer.test.ts`, `tests/main/claude.test.ts`, "the hooks around a shortening".
- **A shortening is no turn.** The status, the clock and the helpers are the same with and without its events. `tests/shared/status.test.ts`, "Claude's memory made shorter".
- **The summary is in no log.** Neither the event has it, nor the end of Claude Code's own helper that writes it. By the hooks docs that one has an empty `agent_type`, or the name of the agent that the session runs as, which the bodies of the main Claude have too. With that name its last message goes, unless it may be of a real helper: one that made a call, that a call, a message or a Stop names, or that an open call can have started and that only spoke. For the last kind there is no certain sign: a text that reads as the summary is not kept, a long one is cut, and both say so. `tests/main/ownHelpers.test.ts`, `tests/shared/events.test.ts`, and over the real server in `tests/main/memoryServer.test.ts`.
- **`PreCompact` alone does not mean that it was shortened:** Esc or a hook of the user can stop it. Such a checkpoint stays, says that its end was not heard, and has no line. `tests/shared/memory.test.ts`.
- **No command went well unless the log says so for certain** (`COMMAND_ENDS`). The same tests as the desk, "the checkpoint".
- **The ways and the ideas are those of this conversation.** The ticket's summary outlives a `/clear`. Those that another conversation wrote, by the `summary-updated` of the same time, are left out, and the dialog says so. The same tests.
- **What is kept is bounded and says what is missing:** five for a ticket, of which those without an end go first, so that none of them takes the place of one that was done, 200 commands of 500 characters each, 60,000 characters of the summary. The same tests.
- **A file that cannot be read is not written over, and fields of a newer version stay,** as the store does it (`updateNote()`). What cannot be saved is one notice. The same tests.
- **Nothing is told by colour alone.** The header has the number, the bar in a column a "!" from 70% and "!!" from 85%. `tests/renderer/memory.test.tsx`.

## Traps

- **Claude Code shortens a little before its size:** at about 367,000 of 400,000 by its documents. That is 92%, so red begins at 85%, and the meter seldom comes to 100%.
- **The 400,000 can change:** Anthropic sets it for each model. After a new Claude Code look at the page "Model configuration" again. A new kind of Claude counts by its whole size until its name is in `MODELS`.
- **Not seen:** what an organisation sends from Anthropic's server. The word "about" and the card's "usually" stand for that too.
- **The log is read behind the store's own turn** (`settled()`): the events of the last moment are still on their way to the file when `PreCompact` comes.
- **After a start of the app** the meter shows the last reading with its age, from `memory.json`. The record is read again with the next Resume.
- **A second checkpoint of the same conversation has the commands of the first one again,** as far as 200 go: it is what ran in this conversation, and not since the last time.

## How to check it

- `npx vitest run --project node tests/main/memoryDesk.test.ts tests/main/memoryLimit.test.ts tests/main/memoryIpc.test.ts tests/shared/memory.test.ts`, `--project node-spawn tests/main/memoryServer.test.ts`, `--project renderer tests/renderer/memory.test.tsx`
- The preview: SHOP-214 has 34%, APP-57 82%, SHOP-198 was shortened. `?memory=full`, `unknown`, `own`, `off` and `whole` give SHOP-214 another one.
- With a new version of Claude Code: `/compact` in a throwaway repo, and a look at the bodies of the two hooks.
