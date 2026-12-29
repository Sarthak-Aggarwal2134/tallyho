# A port for each ticket, and the clean-up command

## What it does

Each ticket has a number of its own for a server, from 41000 on in steps of ten. Its session and the two commands of its repo get it in the environment. The header shows it, as a button while something listens there. A repo can have a clean-up command, which runs before the app removes a worktree. Why, is in `docs/specs/2026-12-28-port-and-taking-over-design.md`.

## Files

- `src/shared/port.ts`: which number is next (`nextPort()`), what the variable may be called (`portVariableProblem()`), and an environment with the port in it (`withPort()`).
- `src/main/sessions/ports.ts`: who gets which number (`createPorts()`), whether something listens there (`isListening()`), whether that is the ticket's own (`worksIn()`), and the look for the header (`createPortLook()`).
- `src/main/openLink.ts` (`createOpenPort()`): opens it in the browser.
- `src/main/git/removeFolder.ts` (`createRemover()`): "Remove" in Worktrees, with the clean-up command before it.
- Window: `src/renderer/src/dashboard/PortChip.tsx`, `src/renderer/src/worktrees/removals.ts` (`removeFolder()`), the fields in `src/renderer/src/settings/SettingsSections.tsx`.

## How it works

1. **Given.** `forLaunch()` is asked at each Start, Resume and Restore, once the folder is known and before the setup command. A ticket without a number gets the lowest that no ticket has, done and merged ones too, and on which nothing listens. It is saved at once, and the ticket's time stays.
2. **Looked at.** When something listens on a ticket's number, the app asks the system which folder that program works in (`lsof`). In the ticket's own folder it is a server that its session or its setup has left running, and the number stays. Otherwise the ticket gets the next free one, and `portWas` says until the next launch which it was: a line under the header says it once (`usePortLine()`). With `wasShared` nothing listened there, but another ticket had the same number.
3. **Passed on** under the name in the repo's settings (`portVariable`), `TD_PORT` without one, by `buildClaudeEnv()` and `runSetup()`. One line of the system prompt (`PORT_LINE()`) names the variable first and the number after it.
4. **The header** asks main every 10.5 seconds, only while the page can be seen. Main connects at most once in 10 seconds for each port, whoever asks.
5. **Remove** goes in this order: whose the folder is ([taking-over.md](taking-over.md)), whether a session works there or something is half done, whether git would remove it at all (`whyItStays()`), the clean-up command, a session or something half done once more, and then `removeWorktree()`, which asks git everything again. When the command fails nothing is removed, and the window shows what it printed and asks. One that has removed the worktree itself has done what was asked for.
6. **The folder of a ticket that was marked done** goes the same way (`removeOf()`), with more in front of it: nobody looks into that one ([done-folder.md](done-folder.md)). What only the folder has (`onlyHere()` in `src/main/git/onlyHere.ts`) and who still works in it (`src/main/sessions/whoIsIn.ts`) is asked before the clean-up command and once more after it, with a last short look between `whyItStays()` and git; which programs run there only after the command, as it may be there to end them.

## What must stay true

- **The app ends nothing that listens on a port.** It only connects and asks `lsof`. `tests/main/ports.test.ts`, "whose server it is".
- **Two tickets never get one number,** also when they start at the same moment: one after another, each saved before the next is looked for. If two have the same one all the same, as after a file that could not be read for a while, the next launch of either changes its own. `tests/main/ports.test.ts`, `tests/main/launchPort.test.ts`.
- **A start never fails for want of a port, nor waits for one.** Without one there is no variable and no line in the prompt. `lsof` is given up after two seconds, as every later start stands behind it. The same tests.
- **The window never names an address.** It gives the ticket's id, and main takes the number from the ticket's file. `isOpenableLink()` knows no localhost. `tests/main/openLink.test.ts`, "a ticket's port in the browser".
- **The name of the variable is checked three times:** when settings are read (a bad one is left out alone), when the window sends one, and when an environment is made. None that the system, a shell or Claude Code uses. `tests/shared/port.test.ts`.
- **No port of somebody else goes into a session or a command.** `withPort()` takes `TD_PORT` out of the app's own environment, as that may be of a session from which the app was started, and the name of the setting too, also where the ticket has no number. `programEnv()` has no `TD_PORT` either, for git, gh and the editor. `tests/main/claude.test.ts`, `tests/main/removeFolder.test.ts`, `tests/main/binaries.test.ts`.
- **Both commands are the user's, from Settings,** never from a file of a repo, and stand in the list of what the app connects to (`networkList()`). `tests/main/networkList.test.ts`.
- **The clean-up never runs without a press for that very command,** also after "Mark done" ([done-folder.md](done-folder.md)). `tests/main/doneFolder.test.ts`.
- **The clean-up runs only where the folder would go,** and in the folder itself: not with changes or commits that keep it, and not when it is gone. `tests/main/removeFolder.test.ts`.
- **A folder that stays after its clean-up is set up again.** `setupPendingFor` is noted before the command begins, as a quit can come in the middle, and goes with the folder. The refusal says that the command has run. The same test, "of a folder that stays all the same".
- **It is left out only when it has failed and the user pressed "Remove anyway".** Main remembers the failure: a word of the window alone leaves nothing out. The folder then goes by the same checks as always. The same test.
- **Nothing starts in a folder that goes** (`whileGoing()`, `mustNotBeGoing()`), and a quit ends the command and removes nothing. The same test.

## Traps

- **`localhost` is `::1` alone for a server of Node on a Mac** (measured on 28 December 2026 with Node 25 on macOS 27.2: 127.0.0.1 refuses). So both are tried. The design named only 127.0.0.1.
- **A server in a container** listens through a program that works elsewhere. At the next Resume it counts as somebody else's, and the ticket gets another number, though the container is its own.
- **A conversation keeps its system prompt until it is shortened,** so after a change the number in it can be old. That is why it names the variable first.
- **Only the number itself is looked at,** not the nine after it.
- **The look is a real connection.** A program that waits for one alone, such as a sign-in that is to come back or `nc -l`, takes it for that and ends. The header looks every 10 seconds while the page is on screen.
- **A Mac without `/usr/sbin/lsof`** cannot say whose a server is: then the ticket gets another number.

## How to check it

- `npx vitest run --project node tests/shared/port.test.ts tests/main/openLink.test.ts tests/main/networkList.test.ts`
- `npx vitest run --project node-spawn tests/main/ports.test.ts`, and the same with `tests/main/launchPort.test.ts` and `tests/main/removeFolder.test.ts`
- `npx vitest run --project renderer tests/renderer/portChip.test.tsx tests/renderer/WorktreesView.test.tsx`
- In the preview SHOP-214 has something that listens, and "Remove" at `faster-search` shows a clean-up that fails.
