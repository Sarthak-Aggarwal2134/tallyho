# Settings: small things save at once, the rest says that it is not saved

Asked for on 28 December 2026, after somebody had pressed "Remove" at a repo and gone on, and the repo was still there: the button "Save settings" stands at the bottom of a long page, and nothing said that it was needed.

## The rule
**What changes how Claude works, or what runs on the user's Mac, waits for "Save". Everything else saves by itself.** The page says so in one line below its title.

| Saves at once | Waits for Save |
|---|---|
| Keep the Mac awake, attribution, every switch under Notifications | Prompts: the own lines, the pack, the readable style |
| A repo added or removed; its Jira keys, the port's variable, the branch name | A repo's setup command and clean-up command |
| The watcher's interval, idle time, team handles, model | The watcher's tools, and the Jira search (JQL) |
| Model and effort for new tickets, the editor | The path of the `claude` program |

Appearance, meetings, Teams, the watcher's switch and the answer about Slack save at once already, and the Jira token has a button of its own: they stay as they are.

## At once
- A switch and a choice save with the press. A text field saves when it is left or at Enter, never with each letter, and only when it is valid: otherwise its error stands there as today, and what is saved stays what it was. Esc takes back what was typed.
- "Saved" stands beside the field for two seconds, and is said to a screen reader once. If it could not be saved, the reason stands there and stays.
- "Remove" takes the repo away at once, and in its place stands "Removed <name>. Undo" until something else is changed or Settings is left. Undo brings back all of it, also its commands. So does adding the same folder again while "Undo" stands. Tickets and folders are not touched, and the line says so.
- Nothing typed is lost when the page is left in the middle of a field: leaving saves it if it is valid. So do closing the window and quitting, which wait for it a moment.

## What waits
- **A bar at the top of the page,** which stays in sight while the page scrolls. It is there only while something is not saved: "Not saved yet: Prompts, setup command of web-shop", then "Save" and "Discard". Each name goes to its field. ⌘S saves from everywhere in Settings.
- A field that waits has a small mark and the words "not saved" until it is.
- An error in a waiting field: the bar names it and goes there, and Save is off. An error in a field that saves by itself does not hold back the others.
- Leaving Settings keeps the edits, as today, and the mark at Settings in the bar on the left stays.
- The two buttons at the bottom go.

## What must stay true
- Only the fields that changed are sent (`formPatch`), one save after the other. A save at once never sends a waiting edit along, and never throws one away: also not of the same repo.
- Two windows, or the app itself, can change settings meanwhile: `rebaseForm()` keeps its rules, but for one. **A removed repo never comes back by a save of one of its fields** (ruled on 28 December after the review): a field adds no repo, whoever took it away. Its row goes from the page with what was typed in it, and while its removal is on its way nothing of it is sent. Before, an edited one that went elsewhere stayed, and "Save" brought it back.
- A setup command never runs, and a prompt never reaches a session, before "Save".
- Left as it is: "Discard" pressed while a save is on its way waits for the answer, and also takes back what is typed in those milliseconds.
