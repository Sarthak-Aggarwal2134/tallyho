# The change and its impact, as one picture

## Why

The Graph tab hid most of what it was about, and did not explain the rest. Measured on one real ticket (4 changed files, depth 2): 255 pieces of code depend on the change and 36 were drawn; it uses 23 and none was drawn; 242 sat in 22 "+N" bubbles that do not open, and "Show more" ends at 240. The boxes are function names, too small to read once the picture fits. "Change by change" shows only the files Claude wrote about.

What the user asked for: the picture need not show the whole graph. It shows **the code change and its impact**, and explains them. And Claude gets a skill so that the impact is correct.

## Goals

- One look says: what changed, why, and what it affects.
- Nothing is left out without a word: what is not shown one by one is counted, and opens on a click.
- What Claude has checked and what the app only found in the code are told apart.

Not goals: what the change uses; a picture that Claude draws; a new library.

## Approaches

1. **Chosen: two columns, "What changed" and "What it affects",** with Claude's words on the cards and the code graph behind them.
2. Keep the drawing and only lift the caps: it stays a wall of function names.
3. Claude draws a picture for each ticket: costs tokens, and can be wrong or out of date.

## The story (added after a prototype that the user approved)

Cards alone are still a report. What somebody wants to know is **what happens now that did not happen before**, so the tab plays it:

1. **Before:** a dot goes through a real situation ("Storage fails once") up to where it ended.
2. **Now:** the same situation again. The path forks where the code changed, and the new steps light up.
3. **What else feels it:** the effect goes on to the affected places, which light up one by one.

- Order on the page: headline, counts, the situations to choose from, one line of caption with the parts of the story and "Play again", the scene, the affected places, then the code behind it.
- **It plays once** when the tab is opened with a story not seen yet, then rests as a finished picture that says the same. After that it plays only on a click. A click on a part starts there.
- **Nothing waits for the film:** every step and place is there from the start, only fainter. With reduced motion it is the finished picture at once.
- **Live:** when Claude edits a file, its row appears or glows, from the events that the app has already. When the list of places changes, only the changed places move.
- **Without a story** the scene is left out, with a line that says why: Claude has not told it yet, or nothing works differently (no scenes). The rest of the tab is the same.
- The story is Claude's account. The app can check a file, not a step, and the tab says "told by Claude".

Its data is `story` of `update_summary`: a headline and at most 3 scenes, each with at most 12 steps of `side` (both, before, after), `kind` (which picture), `text`, `say` (the caption), `outcome`, `file`.

## The picture

The Graph tab opens on **Change**. A switch, **Change / All code**, leads to today's drawing with its three layouts. It is a setting of its own (`graphShows`, default `change`), so that nobody stays on the old one because of a saved layout.

- **What changed:** a card for each changed file, from git (committed, not committed, and new files), never only from Claude's list. File name, folder, new / changed / deleted, lines added and removed, and Claude's what, why and side effect. Without words of Claude: "Claude has not described this file yet".
- **What it affects,** in this order:
  1. what Claude checked: place, what is different there, and one of **Changes**, **Safe**, **Not clear yet**, with the evidence. "Not clear yet" comes first, as it needs the user;
  2. what the code graph found and Claude did not name: a card for each folder with its number of files; a click lists the files with the functions. Its label is "Found in the code, not checked";
  3. tests, in a card of their own.
- **Lines** join a changed file to what it affects. A pointer or the keyboard focus on a card brings out its lines and dims the rest.
- **Direct dependants only.** One line says how many files lie a step further, with a button that takes them in.
- **Text keeps its normal size.** The page scrolls; it is never scaled down to fit. In a narrow column (split view, pop-out) the two columns stand one above the other, and words take the place of the lines.
- **Many files:** those with Claude's words first, the others by folder, counted.
- A click on a file opens it, as file chips do elsewhere.

**Without a code graph** the change and Claude's impact show all the same, with one line and the button "Build the graph". Today the tab is empty then. A changed file that the graph does not know says so.

**Change by change** (Why / Impact) also lists the changed files Claude did not describe, and under each file what it affects.

**All code** says how much it draws: "36 of 255 shown".

## The skill

`skills/trace-impact/SKILL.md` in the app's plugin for ticket sessions (`ticket-dashboard:trace-impact`). The system prompt asks Claude to use it before it fills in `impact` and `affected`, and again when the code changed after that. In short:

1. Read the real diff, not the memory of it. List what changed in it: functions, return values, errors, flags, settings, fields, texts others match on.
2. Find who relies on each one: the code graph if there is one, then a search for what no graph sees (names in strings, settings, registrations, tests, docs, other services).
3. For each place ask what is different there now: also for empty, missing, old and failing input.
4. Give each place one result. `changes`: different, on purpose or not. `safe`: looked at, and the same. `unclear`: not possible to check from here. Never `safe` without evidence.
5. Write it for a reader who does not know the code: the place by what it does, not by the function's name.
6. Tell the story from the code that was read: the situations in which somebody would notice, step by step, before and after. No step that the code does not do. No scenes when nothing works differently.

It gives Claude no new permission. Where graphify is missing, step 2 is a search alone. Settings → Prompts shows the skill's text, as it shows the other texts.

## Data

`update_summary` takes `affected`, a list of at most 40 (`src/shared/summary.ts`):

| Field | Meaning |
| --- | --- |
| `place` | what it is, in plain words: "Nightly export" |
| `effect` | `changes`, `safe` or `unclear` |
| `what` | what is different there, or why it is not |
| `from` | the changed file it comes from; left out when it is all of them |
| `file`, `line` | where it is, when it is in this repository |
| `evidence` | how Claude knows: a test, a line, a search |

Left out, the old list stays; `[]` means "looked, and found nothing". No list at all means that nobody looked, and the picture says so.

## What must stay true

- Claude's words are text from outside: plain text only, never HTML.
- Reading the change writes nothing in the worktree, not even git's index.
- Only the ticket's own files count, not what teammates merged.
- Old summaries, without `affected`, still open.
- When code changed after the summary, the picture says so.
