# Changes: read the lines, comment on them, review a pull request

Status: asked for by the user on 26 December 2026 ("cant see the line changes in the pr, so basically pr review cant be done in the app itself, can we add that please"). Agreed as "Diff review, built on react-diff-view" on 21 December and forgotten since.

## What he sees

A tab **Changes**, with two sources in one switch:

1. **This ticket:** what its work changed since its branch began, also what is not committed yet. The same files and counts as the Graph tab says.
2. **A pull request:** the one of this ticket's branch, or any other by its link or number. A ticket that was made to review a colleague's change opens with that one.

The files are on the left, with what changed in each, a tick "Viewed", and their number of comments. The lines are on the right, beside each other or one below the other, with colours for the language. What stands between two parts can be unfolded. A press on a line number, or a drag over several, writes a comment there.

**Where a comment goes is said before it goes:**
- **To Claude:** all open comments as one draft in the terminal, with file, lines and the words of the lines. The user presses Enter. Claude Code not running: "Resume and ask Claude", as in the Graph tab.
- **To the pull request on GitHub:** only for a pull request. "Send your review" shows every comment, the text above them, and Comment, Approve or Request changes, and names the pull request. One press sends one review. Nothing goes there in any other way, and Claude cannot do it.

Before Claude has done anything the tab is there and says what will stand here, with the field for a pull request's link.

## How

- **Lines:** `git diff` between the branch point and the folder, by the code that the Graph tab uses (`src/main/graph/changes.ts`), one file at a time when it is opened, new files too. Never the whole diff at once: a ticket can have 400 files.
- **Pull requests:** the user's own `gh`, which is signed in already, with fixed arguments and no shell: `gh pr view --json`, `gh pr diff`. Nothing is checked out, and nothing of it is run: it is somebody else's code. Without `gh`, or not signed in, the tab says how to get there.
- **Sending a review:** one `gh api` call for the review with all its comments, for the commit that was read. When the pull request has moved on since, it is said first, and nothing is sent.
- **What is kept:** comments and ticks with the ticket, in a file of its own. A comment knows the words of its lines: when these moved it goes along, when they are gone it stays and says "The lines have changed".
- **react-diff-view 3.3.3** (MIT) draws it; its colours for languages are worked out beside the page, in a worker, and only for the open file. Bounds: a file of more than 3,000 changed lines, or one long line, is shown on request; a binary file and a picture say what they are.

## What must stay true

- A line, a file name, a title and a description are words of others: text, never HTML, and hidden characters are shown.
- What the user wrote is never lost: saved with each letter, kept when sending fails.
- Nothing goes to GitHub but by the press on "Send" under what is shown there. No second one by a double click or a repeated key; when nobody knows whether it arrived, the app says so and does not try again.
- The app never says "approved" before GitHub has said it.

## Approaches

- **react-diff-view (chosen):** takes git's own output, has places for comments, small.
- **Monaco's diff editor:** an editor of several megabytes for something that is only read.
- **GitHub's page in the app:** needs a sign-in of its own, and shows nothing before there is a pull request.
