# The service board: what a change does to a service

Status: approved by the user on 28 December 2026, after two prototypes ("yep, this looks good"; calmer colours, more detail).

## Why

The Graph tab had no picture on real tickets. The story plays only once Claude has told one, and on the user's own data no ticket had one; All code draws hundreds of functions too small to read. A map of files and folders was turned down too ([the code map](2026-12-28-code-map-design.md)). What he wants to see is **the service**: what the change does to it, which parameters go in, what comes back, as in a demo at a whiteboard.

## What it is

- **In the middle** the service that changed, with its steps in order. The new one is marked. Below: when it runs, its limits.
- **On the left** who calls it: what they send in, what they get back. **On the right** what it calls: what we send, what we get.
- Each value has its name, its type and its value. One that changed has the old one crossed out below.
- **Before / Now** switches all of it. **Overview / Details** leaves out types, calls, places and facts.
- **What happens when:** the situations, before and now, also those that stay the same.
- **Below:** why, what to watch, the ways not taken, from the summary that the ticket has.
- **A click on a card:** all that goes in and comes back, what happens when it goes wrong, the places in the code.
- **Play** walks through it with a pointer, one sentence at a time; Back and Next do it by hand.
- Several services that work differently now: one board for each, three at most, with tabs.

## Decisions

1. **Claude draws it in a run of its own.** Only the code is not enough: nothing in it says what a service is. The run reads (`Read`, `Grep`, `Glob`), has no connector, no plugin and no token, leaves no transcript, and gives one answer in a fixed form (`--json-schema`); the app checks it and saves it. The main session is not needed: it need not run, nothing is typed into its terminal, and its memory is not read again. It gets the diff and the ticket's summary, not the conversation.
2. **Nothing is spent without a press.** "Draw the board" for a ticket without one, "Draw it again" once the code has changed. The button says that it uses some of the Claude limit. One run at a time for each ticket, two in all; it can be stopped; it ends after five minutes.
3. **It is the first thing on the Graph tab.** The switch says **Board** and **Story**; the story stays for the tickets that have one. All code is one step away, under "Every function", with its three layouts.
4. **A window of its own shows the board alone,** to present it on another screen.
5. **One colour, one meaning.** The accent of the theme marks what changed, and nothing else. What failed before has the theme's red **and** a cross. Everything else is ink on paper. (Tried with four strengths: with coloured notes the eye goes to the notes, in the calm one to what changed.)
6. **Only what is true.** The app checks each place in the code: a file that is not there, or a line past its end, is not shown. A sample that Claude made up says "made up". What Claude left out is left out, never guessed by the app.
7. **A change that nobody would notice** (a test, a comment, a rename) has no board but one sentence that says so.
8. **It gets old.** The board keeps the code that it was drawn from; when that changed, one line says so and offers "Draw it again". The old one stays meanwhile.

## Limits

Three services; six steps on a side; three neighbours on a side; five values each way; four facts; six situations. The walk is made by the app from the order of the board, never by Claude.

## Not now

Drawing by itself after a turn (it would cost without a press); a board for a pull request of somebody else; changing the board by hand.

## What must stay true

- The run can change nothing and reach nothing: its tools are held by a test, and an answer is believed only after its first line named no other.
- Whatever it says is text of others: plain text, bounded, never HTML, never a path that leaves the ticket's folder.
- A board that cannot be read costs only itself: the summary, the story and the tab stay.
- What a newer version wrote stays in the file.
