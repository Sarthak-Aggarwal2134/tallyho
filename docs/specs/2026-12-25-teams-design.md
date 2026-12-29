# Microsoft Teams as a source

Decided on 25 December 2026: we build it, with Claude's documentation as the source of truth, after the real data round. Approved the same day. The user can have it tried by somebody with a Teams account: the plan has a page of steps and a report without any private text for that. Plan: `docs/superpowers/plans/2026-12-25-teams.md`. What others report, and the notes on Mac notifications and WhatsApp, are in `2026-12-25-more-sources-design.md`.

## What the user gets

Teams messages that wait for them become tickets, as Slack messages do: one-to-one chats, group chats that mention them, and channel threads that mention them. Off until they turn it on. Nothing is ever sent to Teams.

## Approaches

1. **Teams translated at the door (chosen).** A report from Teams is turned into the form our Slack conversations have. Every rule about who waits, merging, done and To do stays the only one. Small, and Slack's behaviour can be proven unchanged.
2. A second set of rules for Teams. Free of Slack's form, but two copies of what took the longest to get right.
3. One general "conversation" for both. The cleanest end, but it rewrites 81 files that work and are in use.

## Decisions

**Form and storage**

- Teams' message ids are times in milliseconds, Slack's are seconds with six digits: `1657782060227` becomes `1657782060.227000`.
- The stored form stays (`SlackRef`), with one new optional field: `app: 'teams'`. Without it, it is Slack. `source` gets no new value: an older version refuses a ticket file with a source it does not know.
- A report carries the ids as fields of their own: kind, chat or channel, thread, message. The link is only there to be opened.

| In Teams | Treated as | Who asks | What answers |
| --- | --- | --- | --- |
| One-to-one chat | direct message | each message of the other person | a later message of the user |
| Group chat | one thread | a message that mentions the user | a later message of the user in the chat |
| Channel thread | thread of a channel | a message that mentions the user | a later message of the user in the thread |

**The check**

- A check of its own, with its own window, failures and interval (one hour). A fault in Teams never holds up, moves or stops the one for Slack and Jira. It costs only those who turned it on.
- Claude reads the tools' inputs when it runs. The app needs their names, picked from what the check is shown: `chat_message_search`, `teams_list_chats`, `teams_list_channel_messages`, `read_resource`.
- No tools at all, or signed out: said once in the panel, and tried again later.

**Consent and guard**

- An answer of its own in Settings, off by default. Consent given for Slack never counts for Teams.
- Only where the app is asked before each call (Claude Code 2.1.353 or newer). Refusing by name is not enough: the full list of tools that write is not known.
- `read_resource` can also open mail and files. It is let through only for a Teams chat that a search or list of the same check has brought. Everything else is refused, also what is not recognised.
- Replies in a channel come from `teams_list_channel_messages` alone. An address with `/replies/` is refused, as it gives the wrong message.

**Texts**

- A reply that equals the first message of its thread is dropped.
- A text marked as cut is shown as cut, with "Open in Teams" beside it.
- A search that was cut off moves no window: nothing counts as read.

**The window:** a Teams mark and name where Slack's are, "Open in Teams", a filter once there is a Teams ticket. In Settings: "Not yet tried with a real Teams account".

## Proof without an account

1. **First of all tests:** with Teams off, the prompt, the tools and the guard's answers of a Slack check are the same as before, letter for letter.
2. A stand-in for the connector gives what Claude's and Microsoft's documents describe, and the faults that were reported: cut replies, the wrong message, a search that stops early, no tools.
3. The simulations of who waits and of the window run with conversations of both kinds.

This proves that we handle what is documented, not that the real connector behaves so. The note in Settings and in the README stays until somebody has tried it.

## Segments

1. **Data and rules:** the unchanged-Slack test, ids, the report, storage, who asks and answers.
2. **The check:** prompt, guard, window, failures, the answer in Settings.
3. **The window,** demo data, README and the architecture pages.

One review for 1 and 2 together, as they decide about data and privacy, and one for 3.

## Not in it

Sending or reacting, meetings, mail, files, personal Microsoft accounts (they have no Teams in the connector), days further back than three.
