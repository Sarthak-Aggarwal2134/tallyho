# Two or three tickets beside each other

Asked for on 25 December 2026: "can we add split screen for different tickets to see the progress of 2 or more tasks in parallel on the same pane". Looked at with Fable. Built after the first block and the search are merged, as all three change the terminal's place in the window.

## What the user gets

```
┌ Tickets ─┬─ ABC-12  Working ───────┬─ SHOP-7  Needs you ─────┐
│ ● ABC-12 │ Edit src/search.ts      │ "Run npm test?"         │
│ ◆ SHOP-7 │ [live terminal]         │ [live terminal]         │
└──────────┴─────────────────────────┴─────────────────────────┘
```

Each column has one line with the ticket's key, title, status and what it does now, and its live terminal below. The full page with tabs, diagram and message is one click away ("Open the page"), and one click back.

## Approaches

1. **Slim columns as a fourth layout (chosen).** One ticket stays the active one, as today, others stand beside it. Tabs, diagram and Flip stay for one ticket.
2. Two whole pages beside each other. Every part of the window would have to exist twice, and on a laptop neither would be readable.
3. A window for each ticket. Decided for later already, and it does not show progress on one pane.

## How it is used

- **Open beside:** in the menu of a row, with ⌥Enter or ⌥click on it, or by dragging the row into the page. An "×" closes a column, the ticket stays as it is.
- **One column is active:** a line in the accent colour and a brighter header. A click into a column makes it active, ⌃⌘← and ⌃⌘→ go from one to the next.
- **Opening a ticket** from the list, the search, a note, a banner or ⌘⇧N takes the active column, or makes the column active that has it already.
- **How many:** two from about 1,200 px of window, three from about 1,700. The exact numbers come from measuring how narrow Claude Code can be and still be read. In a narrower window the active column stands alone, and the others come back with the room.
- The columns can be made wider and narrower like every divider. They are there again after a restart; no session is started by that.

## What must never happen

- **A key that reaches a session the user did not choose.** The keyboard changes its column only by the user's own click or key. A session that comes up, a note, a banner, a dialog that closes or a column that goes never moves it to another one.
- **A draft in the wrong terminal.** The ticket's text, `/model`, a pasted picture or a dropped file goes to the ticket it was meant for, whichever is active when it arrives.
- **A terminal that is moved or made again.** There is one host, and columns are places in it, given by CSS. A hidden column is never measured, and a session hears of a new size once, after the dragging.

## The cases

| Case | What happens |
| --- | --- |
| The same ticket twice | It is there once: its column becomes active |
| A column's ticket is marked done | It stays and says "Done", until it is closed |
| It goes into another ticket | The column shows that one, or closes if it is there already |
| The watcher's page | Opens as a page, never as a column |
| News in a column that is seen but not active | The column glows once. Its dot goes when the user goes into it |
| A question of Claude in a column that is not active | "Needs you" in its header, no notification while the window is in front |
| A ticket that is not started | The column shows its message and "Start" |

## First, measured

1. Claude Code's screen at the widths of two and three columns: a question, a diff, a plan.
2. The delay of typing while three terminals print.
3. Which way of drawing xterm uses, and whether it limits how many can be live.

## Proof

Random sequences of clicks, keys, sessions that start and end, notes and closings: each letter arrives in the session whose column was active when it was typed. Then in the preview with real keys, and once in the real app with two throwaway sessions.
