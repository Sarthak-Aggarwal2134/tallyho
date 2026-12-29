# The name, and where the data is

## What it does

The app is called Tallyho. Until December 2026 it had another name, and Electron names two things after an app: the folder with its data, and the item in the Mac's Keychain with which a saved Jira token is encrypted. Whoever had the app before keeps both as they are, and nothing is moved or copied.

## Files

- `src/main/identity.ts`: `APP_NAME` for people, `APP_ID` for the package, the folder and the Keychain, and `chooseDataFolder()`.
- `src/shared/oldNames.ts`: every old name that is still understood, each with its reason. Nowhere else does one stand.
- `resources/icon.svg`: the logo, a tally of five. `scripts/make-icon.mjs` makes `resources/icon.png` of it, with Electron itself.
- `src/renderer/src/shell/Wordmark.tsx`: the name with its mark in the colour of the words: in the phone's header, in About and on the first page of the tour, and nowhere else (`tests/renderer/mark.test.tsx`).

## How it works

1. **Before anything else** `main()` in `src/main/index.ts` calls `chooseDataFolder()`. It sets the folder and the name that Electron has until it is ready.
2. **An old folder with something in it** (tickets, settings, a saved sign-in, themes or prompt packs of their own) is gone on with, and the name until ready is the old one. So the token is found again.
3. **Otherwise** both are called `tallyho`. What a browser leaves behind, or what the app writes anew at each start, does not count.
4. **After ready** the app has its new name in every window, menu and notice, whatever its folder is called.

| The launch | Folder | Keychain |
| --- | --- | --- |
| old folder with something in it, also beside a new one | the old one | the old name |
| old folder without anything, or none | `tallyho` | `tallyho` |
| `--user-data-dir` | the one it names | the old name |
| `TD_SMOKE`, `TD_E2E`, `TD_SCREENSHOT` | a throwaway one | `tallyho` |

## What must stay true

- **The choice waits for nothing.** Electron names the Keychain item right before it is ready. A name that is set after an `await` can be too late: the app then says that no token is saved. `tests/main/appIdentity.test.ts`, "index.ts chooses in the first moment".
- **An old folder that cannot be looked into counts as full.** An empty app would say that all tickets are gone. The same file, "that cannot be looked into".
- **A launch that names its folder is not asked about the user's own,** not even whether it is there. The same file, "a folder that the launch names itself".
- **In a named folder the Keychain name never changes.** There can be a token from before in it, and nothing in the folder says so. A rule that looks at what is in it would find the token at one start and not at the next.

## The old names that are still understood

The app writes none of them any more. Each stands in `src/shared/oldNames.ts`.

| Where one is met | What the app does with it |
| --- | --- |
| The data folder and the Keychain item | It goes on with them (above). |
| The log of a ticket (`events.jsonl`), the tools that a check has seen (`watcher-state.json`, `teams-state.json`), the log of the checks | `isAppTool()` knows the app's own tools by both names. Without it a report to the app counts as a change of the code, and a green check of tests turns grey. |
| A conversation that is resumed | Its system prompt has one more line when it has called the tool or a skill by an old name (`namesOld()`). The plugin, its server, its tool, the style and the skills are there under the new names alone. |
| The user's own lines for a prompt, or a prompt pack | They stay as they are, and nothing explains the old name to Claude: Settings shows each prompt word for word, and nobody but its author had the app before. |
| A session in another terminal that was started with the old plugin | It has no token of this start, so the server has never listened to it. What its log has is understood as above. |
| Copies of code that a cut-off look has left in the temporary folder | `removeOldLooks()` knows the old mark too. |
| The helper that reads the Mac's calendar | `createCalendarHelper()` builds the new one and then takes the old one away. macOS asks once more, as the permission belongs to the id. |

**Not carried over,** as nothing in the app can: the old style chosen by hand with `/output-style`, which is only needed with Claude Code before 2.1.353, and allow rules of the user's own for the old names of the tool or the skills. The app allows its own by name at each start, so nobody is asked.

**Kept on purpose:** `TD-` in the keys of tickets, `TD_` in variables and `td-` in names of temporary folders. Tickets, branches and folders have them, and they are no name of the app.

## Traps

- **A new place for the old name** fails `tests/oldNames.test.ts`, which looks at all but the old specs, plans and mockups. It belongs into `oldNames.ts`, or, for a person to read, on the list in that test with its reason.
- **An older version makes its own folder again.** Somebody who began with Tallyho and then starts an older version has two, and from then on the old one counts. `docs/going-back.md` says what to do.
- **`HOME` alone moves nothing on a Mac.** Electron asks macOS for the folder, and that reads `CFFIXED_USER_HOME`. A trial with `HOME` alone runs on the real folder.

## How to check it

- `npx vitest run --project node tests/main/appIdentity.test.ts`
- `tests/main/sessionManager.test.ts`, "the old name of the app"; `tests/main/calendarHelper.test.ts`, "of the version before the app had its name".
- With real Electron, on 28 December 2026 with 45.8.2 and homes of their own: the four cases of the table's first two lines, and the token. One that the old version had saved was read by the new one in the old folder. In a folder renamed by hand to `tallyho` it could not be read, which shows that the name decides.
