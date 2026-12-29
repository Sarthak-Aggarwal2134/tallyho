# The set-up check: git, Claude Code, and the sign-in

## What it does

Somebody who has just downloaded the app may have neither git nor Claude Code. The welcome says of git, Claude Code and the sign-in whether they are there, and has for what is missing the one command to copy. The app runs none of these commands: it looks, and the user installs in their own terminal. The same lines stand in Settings, under About. On the welcome they are the only place that says it: the red line on top comes on every other page.

## Files

- `src/shared/setupCheck.ts`: what a look can find (`SetupCheck`), and the four commands (`SETUP_COMMANDS`).
- `src/main/setupCheck.ts`: the look itself (`createSetupCheck()`), how its two programs are run (`runProgram()`), and the window's two calls (`registerSetupIpc()`).
- `src/renderer/src/onboarding/setupStore.ts`: what the last look has found, when the next one is due, and the way to the check from elsewhere (`openSetupCheck()`).
- `src/renderer/src/onboarding/SetupCheck.tsx`: the three lines with their words (`linesOf()`), or the one quiet line. `src/renderer/src/styles/setup.css`: their look.
- `src/renderer/src/preview/demoSetup.ts`: each case for the preview.

## How it works

1. **Git.** `findBinary()` gives the first `git` on the PATH that the app and Claude Code have. On a Mac that is mostly `/usr/bin/git`, which is there on every Mac and only leads to Apple's tools. So `xcode-select -p` is asked for their folder, and `usr/bin/git` is looked for in it, as `src/main/meetings/calendarHelper.ts` does for the compiler.
2. **Claude Code** is what `createClaudeInfo()` says: missing, too old, without a version, or found.
3. **The sign-in.** Only a Claude Code that is new enough to be used is asked, with `claude auth status`: it prints JSON, costs no tokens and starts no session. It has ten seconds, the environment of a session (`buildClaudeEnv()`) and a folder of the app.
4. **When.** The first time that the lines are on the page, again after a minute when the page is opened once more, at once when the path in Settings is another one, and with "Check again". While something is known to be missing, coming back to the window looks too, at most once in five seconds. Nobody looks while the lines are nowhere to be seen; then `src/renderer/src/App.tsx` looks for Claude Code alone, as it did before there was this check.
5. **After a look** the window asks main for its answer about Claude Code, which is there already, and `setClaude()` puts it into the store: "Start" and the bar at the bottom go by that.

## What must stay true

- **Git is never run to find out whether it is there.** Without Apple's tools `/usr/bin/git` opens their installer. `tests/main/setupCheck.test.ts`: whatever a test is about, only two calls are allowed.
- **Only the git that would be used counts.** One that comes behind Apple's on the PATH is run by nobody: with nothing behind Apple's, a start would open the installer although another git is there. The same file, "is missing when that of Apple comes first".
- **Of the answer about the sign-in one word is read, `loggedIn`.** It also has the user's address and organisation: they are not kept, logged, shown or put into an error. `tests/main/setupCheck.test.ts`, "the sign-in"; `tests/main/setupRun.test.ts`.
- **A test run of the app starts neither program:** `TD_SMOKE`, `TD_E2E` and `TD_SCREENSHOT` show the welcome too, and the answers would be those of the user's own Mac (`isHeld`). `tests/main/setupCheck.test.ts`, "a test run of the app".
- **The app copies and never installs.** The window names a command and sends no text, and main puts its own words on the clipboard. `tests/main/setupCheck.test.ts`, "what the window can ask for".
- **What is missing holds up nothing but Start,** and an answer that nobody could read holds up nothing at all: an API key or another provider is fine too. Git and the sign-in are therefore no part of `claudeProblem`. `tests/renderer/setupCheck.test.tsx`.
- **No sign is a colour alone,** and the words say the same without the sign. The same file, "the welcome".

## Traps

- **`claude auth status` ends with 1 when nobody is signed in.** That is an answer and no failure, so what it printed is read whatever the number is. Only one that was ended for its time has said nothing.
- **An app from the Finder has a short PATH** with `/usr/bin` in it, and the folders of `extraBinDirs()` come behind that. So Homebrew's git does not count there. Homebrew itself needs Apple's tools, so that is rarely seen.
- **The page has no clipboard.** `src/main/permissions.ts` refuses it, and jsdom and the preview do not show that: main copies.
- **The welcome must not move when the answer comes.** The page is as high as the longest list from the start (`min-height` of `.welcome` in `setup.css`), and the list stands where the picture was. The terminal, which would lie over the lower half, is not there before the first ticket (`selectHasNone` in `src/renderer/src/store.ts`).
- **A version that does not know a command may take its words for a question to Claude.** `claude auth status` is there since 2.1.41 (Claude Code's changelog), and only one from 2.1.259 on is asked. If the lowest version ever goes down, look there again.
- **Not tried here:** a Mac without Apple's tools, and one where nobody is signed in.

## How to check it

- `npx vitest run --project node tests/main/setupCheck.test.ts`, `npx vitest run --project node-spawn tests/main/setupRun.test.ts`, `npx vitest run --project renderer tests/renderer/setupCheck.test.tsx`
- `/preview.html?empty=1&setup=nothing`, and `git`, `claude`, `old`, `mute`, `signin`, `unknown`, `linux`, `all`. Look at 1280x800 and at 420 px, dark and light.
