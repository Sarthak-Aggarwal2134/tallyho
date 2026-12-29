// What the app can do, one entry for each feature. The guide behind "?" and the card about what is new are made from this list, so a feature that is not here is nowhere told. Every sentence says what the code does: whoever changes the
// feature changes its entry in the same commit. The tour is a list of its own (way.ts).
//
// `since`: the number of the guide that has it first. A new feature takes the highest number below, or that plus one when somebody may
// have seen the guide with that number: only what is above the number they saw is new to them (`onboarding.tourSeen`).
import { NEW_TICKET_SHORTCUT, PAGE_SHORTCUT, SAVE_SHORTCUT, SEND_KEYS, SIDEBAR_SHORTCUT } from '../shell/shortcuts'
import { COLLAPSE_SHORTCUT } from '../terminal/useCollapseShortcut'

/** The groups of the guide, in their order. */
export const GROUPS = [
  { id: 'find', label: 'Find and read' },
  { id: 'work', label: 'Work with Claude' },
  { id: 'happens', label: 'See what happens' },
  { id: 'yours', label: 'Make it yours' },
  { id: 'apps', label: 'Slack, Jira and Teams' }
] as const

export interface Feature {
  id: string
  group: (typeof GROUPS)[number]['id']
  /** Of the guide, from 1. */
  since: number
  title: string
  /** One or two plain sentences, 30 words at most. */
  body: string
  /** Its keys, as this system writes them. */
  keys?: string[]
  /** The `data-tour` value of the element (or elements) that show it. */
  anchor: string
  /** One sentence for when that is not on screen: how to get there. */
  away: string
  /** It was not tried with the real thing yet: its name has a small "Beta" beside it. */
  isBeta?: true
  /** It is not there in a window narrower than 900 px. */
  wideOnly?: true
  /** For the card without a place on screen. What is new has one, unless it would show nothing that the words do not say. */
  image?: string | undefined
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)
const ALT = isMac ? '⌥' : 'Alt+'
const NEXT_NEEDS_YOU = isMac ? '⌘⇧N' : 'Ctrl+Shift+N'
const BADGE = isMac ? 'The Dock badge' : "The app's badge"

const LIST = 'The list is at the left, or at the top of a narrow window, where it has no tiles and pills.'
const TERMINAL = 'Open a ticket, and its terminal if it is folded.'
const APPEARANCE = 'Open Settings and go to Appearance.'

/** Crops of the preview, 352 x 198 px, 8 KB at most on average (src/renderer/src/assets/tour/). */
const PICTURES = import.meta.glob<string>('../assets/tour/*.webp', { eager: true, import: 'default' })
const picture = (name: string): string | undefined => PICTURES[`../assets/tour/${name}.webp`]

