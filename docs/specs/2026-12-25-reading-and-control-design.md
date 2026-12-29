# Reading messages, resizing, model and effort, Jira's new connector

Asked for on 25 December 2026, after the user looked at the app with their own tickets. Three parts, built side by side, one review.

## A. Reading and resizing

**The message gets the page.** A ticket that has no session and none running shows its messages or description over the whole page. The terminal is folded to its bar, in each of the three layouts, with the hint how to open it. "Start" opens it. Who opens it by hand keeps it open for that ticket. A height or width that the user has set is not lost by this.

**A card on hover.** Resting on a row of the list for half a second shows a card beside the list:
- Slack: who, where and when, and the whole of each message that waits, with its line breaks. Without one, the message that the ticket is about.
- Jira and own tickets: key, whole title, status, and the description if there is one.
- One can move into it, select, copy, scroll and click its links. It goes with Esc, when the pointer has left row and card, on a click on the row, on a scroll of the list, and when a dialog opens. It never covers its row and never takes the focus by itself.
- By keyboard: → on a row opens it and goes into it, ← or Esc goes back to the row.
- Not in a narrow window, and not on a touch.

**The message without changes.** A switch "Original" in the head of a conversation shows each message as the app received it, letter for letter: ids, links and marks as Slack writes them, in a font of equal widths, with line breaks. It is off at first, holds for the ticket that is open, and is text only: nothing in it is a link.

**Resizing.** The edge between list and page can be dragged: 220 to 520 px, at least 480 px stay for the page. Every divider: the arrow keys move it by 16 px, a double click or Home gives the size it had at first, the size is remembered, and it has a name and a value for a screen reader. The window opens with the size and place it had, if that is still on a screen.

## B. Model and effort

- **In the Start window** two menus: model ("Claude Code's own choice", Opus, Sonnet, Haiku, Fable, or a name typed in) and effort ("Claude Code's own choice", low, medium, high, xhigh, max). They go along as `--model` and `--effort`, at Start and at Resume.
- **Kept with the ticket** (`model?`, `effort?`). A default for new starts is in Settings. Nothing chosen means no flag: then Claude Code decides, as today.
- **In the header** the model and effort at work, as Claude Code reports them, can be clicked: the same two menus. With no process running, the choice holds from the next Start or Resume, and says so. While one runs, the app puts Claude Code's own command into the terminal as a draft, and the user presses Enter: a question may be open there, and nothing is sent for them.
- A model name is checked like the one for the watcher: it can never be read as a flag. What Claude Code refuses is shown with its own words.

## C. Jira's new connector

Atlassian replaced its connector. The list of issues still comes. **Changing a status through Claude Code does not work with it:** `getTransitionsForJiraIssue` is gone.

What it has, from its own descriptions and one real read (names changed here):
- `executeRead` with `{ name: "listJiraIssueTransitions", cloudId, inputs: { issueIdOrKey } }` gives `{"data":{"transitions":[{"id":"31","name":"Ready for Review","to":{"name":"In Review","statusCategory":{"key":"indeterminate"}},"hasScreen":false,"isAvailable":true}]}}`
- `transitionJiraIssue` takes `cloudId`, `issueIdOrKey`, `transition: { id }`, and says that it returns the status the issue landed in.
- `getJiraIssue` with `fields: ["status"]` gives `{"data":{"key":"SHOP-214","fields":{"status":{"name":"In Progress","statusCategory":{"name":"In Progress"}}}}}`: the category has a name and no key.
- `searchJiraIssuesUsingJql` gives `{"data":{"isLast":true,"issues":[{"id":"1","key":"SHOP-214","fields":{"summary":"...","status":{...},"priority":{"name":"P2"},"created":"2026-12-09T20:15-0800","updated":"..."}}]}}`: no address, and times without seconds and without a colon in the zone.
- Generic tools that write: `executeWrite`, `executeDestructive`. They are refused by name already.

**Rules**
- Both connectors work. Which one is there, the app sees by the tools that a check was shown, never by a guess.
- `executeRead` can read anything in Jira, Confluence and more. The guard lets it through only with exactly this operation, this issue and this site, without any other key, in a run of the kind that may read the moves. It is on no list of a check.
- All that held before holds: one change for each click, never sent twice, only what Jira confirms is shown.
- A move with `hasScreen` may want fields: the chip says so as today and offers "Open in Jira".

## Proof

Tests first, for each part. A and B in the preview with real keys, in a light and a dark theme, at 1280x800 and 900x720. For C the stand-in learns the new connector beside the old one; a real change is tried only by the user's own click.
