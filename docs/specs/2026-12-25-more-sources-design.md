# More sources: Teams, Mac notifications, WhatsApp

Status on 25 December 2026: looked into, nothing built. Teams was decided the same day: see `2026-12-25-teams-design.md`, which goes before this page. Nobody on the project has a Teams account. Everything below comes from documents and public bug reports, not from trying it. Look at the reports again before building.

## In short

- **Teams:** the approach of the Slack check carries over for chats. In channels the connector cannot read a long reply in full yet.
- **Mac notifications:** possible, but the access it takes is far too wide today. Look again when macOS 27.3 is out.
- **WhatsApp:** never through unofficial clients. Its own agents see only what is shared with them.

## Teams, step by step against our Slack check

| Step of a check | Teams | |
| --- | --- | --- |
| Find what mentions the user | `chat_message_search`. Microsoft's own search knows `IsMentioned:true`; whether the connector passes that on is not documented | unknown |
| Read everything of a stretch of time | A search by date was cut off by Microsoft's limits after 49 of 50 chats (claude-ai-mcp #1011) | doubtful |
| Read a chat | `teams_list_chats`, then `read_resource` | should work |
| Read a channel thread whole | `teams_list_channel_messages` with `parentMessageId` gives replies cut to 1,000 characters. `read_resource` for a reply gives **the first message of the thread, without an error** (#816, open since August) | does not work |
| Know who waits for an answer | By the user's own later message, as with Slack. There is no read or unread mark (#712), and we need none | should work |
| Open the message in Teams | Microsoft's messages have a `webUrl` | likely |
| Refuse what writes | Our list only allows. To refuse by name as well: `teams_send_chat_message`, `teams_send_channel_message`, `teams_reply_channel_message`, `teams_create_chat` | works |

**What differs from Slack.** A chat has no threads: `replyToId` exists only in channels. So one chat is one conversation, as with a direct message in Slack.

**Who can have it.** Work or school accounts only. A Microsoft administrator has to approve it once. The search needs `ChannelMessage.Read.All`, for chats too.

**Reported and to expect.** Claude Code showed the connector without any tools (claude-code #92904, closed for lack of activity, not as fixed). Signing in again every day or two (#308). 31 of 41 tools gone while it said "connected" (#964).

**Rules if we build it**

- A reply whose text is the first message of its thread is thrown away. It would put words into the wrong person's mouth.
- A text that is marked as cut is shown as cut and never taken as the whole request.
- A search that was cut off does not move the window: nothing counts as read.
- Slack and Teams share one form of a conversation. No second copy of the rules about who waits.
- A stand-in for tests proves only that we handle what the documents say. The feature stays marked as "not tried with a real account" until somebody has.

## Mac notifications

- No official way was found. Other apps read a system database at `~/Library/Group Containers/group.com.apple.usernoted/db2/db`. It is undocumented and changes with macOS.
- It takes Full Disk Access, which opens nearly everything on the disk. Apple has announced that this will be harder to grant. One project says that from macOS 27.3 a single folder can be allowed instead; not verified.
- A notification holds a sender, a text and a time: no thread, nothing earlier. A muted group sends none. One that is dismissed in its own app is gone.
- The database holds the notifications of every app, login codes too.

**Rules if we build it:** off by default. The user picks the app and the group. Everything else is dropped on the Mac before it is stored. It becomes a To do and is never sent to Claude: the others in a private group have not agreed to that.

## WhatsApp

- Unofficial apps break its terms, and accounts are banned for it (its help page "About unofficial WhatsApp apps").
- Its own agents (Settings, Agents) see only what is shared with them, are reported not to join groups, and their chats are not end-to-end encrypted.
- Some projects read the files of the Mac app. That takes the same wide access, and WhatsApp's pages do not say whether it is allowed.

## Before anything is built

1. Is #816 fixed? Until then long replies in channels are shown as cut.
2. Has somebody with a Teams account shown the real answers of the four reading tools?
3. Is macOS 27.3 out, and can one folder be allowed by itself?