export const FEATURES: Feature[] = [
  {
    id: 'tickets',
    group: 'find',
    since: 1,
    title: 'The list of tickets',
    body: 'All your work, by what it needs: needs you, working, your turn, waiting on your reply. The tiles and the buttons above show one repo or one source alone.',
    anchor: 'tickets',
    away: LIST,
    image: picture('tickets')
  },
  {
    id: 'search',
    group: 'find',
    since: 2,
    title: 'Search',
    body: 'Finds your words in every ticket and message, and shows where. At the end of the hits you can search all of Slack or Jira too, if you like.',
    keys: [isMac ? '⌘K' : 'Ctrl K'],
    anchor: 'search',
    away: 'It is at the top of the window.',
    wideOnly: true,
    image: picture('search')
  },
  {
    id: 'matches',
    group: 'find',
    since: 9,
    title: 'The app notices the same work',
    body: 'When a ticket in Jira and a talk in Slack are about one piece of work, the app asks whether to join them. It joins nothing by itself.',
    anchor: 'matches',
    away: 'Open Settings: its switch is in the Watcher section. A line on the page of a ticket names the others that it may belong to.',
    image: picture('matches')
  },
  {
    id: 'joined',
    group: 'find',
    since: 8,
    title: 'Join two tickets',
    body: 'Work that is in Jira and in Slack becomes one row, one page and one Claude: right click a ticket and choose “Join with …”. “Separate” takes them apart again.',
    anchor: 'join',
    away: 'Open the page of a ticket: the button with the link is beside “Mark done”.',
    image: picture('joined')
  },
  {
    id: 'two-sessions',
    group: 'find',
    since: 10,
    title: 'Join two that Claude has worked in',
    body: 'You say who goes on; the other hands over what it knows as a draft. “Keep both” pauses nothing, and each page says what is new in the other.',
    anchor: 'join',
    away: 'Open the page of a ticket: the button with the link is beside “Mark done”.',
    image: picture('joined')
  },
  {
    id: 'todo',
    group: 'find',
    since: 2,
    title: 'To do',
    body: 'The bookmark puts a ticket, or one message of it, in To do. It stays there until you start it, tick it off or take the bookmark away.',
    anchor: 'todo',
    away: 'Open the page of a ticket: the bookmark is in its header.',
    image: picture('todo')
  },
  {
    id: 'ticket-card',
    group: 'find',
    since: 2,
    title: 'Read a ticket without opening it',
    body: 'Rest the pointer on a ticket to read what waits for you there, or what it is about. On its row, → does the same.',
    keys: ['→'],
    anchor: 'tickets',
    away: LIST,
    wideOnly: true,
    image: picture('ticket-card')
  },
  {
    id: 'create-jira',
    group: 'find',
    since: 10,
    title: 'A Jira ticket out of a message',
    body: 'Tick “Create a Jira ticket first” in the Start dialog, and Claude works under its key. Nothing goes to Jira before you press “Create in Jira”.',
    anchor: 'create-jira',
    away: 'Open the page of a ticket that has none in Jira: the button is beside “Mark done”.',
    image: picture('create-jira')
  },
  {
    id: 'folders',
    group: 'find',
    since: 2,
    title: 'Epics as folders',
    body: '“Folders” above the list puts your tickets together by their Jira epic, and “Status” goes back. A closed folder still shows what needs you.',
    anchor: 'list-view',
    away: 'The two buttons are at the top of the list.',
    wideOnly: true,
    image: picture('folders')
  },
  {
    id: 'own-folders',
    group: 'find',
    since: 7,
    title: 'Folders of your own',
    body: 'Right click a ticket and choose “Move to folder”, or drag it onto a folder. With a tick its whole conversation goes there, also what comes later.',
    anchor: 'tickets',
    away: LIST,
    wideOnly: true,
    image: picture('own-folders')
  },
  {
    id: 'folder-page',
    group: 'find',
    since: 8,
    title: 'A page for a folder',
    body: 'The small button on a folder opens its page, with what needs you first. For an epic it can ask Jira for everybody\'s tasks too.',
    keys: [PAGE_SHORTCUT],
    anchor: 'list-view',
    away: 'Choose “Folders” at the top of the list: the button is on each heading.',
    wideOnly: true,
    image: picture('folder-page')
  },
  {
    id: 'list-keys',
    group: 'find',
    since: 2,
    title: 'The list by keyboard',
    body: 'Tab stops once in the list. The arrow keys, Home and End go from ticket to ticket, and Enter opens one.',
    keys: ['↑', '↓', 'Home', 'End'],
    anchor: 'tickets',
    away: LIST,
    image: picture('list-keys')
  },
  {
    id: 'new-start',
    group: 'work',
    since: 1,
    title: 'Start',
    body: 'Start gives a ticket a Claude Code of its own, with its own copy of the repo and its own branch. Your tickets never get in each other\'s way.',
    anchor: 'start',
    away: 'Open the page of a ticket that is not started: Start is beside its title.',
    image: picture('new-start')
  },
  {
    id: 'terminal',
    group: 'work',
    since: 1,
    title: 'Your own Claude Code',
    body: `Type to it as in your own terminal; ${COLLAPSE_SHORTCUT} hides it and shows it again. The app never answers a question of Claude for you.`,
    keys: [COLLAPSE_SHORTCUT],
    anchor: 'terminal',
    away: TERMINAL,
    image: picture('terminal')
  },
  {
    id: 'new-ticket',
    group: 'work',
    since: 4,
    title: 'New ticket',
    body: `${NEW_TICKET_SHORTCUT} opens it anywhere${isMac ? ', also from a terminal' : ', but not from a terminal'}. Choose Jira to create the issue there too, or Slack to send a note to yourself.`,
    keys: [NEW_TICKET_SHORTCUT],
    anchor: 'new',
    away: 'The button “New” is above the list, or at the top of a narrow window.',
    image: picture('new-ticket')
  },
  {
    id: 'plan',
    group: 'work',
    since: 2,
    title: 'Claude\'s plan',
    body: 'In the tab Plan you ask Claude for a plan before it begins. Comment on its steps and send it back, or approve it with one click.',
    anchor: 'tab-plan',
    away: 'Open the page of a ticket: it is the second tab.',
    image: picture('plan')
  },
  {
    id: 'take-over',
    group: 'work',
    since: 6,
    title: 'Go on with a session you have begun',
    body: '“From a Claude Code session” in New ticket makes a ticket of what you have begun in a terminal. The folder stays your own: the app does not remove it.',
    anchor: 'new',
    away: 'Press “New” above the list of tickets, then “From a Claude Code session”.',
    image: picture('take-over')
  },
  {
    id: 'done-folder',
    group: 'work',
    since: 7,
    title: "A done ticket's folder goes",
    body: 'Ten seconds after “Mark done” the folder of the ticket goes, if nothing is lost by it, and Undo brings it back. Settings can ask first, or leave it.',
    anchor: 'done-folder',
    away: 'Open Settings: it is under General.',
    image: picture('done-folder')
  },
  {
    id: 'worktrees',
    group: 'work',
    since: 1,
    title: 'Worktrees',
    body: 'Every copy of your repos, with its branch, its ticket and its state. You can remove one there, and its branch is kept.',
    anchor: 'worktrees',
    away: 'Open Worktrees: its sign is at the left, or its name at the top of a narrow window.'
  },
  {
    id: 'model',
    group: 'work',
    since: 2,
    title: 'Model and effort',
    body: 'Choose both when you start a ticket. A started one shows them above its title: click there for another one.',
    anchor: 'model',
    away: 'Open the page of a ticket that was started: both are above its title.',
    image: picture('model')
  },
  {
    id: 'branch-form',
    group: 'work',
    since: 10,
    title: 'Branch names as your team writes them',
    body: 'The app suggests a new branch in the form of your server\'s branches. Without a Jira key, Start says how they begin and offers keys from the thread.',
    anchor: 'start',
    away: 'Start a ticket: a line under the branch name says what was found. Settings shows it below "Branch template".',
    image: picture('branch-form')
  },
  {
    id: 'columns',
    group: 'work',
    since: 2,
    title: 'Tickets beside each other',
    body: `In a wide window, ${ALT}click a ticket or drag it into the page: it opens beside the one at hand, with its own terminal. Up to four fit.`,
    keys: [`${ALT}Enter`, ...(isMac ? ['⌃⌘←', '⌃⌘→'] : ['Ctrl+Alt+←', 'Ctrl+Alt+→'])],
    anchor: 'tickets',
    away: LIST,
    wideOnly: true,
    image: picture('columns')
  },
  {
    id: 'ticket-window',
    group: 'work',
    since: 6,
    title: 'A ticket in its own window',
    body: 'Takes a ticket out, for another screen: its page above, its terminal below. The same button on the terminal takes out the terminal alone.',
    anchor: 'ticket-window',
    away: 'Open the page of a ticket: the button is at the right of its title.',
    image: picture('ticket-window')
  },
  {
    id: 'images',
    group: 'work',
    since: 2,
    title: 'Images and files',
    body: 'Press Attach above the terminal, or paste an image or drop files on it. Their paths go into your draft, and nothing is sent until you press Enter.',
    ...(isMac && { keys: ['⌘V'] }),
    anchor: 'attach',
    away: TERMINAL,
    image: picture('images')
  },
  {
    id: 'code-tool',
    group: 'work',
    since: 9,
    title: 'Claude knows your code',
    body: 'Claude asks the app where something in the code is and who uses it, in place of many searches. The app reads the code on this Mac and writes nothing.',
    anchor: 'code-tool',
    away: 'Open Settings: the switch is under General.'
  },
  {
    id: 'skills',
    group: 'work',
    since: 4,
    title: 'Skills that come with the app',
    body: 'They tell Claude how to answer a question, fix a fault, look into something or review a change. If you have a skill for the same work, yours goes first.',
    anchor: 'skills',
    away: 'Open Settings and go to Prompts: the skills are below the exact text.',
    image: picture('skills')
  },
  {
    id: 'session-loads',
    group: 'work',
    since: 11,
    title: 'What a ticket session loads',
    body: 'Turn off the connectors of claude.ai, or plugins of your Claude Code, for the sessions of tickets: fewer tokens at each start. All are on until you do.',
    anchor: 'session-loads',
    away: 'Open Settings: it is in the Claude Code section, below the model.',
    image: picture('session-loads')
  },
  {
    id: 'port',
    group: 'work',
    since: 6,
    title: 'A port for each ticket',
    body: 'Each ticket has a number of its own for a server, so two of them never get in each other\'s way. While something listens there, a press opens it.',
    anchor: 'port',
    away: 'Open the page of a started ticket: the port is in the line above its title.',
    image: picture('port')
  },
  {
    id: 'restore',
    group: 'work',
    since: 2,
    title: 'A folder that is gone',
    body: 'If the folder of a ticket was deleted, Resume says what comes back and what does not. One click makes it again, with the same conversation.',
    anchor: 'terminal',
    away: 'Press Resume on a ticket whose folder is gone.',
    image: picture('restore')
  },
  {
    id: 'alerts',
    group: 'happens',
    since: 1,
    title: 'When a ticket needs you',
    body: `Its row glows, and with the app in the background you get a notification. ${BADGE} counts them, and the keys open the one that waits longest.`,
    keys: [NEXT_NEEDS_YOU],
    anchor: 'status-bar',
    away: 'Settings has a switch for each kind, under Notifications.',
    image: picture('alerts')
  },
  {
    id: 'questions',
    group: 'happens',
    since: 5,
    title: 'All questions on one page',
    body: 'Every question of every Claude, with all of what it wants to run. Allow it once, or say No and why, without going into the terminal.',
    anchor: 'questions',
    away: 'Press the bell: it is at the left, or at the top of a narrow window.',
    image: picture('questions')
  },
  {
    id: 'changes',
    group: 'happens',
    since: 4,
    title: 'Every line that changed',
    body: 'As it was, beside as it is. Press a line number to say something about it, and put all your comments into the terminal at once.',
    keys: ['N', ']', 'V', 'C'],
    anchor: 'tab-changes',
    away: 'Open the page of a ticket that has changed files: it is the fifth tab.',
    image: picture('changes')
  },
  {
    id: 'people',
    group: 'happens',
    since: 10,
    title: 'What people get from a change',
    body: 'About twelve situations: what is kept, sent back and shown, read from the code when you press. It finds some of what would go wrong, not all of it.',
    anchor: 'tab-changes',
    away: 'Open the page of a ticket that has changed files: it is above the files, in the fifth tab.',
    image: picture('people')
  },
  {
    id: 'testing',
    group: 'happens',
    since: 3,
    title: 'Is it tested?',
    body: 'Whether the tests passed, and on which code, by what the app saw run. Claude writes the plan, and you tick what only a person can try.',
    anchor: 'tab-testing',
    away: 'Open the page of a ticket: it is the sixth tab.',
    image: picture('testing')
  },
  {
    id: 'saw',
    group: 'happens',
    since: 6,
    title: 'What Claude says, and what the app saw',
    body: 'When Claude has finished: whether the tests passed on this code, and what is not committed or pushed. Where Claude says something else, both stand there.',
    anchor: 'tab-testing',
    away: 'Open the page of a ticket that has changes: it is on the sixth tab.',
    image: picture('saw')
  },
  {
    id: 'board',
    group: 'happens',
    since: 8,
    title: 'What a change does, before and now',
    body: 'Claude tells one example, how it ended before and how it ends now, and draws it only when you press. “Story” beside it plays the change step by step.',
    anchor: 'tab-graph',
    away: 'Open the page of a ticket that has changed files: it is in the fourth tab.',
    image: picture('board')
  },
  {
    id: 'graph',
    group: 'happens',
    since: 1,
    title: 'Which files feel it',
    body: 'Under “Story” stands every file of the change, with the files that rely on it. “Every function” draws the functions around it.',
    anchor: 'tab-graph',
    away: 'Open the page of a ticket: it is the fourth tab.'
  },
  {
    id: 'graph-window',
    group: 'happens',
    since: 4,
    title: 'The graph in its own window',
    body: 'Opens the board or the story of a ticket in a window for another screen. The chat about a change has such a button too.',
    anchor: 'own-graph',
    away: 'Open the page of a ticket and its tab Graph: the button is at the right of the tabs.',
    wideOnly: true,
    image: picture('graph-window')
  },
  {
    id: 'pull-review',
    group: 'happens',
    since: 4,
    title: 'Review a pull request',
    body: 'Choose “Pull request” in the tab Changes and paste a link. Comment on its lines, and send one review to GitHub through gh.',
    anchor: 'tab-changes',
    away: 'Open the page of a ticket: it is in the fifth tab.',
    image: picture('pull-review')
  },
  {
    id: 'why',
    group: 'happens',
    since: 1,
    title: 'Why / Impact',
    body: 'The change as a page to read: the problem, how it was solved, the other ways and why Claude did not take them, and what it means for others.',
    anchor: 'tab-why',
    away: 'Open the page of a ticket: it is the seventh tab.',
    image: picture('why')
  },
  {
    id: 'why-chat',
    group: 'happens',
    since: 4,
    title: 'Ask about a change',
    body: 'Beside Why / Impact a second Claude explains the change, answers your questions and asks you some, if you like. It changes no file.',
    anchor: 'tab-why',
    away: 'Open the page of a ticket: the chat is in the seventh tab, Why / Impact.',
    image: picture('why-chat')
  },
  {
    id: 'exploration',
    group: 'happens',
    since: 3,
    title: 'What Claude found out',
    body: 'And how sure it is. Beside it stands what the app saw it look at: files, searches, web pages and helpers.',
    anchor: 'tab-exploration',
    away: 'Open the page of a ticket: it is the third tab.',
    image: picture('exploration')
  },
  {
    id: 'agents',
    group: 'happens',
    since: 1,
    title: 'The helpers of Claude',
    body: 'A map of the helpers that Claude starts, and what each is doing: click one for more. Before a ticket is started its texts stand here.',
    anchor: 'tab-agents',
    away: 'Open the page of a ticket: it is the first tab.',
    image: picture('agents')
  },
  {
    id: 'same-file',
    group: 'happens',
    since: 6,
    title: 'Two tickets in one file',
    body: 'When another open ticket changes the same file, both pages say so, and whether it is on the same lines. One press shows the two beside each other.',
    anchor: 'same-file',
    away: 'It stands under the header of a ticket, once another one changes the same file.',
    image: picture('same-file')
  },
  {
    id: 'head-lines',
    group: 'happens',
    since: 7,
    title: 'One line under the title',
    body: 'What a ticket has to tell you stands in one place: the most urgent whole, and "2 more" opens the others. It says when one of those needs a look.',
    anchor: 'head-lines',
    away: 'It stands under the title of a ticket, once that has something to tell you.',
    image: picture('head-lines')
  },
  {
    id: 'memory',
    group: 'happens',
    since: 5,
    title: "Claude's memory",
    body: 'The header shows how full it is. When Claude Code shortens a long conversation, a line leads to what Claude knew before: the commands, the ideas and more.',
    anchor: 'memory',
    away: 'Open the page of a ticket that was started: it is above its title.',
    image: picture('memory')
  },
  {
    id: 'usage',
    group: 'happens',
    since: 4,
    title: 'Usage and limits',
    body: 'The ring above Settings shows what is left, of Claude and of Codex once it is installed. Press it for each limit and when it starts again.',
    anchor: 'usage',
    away: 'In a small window the ring is in the header, before Settings.',
    image: picture('usage')
  },
  {
    id: 'app-usage',
    group: 'happens',
    since: 10,
    title: 'What the app itself uses',
    body: 'The ring above Settings also says what the checks and other runs of Tallyho itself took, today and in seven days. Your ticket sessions are not counted there.',
    anchor: 'usage',
    away: 'In a small window the ring is in the header, before Settings.',
    image: picture('app-usage')
  },
  {
    id: 'meetings',
    group: 'happens',
    since: 5,
    title: "Today's meetings",
    body: "A line above the page shows today's meetings, from the Mac's calendar or through Claude, as you choose. A press on one joins its call.",
    anchor: 'meetings',
    away: 'Open Settings, go to Meetings and choose where they come from.',
    image: picture('meetings')
  },
  {
    id: 'settings',
    group: 'yours',
    since: 1,
    title: 'Settings',
    body: 'Themes, fonts, the prompts and the watcher. Small things are saved as you change them; prompts and commands wait for “Save”.',
    keys: [SAVE_SHORTCUT],
    anchor: 'settings',
    away: 'Open Settings: its sign is at the left, or its name at the top of a narrow window.',
    image: picture('settings')
  },
  {
    id: 'themes',
    group: 'yours',
    since: 1,
    title: 'Themes',
    body: 'Pick one theme for light mode and one for dark mode, built in or from a file of your own. Each pick is saved at once, with Undo.',
    anchor: 'themes',
    away: APPEARANCE
  },
  {
    id: 'layouts',
    group: 'yours',
    since: 1,
    title: 'Three layouts',
    body: 'The terminal below the page, beside it, or in its place. The switch at the top changes it, and the app remembers it.',
    anchor: 'layouts',
    away: 'The switch is at the right of the title bar.',
    wideOnly: true,
    image: picture('layouts')
  },
  {
    id: 'prompts',
    group: 'yours',
    since: 1,
    title: 'Prompts',
    body: 'What the app adds to the first message of a ticket, word for word. You can add lines of your own for each kind of ticket.',
    anchor: 'prompts',
    away: 'Open Settings and go to Prompts.'
  },
  {
    id: 'setup',
    group: 'yours',
    since: 8,
    title: 'What the app needs',
    body: 'The first screen says whether git and Claude Code are there and you are signed in, with the command to copy for what is missing. The app installs nothing itself.',
    anchor: 'setup',
    away: 'Open Settings and go to About.',
    image: picture('setup')
  },
  {
    id: 'fonts',
    group: 'yours',
    since: 2,
    title: 'Fonts and text size',
    body: "Choose the font for the terminal and code, the font for all other text, and the size of the terminal's text.",
    anchor: 'fonts',
    away: APPEARANCE,
    image: picture('fonts')
  },
  {
    id: 'sidebar',
    group: 'yours',
    since: 4,
    title: 'Hide the sidebar',
    body: `${SIDEBAR_SHORTCUT} hides the sidebar and brings it back, but in Settings it saves. While hidden, rest the pointer at the left edge of the window to look in.`,
    keys: [SIDEBAR_SHORTCUT],
    anchor: 'sidebar',
    away: 'The button is at the left of the title bar.',
    wideOnly: true,
    image: picture('sidebar')
  },
  {
    id: 'resize',
    group: 'yours',
    since: 2,
    title: 'Resize the areas',
    body: 'Drag the line beside the list, or the one between the page and the terminal. A double click brings its first size back.',
    anchor: 'divider',
    away: 'The lines are beside the list and at the edge of the open terminal.',
    wideOnly: true
  },
  {
    id: 'keep-awake',
    group: 'yours',
    since: 2,
    title: 'Keep the Mac awake',
    body: 'Turn it on in Settings, and the Mac does not go to sleep while Claude works. It uses more battery, and closing the lid still puts the Mac to sleep.',
    anchor: 'keep-awake',
    away: 'Open Settings: it is at the top, under General.'
  },
  {
    id: 'watcher',
    group: 'apps',
    since: 1,
    title: 'The watcher',
    body: 'While you are at your computer it has Claude Code look for messages and tickets that need you. You say what it may read, and each look costs a little.',
    anchor: 'watcher',
    away: 'Open Watcher: its sign is at the left, or its name at the top of a narrow window.'
  },
  {
    id: 'conversation',
    group: 'apps',
    since: 2,
    title: 'Slack messages',
    body: 'A thread, or the direct messages of one conversation, is one ticket, with names and links made easy to read. “Original” shows each message as it was saved.',
    anchor: 'conversation',
    away: 'Open the page of a ticket from Slack; once it is started, unfold the thread in its header.',
    image: picture('conversation')
  },
  {
    id: 'slack-reply',
    group: 'apps',
    since: 4,
    title: 'Answer in Slack',
    body: 'Write your answer under a Slack conversation. The button says whether it is sent or put into Slack as a draft, and nothing goes out without your click.',
    keys: [SEND_KEYS],
    anchor: 'slack-reply',
    away: 'Open a ticket from Slack: the field is under its messages.',
    image: picture('slack-reply')
  },
  {
    id: 'jira-status',
    group: 'apps',
    since: 2,
    title: 'The Jira status',
    body: 'Click the status in the header of a Jira ticket to see which changes Jira allows you, and pick one. Nothing in Jira changes without your click.',
    anchor: 'jira-status',
    away: 'Open the page of a ticket from Jira: the status is in its header.',
    image: picture('jira-status')
  },
  {
    id: 'slack-groups',
    group: 'apps',
    since: 11,
    title: 'Your Slack groups',
    body: 'Messages that tag a Slack group you are in stand in a part of the list of their own. The app finds the groups and asks which are yours.',
    anchor: 'tickets',
    away: 'Open the list at the left.',
    image: picture('slack-groups')
  },
  {
    id: 'jira-token',
    group: 'apps',
    since: 1,
    title: 'Jira with an API token',
    body: 'With your site, your email and an API token the app reads your Jira tickets itself, without a check by Claude Code.',
    anchor: 'jira-token',
    away: 'Open Settings and go to Jira.'
  },
  {
    id: 'left-out',
    group: 'apps',
    since: 5,
    title: 'Messages from apps',
    body: 'What an app writes in Slack makes no ticket and no alert. Where Slack does not call it an app: right click its ticket, then "Leave out messages from…".',
    anchor: 'tickets',
    away: LIST,
    wideOnly: true,
    image: picture('left-out')
  },
  {
    id: 'check-model',
    group: 'apps',
    since: 10,
    title: 'Checks on a small model',
    body: 'A check only fetches, and the app reads the answers itself. So a small, cheap model such as Haiku is enough, and the Watcher panel offers it.',
    anchor: 'watcher',
    away: 'Open Watcher: its sign is at the left, or its name at the top of a narrow window.',
    image: picture('check-model')
  },
  {
    id: 'teams',
    group: 'apps',
    since: 2,
    title: 'Microsoft Teams',
    isBeta: true,
    body: 'If you turn it on in Settings, the app also looks for messages in Teams that wait for you. Not yet tried with a real Teams account.',
    anchor: 'teams',
    away: 'Open Settings and go to Watcher.'
  }
]

/** What the centred card says of a place that is not on screen. */
export const awayWords = (f: Feature, phone: boolean): string => (phone && f.wideOnly ? 'This needs a wider window.' : f.away)
