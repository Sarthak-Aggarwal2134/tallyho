# A plan that can be found, and windows of their own for the graph and a stopped session

Status: asked for by the user on 26 December 2026 ("cant see any plan annotator", "the pop up for graph is and a session popup is also remaining").

## The plan

The card for reading a plan and commenting on its steps is there, but only when Claude presents a plan, and that never happened in his tickets.

- A tab **Plan**, always there. With a plan: the card as it is today, also when it was approved, with the versions before. The line under the header leads there; the card no longer takes the place of the tabs.
- Without one it says in two sentences what a plan is good for, and has **"Ask Claude for a plan"**: a draft in the terminal, sent by the user, that asks Claude to plan first and to present it. Not running: "Resume and ask Claude". Not started: "Start with a plan", which starts the session in plan mode.
- "See an example" shows an invented plan with two comments, marked as one.
- All rules of `docs/architecture/plans.md` stay, above all: a plan is approved only by a press on that very plan.

## Windows of their own

- **The Graph tab:** a button in its header opens it in a window of its own, "Change" with the film as well as "All code". It follows the ticket's changes. It may only read: it can ask Claude for nothing and type nothing, and leads to the app for that. It takes none of the three places for terminals; one graph window for each ticket, three at most.
- **A session that is stopped:** the button is there and says "Resume in its own window". It resumes with every gate that Resume has; when a question comes up on the way, it is asked in the app, and the window opens once the session runs.
- **The chat of the sub-session:** once Why / Impact is built, the same kind of window as the graph's.

A window of this kind is a second *page*, not a second holder: the rule that one window holds a ticket's terminal stays as it is.
