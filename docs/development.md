# Development

## What you need

Node.js 24 (24.15 or newer) or 22 (22.22.2 or newer), and git.

`npm ci` does not bring Electron's own program, some 100 MB: `npm run dev` fetches it the first time.

### On Linux

There is no download for Linux yet, only the source. In December 2026 the app was installed, started and led through a whole ticket, with a stand-in for Claude Code, on Ubuntu 22.04 and 24.04, Debian 12 and 13, Fedora 45 and Manjaro (x64). These were machines without a desktop: notifications, the store for the Jira token and the real Claude Code have not been tried there.

- **To install,** one part is compiled, the terminal. That needs git, Python 3, `make` and a C++ compiler: `sudo apt install git python3 make g++` on Debian and Ubuntu, `sudo dnf install git python3 make gcc-c++` on Fedora, `sudo pacman -S --needed base-devel git python` on Manjaro.
- **"The SUID sandbox helper binary was found, but is not configured correctly"** at the start, as on Ubuntu 24.04: the system shuts a door that Electron's sandbox needs. Once after each `npm ci` and first start:

  ```
  sudo chown root:root node_modules/electron/dist/chrome-sandbox
  sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
  ```

- **Not there:** the Mac's calendar. Shortcuts have Ctrl where the Mac has ⌘.

## Commands

Install and start the app [as in the README](../README.md#start). Then there are:

```
npm test               # unit and component tests
npm run build          # production build
npx electron .         # start that build
npm run dist:mac       # the app to download, as dist/Tallyho-<version>-arm64.dmg
npm run build:preview  # browser preview with demo data (out/preview/)
npx electron scripts/make-icon.mjs   # makes resources/icon.png of resources/icon.svg
npm run e2e:smoke      # builds the app and runs the start flow against a fake Claude Code (screenshots in out/e2e/)
```

While you work on the window, `npx vite --config vite.preview.config.mts` serves the browser preview at `/preview.html`. Its demo data is made up, and nothing in it touches your machine. `?tour=1` starts the tour, `?news=1` shows what is new to somebody who has seen an older guide, `?empty=1` shows the first screen, `?setup=claude` lets something be missing on it (`src/renderer/src/preview/demoSetup.ts` has the other cases), `?teams=1` turns Microsoft Teams on and has tickets from it, `?branches=1` shows the form that was found in the demo repos' branch names, `?folder=listed` makes Resume find no folder (`src/renderer/src/preview/demoFolders.ts` has the other cases), `?usage=low` shows limits that are nearly used up (`src/renderer/src/preview/demoUsage.ts` has the other cases), `?epic=200` adds an epic with 200 open tasks and some 300 more tickets, `?folders=1` adds folders of your own with threads in them, `?folderpage=12` opens the page of an epic with twelve tickets of yours in every state (`&tasks=60` after Jira was asked for everybody's tasks), `?joined=1` adds a ticket with two others joined to it (`?joined=started` with a session that does not know of them, `?joined=both` with a session in the one more to join too, `&busy=works` or `&busy=runs` for what goes on in it, `?joined=beside` with both kept side by side), `?way=done` has the one ticket of the tour (`open` and `asks` for earlier on its way), `?model=sonnet` has checks that do not run on Haiku (`refused` where Claude Code did not take it), and `?speed=2` plays the session twice as fast. `node scripts/tour-pictures.mjs` takes the pictures of the tour, the guide, the README and the manual anew from it.

## The app to download

`npm run dist:mac` builds the app and packs it for Apple Silicon Macs (`electron-builder.yml`). It is not signed with an account of Apple's, so macOS stops it at the first start: System Settings, Privacy & Security, **Open Anyway**. It uses the same data folder as a build from the source, so only one of the two runs at a time.

To try it without your own data, start it with a home of its own: `open -n --env HOME=<folder> --env CFFIXED_USER_HOME=<folder> --env TD_NO_WATCHER=1 <Tallyho.app>`.

## Variables

`npm run dev` uses your real tickets, and the watcher runs. Use one of these whenever you start the app only to look at it:

| Variable | Watcher | Data folder | Direct Jira sync |
| --- | --- | --- | --- |
| `TD_WATCHER=0` | off | your own | on |
| `TD_NO_WATCHER=1` | off | your own | on |
| `TD_SCREENSHOT`, `TD_E2E=1` or `TD_SMOKE=1` | off | a throwaway one | off |
| any other `TD_SCREENSHOT*`, or another value of `TD_E2E` or `TD_SMOKE` | off | **your own** | on |

Your own folder is the one that [the manual](manual.md#install-and-run) names. A launch with `--user-data-dir=<folder>` has another one. [How it is chosen](architecture/name-and-data.md), before anything else runs, is worth knowing before you try something with a home of its own.

The last row is for near misses, such as `TD_SCREENSHOT_VIEW` alone. A packaged build knows only `TD_NO_WATCHER`. `TD_BOARD_MODEL` and `TD_BOARD_EFFORT` choose what draws the boards, for a trial. While a variable holds the watcher off, its switch is disabled and says why. The tour never starts by itself in the runs of the third row.

## How it works

Each ticket session runs the installed `claude` in a pseudo-terminal, with a small plugin that the app writes on every launch. The plugin's hooks post events to the app's local server ([Safety](manual.md#safety) says who may). The server appends them to a log per ticket on disk, and the status and the Agents tab are derived from that log.

Why / Impact is what Claude reports about its work through a tool of the plugin. The Graph tab comes from git and the app's own index of the code.
