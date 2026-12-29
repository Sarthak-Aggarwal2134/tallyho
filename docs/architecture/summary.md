# The summary: what Claude tells of a change

## What it does

Claude's session tells the dashboard what it did and why: five short texts, a list of the changed files, what the change affects, its story, the ways to solve it and the ideas behind it. This page covers what Claude is asked for and what is saved of it. The pages that show it are Why / Impact ([window.md](window.md)) and the Graph tab ([agents-and-graph.md](agents-and-graph.md)).

## Files

- `src/shared/summary.ts`: the types, the limits, what `update_summary` takes (`summaryInputSchema`) and what is read from a file (`ticketSummarySchema`).
- `src/main/testing/notes.ts`: saves what came and keeps the rest (`saveSummary()`).
- `src/main/testing/fitSummary.ts`: what is saved otherwise than it came, and what Claude is told of that (`fitSummary()`).
- `src/main/claude/prompts.ts`: the lines of the system prompt about a change (`IMPACT_LINES`, put in by `ticketSystemPrompt()`). `src/main/claude/impactSkill.ts`: the skill `trace-impact`. `src/main/server/mcpTools.ts`: the tool's own text.

## How it works

1. **Claude is told three times,** each for another reader. The prompt is short, as every session pays for it, and says when to use the skill and what must not go wrong. The skill has the whole way of working and is read only after a change. The tool's text with its schema is all that a resumed conversation is sure to have, so each rule stands there too. The prompt has none of it with No repo copy.
2. Claude calls `update_summary` with any of the fields; the first call needs the five texts. A list is always sent whole, and a field that is left out stays as it was.
3. The schema refuses a place or a story that says nothing. A way or an idea that cannot be read costs only itself: `fitSummary()` leaves it out and says so, and a list of which nothing can be read stays as it was. It forgives what can be left out: a field of another kind counts as not there, and an unknown word as the careful one (`afterwards`, `other`, not taken).
4. `fitSummary()` cuts to the limits. Its sentences are the tool's answer, so that Claude can send better ones at once.

5. **How the work stands** (`claims`: tests, committed, pushed) is asked for once, in the tool's own text and in no prompt, and only where the test plan is: a ticket's own session, while `claudeNotes` is on. A check of Slack and Jira does not pay for it. What becomes of it is in [testing-and-exploration.md](testing-and-exploration.md).

## What must stay true

- **What Claude thinks of afterwards never reads as if it had decided something.** A way is `working` only if the conversation shows that it was considered before the decision; in doubt, and when nothing is said, it is `afterwards`. `tests/shared/summary.test.ts`, "the other ways and the ideas"; the words in `tests/main/impactSkill.test.ts` and `tests/main/prompts.test.ts`.
- **No way is made up to fill the list.** One real way is an empty list. "Why not" is the reason that decides it here, and an idea is one that the reader meets again elsewhere, for somebody who does not know the code. No code can check these: they are only asked for, in all three places.
- **A change that was undone is sent as empty,** as what is left out stays: the page would go on showing a way that the code no longer goes. Prompt, skill and tool say it in the same words (`NO_CHANGE_WORDS`). `tests/main/prompts.test.ts`.
- **One skill for all of it.** The description of a skill is in the context of every session, and a request names one skill. So the ways and the ideas are its last step.
- **No "safe" without evidence:** such a place is saved as `unclear`, and the answer names it (`fitSummary()`). What the evidence is worth, no code can judge. `tests/main/saveSummary.test.ts`.
- **Nothing is cut without a word.** What is more than the picture can show is cut by `fitSummary()`, and the answer names it and says what to do: of the places the `safe` ones go first, of a situation the middle of each side, as its last step says how it ended, and of the ways the one that was taken stays, then those that were weighed while working. The skill and the schema name the same numbers. `tests/main/saveSummary.test.ts`, "more than the dashboard shows", and "the ways and the ideas that are more".
- **Never more than one way was taken.** When Claude marks several, none is guessed: the list is saved, none of it counts as taken, and the answer names them. It also says so when none is marked. `tests/main/saveSummary.test.ts`, "the ways and the ideas".
- **Places, story, ways and ideas have times of their own** (`affectedAt`, `storyAt`, `waysAt`, `ideasAt`; `TIMED` in `notes.ts`), set only when they are sent. `updatedAt` moves with every other field, so by it an old "safe" would look fresh. A file without them is older: then `updatedAt` is all there is. `tests/main/saveSummary.test.ts`, "the times of".
- **`claims` never makes the summary look fresh,** and never costs it: a call with it alone leaves `updatedAt` as it is, a part that cannot be read costs only itself and is named in the answer, and the code of an earlier word (`claimsOn`) goes with that one. Without a summary it is not kept, which is no error, and git is not asked. Of two calls at once the later one stays. `tests/main/saveSummary.test.ts`, "what Claude says of its tests, commits and pushes".
- **What a newer version wrote stays in the file,** also a word or a field that this one does not know: only what was sent is written over. It is read entry by entry (`ticketSummarySchema`): an unknown `effect` is `unclear`, an unknown `kind` is `other`. A list of which nothing can be read counts as not there, as an empty one says that nothing is affected. `tests/main/saveSummary.test.ts`, "of a newer version".

## Traps

- The request of Refresh (`REFRESH_PROMPT`) is sent to resumed sessions too, where only the tool's own text is counted on. So it names each list by the words of the tool, and `holdsRequest()` knows it again in what the user sent. `tests/shared/summaryRequest.test.ts`.
- A check of Slack and Jira is offered `update_summary` too, so each sentence of the tool's text is paid for there as well. `tests/main/teamsOff.test.ts` holds all the other words of the tool by a fingerprint: only the sentence on these four fields is taken out before.
- "Nobody asked" (the field is not there) and "there is none" (an empty list) are two answers, for places, ways and ideas alike.

## How to check it

- `npx vitest run --project node tests/shared/summary.test.ts tests/main/saveSummary.test.ts tests/main/impactSkill.test.ts tests/main/prompts.test.ts tests/main/teamsOff.test.ts`; `npx vitest run --project node-spawn tests/main/summaryFlow.test.ts`
