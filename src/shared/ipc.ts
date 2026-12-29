import type { AppUsage } from './appUsage'
import type { Notice } from './alerts'
import type { BoardApi } from './board'
import type { PeopleApi } from './people'
import type { ChangedFile, ChangeImpact } from './changeImpact'
import type { DiagramGraph } from './diagram/types'
import type { DiffList, ReadBody } from './diff'
import type { TdEvent } from './events'
import type { Findings } from './exploration'
import type { FolderMoved, FolderTarget, OwnFolder } from './folders'
import type { JiraCredentials, JiraStatus } from './jira'
import type { JiraMoveResult, JiraMoves, JiraRoute, JiraVia } from './jiraMoves'
import type { ReplyOnWay, ReplyOver, ReplyPlace, ReplyRequest, ReplyResult, ReplyWay } from './slackReply'
import type { Checkpoint, TicketMemory } from './memory'
import type { ModelChange, ModelChoice } from './modelChoice'
import type { IssueFor, JiraFormResult, JiraNewWay, JiraProject, JiraTypesResult, NewIssueRequest, NewIssueResult, NoteRequest, NoteResult, OpenSessions, TakeOverResult } from './newTicket'
import type { Approval, PlanCommentInput, PlanResult, TicketPlan } from './plans'
import type { HeldQuestion, QuestionResult } from './questions'
import type { OutsideResult, OutsideSource, OutsideTicket, OutsideWays } from './outsideSearch'
import type { EpicAsked, EpicResult } from './epicTasks'
import type { PromptPack } from './promptPack'
import type { PullResult } from './pulls'
import type { FolderLook, HalfDone, RestoreResult } from './restore'
import type { CommentInput, ReviewNotes, ReviewRequest, ReviewResult, SendResult } from './review'
import type { DoneFolder } from './doneFolder'
import type { GroupsView } from './groupCandidates'
import type { MatchView } from './matches'
import type { PutAway, SameFile } from './sameFile'
import type { Saw } from './saw'
import type { BranchFound } from './branchForm'
import type { Settings } from './settings'
import type { SetupCheck, SetupCommand } from './setupCheck'
import type { ForChat, KeptUnsent, SideChat, SideQuestion, SideResult, SideWords } from './sideChat'
import type { SessionPluginsView } from './sessionLoads'
import type { SettingsPatch } from './settingsPatch'
import type { CodeLook } from './testing/look'
import type { TestPlan, Tick } from './testing/plan'
import type { TeamsStatus } from './teamsStatus'
import type { Theme } from './theme'
import type { Beside } from './beside'
import type { Busy, Worked } from './whoLeads'
import type { TicketSummary } from './summary'
import type { NewStartMode, NewTicketInput, Ticket, TicketSource } from './ticket'
import type { ProviderUsage } from './usage'
import type { MeetingOpened, MeetingPage, MeetingsFrom, MeetingsView } from './meetings'

/** Without `model` or `effort`, Claude Code's own choice, also for a ticket that had another before. */
export interface StartOptions extends ModelChoice {
  mode: NewStartMode
  branch?: string
  repoPath?: string
  /** In plan mode, for this start alone: Claude shows its plan and waits before it changes anything. */
  plan?: true | undefined
}

/** Why a ticket's last Start or Resume failed. */
export interface StartProblem {
  /** The reason, for the user. It can have many lines, such as a setup command's output. */
  message: string
  /** What Start was asked to do; absent when it was a Resume. */
  options?: StartOptions
  /** Of a Resume whose folder is gone: what can be made again of it. */
  folder?: FolderLook
  /** Set by the window alone: it was asked for with "Resume in its own window", and so is the next try. */
  goesOut?: true
}

export interface TestingNotes {
  plan: TestPlan | null
  ticks: Tick[]
  findings: Findings | null
}

/** How a failed Resume's reason begins when the ticket's folder is gone: the window then asks what can be made again. */
export const FOLDER_GONE = 'The working folder is gone'
/** The same for one that git was stopped in while it made it. */
export const HALF_MADE = 'The working folder is only half made'

/** How a Resume's reason begins when the conversation is open somewhere else, and when nobody can tell: then a second press goes on. */
export const STILL_OPEN = 'Still open in another terminal'
export const STILL_RUNNING = 'Still running in the background of Claude Code'
export const OPEN_IN = 'This conversation is open in'
export const NOBODY_KNOWS = 'Nobody can tell'
/**
 * For a worktree that `claude --worktree` has made: by its page on worktrees it takes one without changes away when the session is closed, with its branch,
 * and asks about any other. So it is said before he closes one.
 */
export const KEEP_WORKTREE = 'If Claude Code asks, keep the worktree. It removes one without changes by itself.'
export const isClaudesPlace = (folder: string): boolean => folder.includes('/.claude/worktrees/')
/** Nothing has failed: the Resume waits for the user. */
export const isOpenElsewhere = (message: string): boolean => [STILL_OPEN, STILL_RUNNING, OPEN_IN, NOBODY_KNOWS].some((words) => message.startsWith(words))

/**
 * What `claude --resume` says about a conversation it does not have, in terminal output without its escape sequences: a
 * space may have been drawn as a cursor move, and then it is not there.
 */
export const saysNoConversation = (output: string): boolean => /No\s*conversation\s*found/.test(output)

/** How a notice of `settings.notices` ends about a ticket that is left out of the list. Main reads its file again for the next list. */
export const TICKET_NOT_SHOWN = 'Its ticket is not shown.'

/** How a notice of `settings.notices` begins that says which tickets the app merged at launch. */
export const MERGED_NOTICE = 'Merged '

/**
 * A notice of `settings.notices` that the window also shows outside Settings: a file that could not be read, a damaged
 * settings.json that leaves the watcher off, for which its panel gives no reason, or tickets that were merged. One value that was
 * repaired waits in Settings.
 */
export const isFileNotice = (notice: string): boolean => notice.startsWith(MERGED_NOTICE) || /so nothing was changed in it\b|the watcher (was )?left off/.test(notice)

/** The most characters main takes in one `terminal.write`; the window sends a longer paste in pieces. */
export const MAX_TERMINAL_WRITE = 64 * 1024

/** The largest image main saves for Claude Code. The window reads no more of one than it takes to be too large. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
/** The most images in one paste, and the most files in one drop. */
export const MAX_PASTED_IMAGES = 10
export const MAX_DROPPED_FILES = 50

/** Why an image, a file or the text behind one was not pasted, as the terminal says it. No path is ever in one. */
export const PASTE_REFUSED = {
  trustQuestion: 'Answer the trust question first',
  notRunning: 'Start the session first',
  notReady: "Claude Code isn't ready for a paste yet",
  tooManyImages: `Paste at most ${MAX_PASTED_IMAGES} images at a time`,
  tooLarge: 'That image is over 20 MB',
  notAnImage: "This isn't an image Claude Code can read",
  notSaved: "That image couldn't be saved",
  tooManyFiles: `Drop at most ${MAX_DROPPED_FILES} files at a time`,
  noPath: 'That file has no path on this Mac',
  unreachable: "That file can't be reached",
  oddName: "That file's name has a character that can't be pasted",
  textLost: 'The session ended before your text was pasted'
} as const

/** `hasSigns`: a sign stands for each character that nobody would see. `isOther`: a hook of the user made another command of it, and that one ran. */
export interface CopiedCommand {
  copied: true
  hasSigns?: true
  isOther?: true
}

/**
 * What main answers when it will not do something, however often it is tried: a call that rejects may work the next time.
 * `refused` says why, and is shown as it is.
 */
export interface Refusal {
  refused: string
}

/** What came of joining tickets. */
export interface Joined {
  /** The id of the one that leads. */
  lead: string
  /** The number of this join, for "Undo". */
  n: number
  /** Whether Claude's running session has it as a draft, or why not. Absent when none runs. */
  told?: TellResult
}
/** What the window has said before the press, where Claude has worked in more than one of the tickets. Main ends no other session, and none for another reason. */
export interface PauseSaid {
  /** The ids of those whose session is paused. */
  pauses: readonly string[]
  /** Those of them for which the user has chosen to end it, each with all that stood in the way of that when he did. For anything else it does not count. */
  endsNow?: ReadonlyArray<{ id: string; busy: readonly Busy[] }>
}
/**
 * `draftStays`: the text about the join may still stand in Claude's prompt, not sent. Nobody but the user can take it out there. `ended`: the keys of
 * those whose session that join had ended. It stays so until a Resume.
 */
export interface JoinUndone {
  ok: true
  draftStays?: true
  ended?: string[]
}
/** A write has failed on the way of a join or of its "Undo", and so has the way back: `refused` names what is still joined, and "Undo" tries it again. */
export interface HalfJoined extends Refusal {
  still: { lead: string; n: number; ids: string[] }
}
/**
 * `ok`: it stands in Claude's prompt, not sent, or stood there before. `reason` is shown as it is. `unread`: it was typed, but what the session of one of
 * them knew could not all be read. So that one is not noted as told, and the words say how to go on.
 */
export type TellResult = { ok: true; unread?: string } | { ok: false; reason: string }
/** `joined`: once the issue is there, what came of joining it with the ticket that it was made for. A refusal takes nothing back of the issue. */
export type IssueForResult = NewIssueResult & { joined?: Joined | HalfJoined | Refusal }

/** `reason` is shown as it is. */
export type PasteResult = { ok: true } | { ok: false; reason: string }

/**
 * `draft`: the command that stands in the terminal now. It changes the session once the user presses Enter. Without it the choice
 * holds from the next Resume. When refused, `reason` is shown as it is, and nothing was kept.
 */
export type ModelChoiceResult = { ok: true; ticket: Ticket; draft?: string } | { ok: false; reason: string }

/** Why the command for a chosen model or effort was not typed into a session, and what helps. */
export const CHOICE_REFUSED = {
  trustQuestion: 'Answer the trust question in the terminal first, then choose again.',
  question: 'Claude Code may have a question open. Answer it in the terminal first, then choose again.',
  notReady: "Claude Code isn't ready yet. Try again in a moment.",
  textInPrompt:
    "There may be text in Claude Code's prompt, and the command needs an empty one. Press Ctrl+S in the terminal to put the text aside, then choose again. Ctrl+S also brings it back."
} as const

/** Why a request (Refresh, "Ask Claude for the story", "Ask Claude to run what is left") was not typed, and what helps. */
export const REFRESH_REFUSED = {
  question: 'Claude Code may have a question open. Answer it in the terminal first, then ask again.',
  notReady: "Claude Code isn't ready yet, so nothing was typed. Try again in a moment."
} as const

/** What a Start or Resume rejects with when the ticket was marked done meanwhile: nothing failed, so nothing is shown. */
export const START_CANCELLED = 'Start cancelled'

export interface Capabilities {
  version: string
  supported: boolean
  /** True when the feature set was confirmed against a real Claude Code release. */
  verified: boolean
  floor: string
  sessionIdFlag: boolean
  appendSystemPromptFile: boolean
  pluginDir: boolean
  permissionModeFlag: boolean
  /** `--permission-mode dontAsk`: would-be prompts become denials. The watcher needs it. */
  permissionModeDontAsk: boolean
  httpHooks: boolean
  toolsFlag: boolean
  permissionRequestHook: boolean
  /** Elicitation, StopFailure and Interrupt hook events exist (2.1.352 verified); PostToolUseFailure is registered with them. Older CLIs never see these names. */
  extendedHookEvents: boolean
  /** `--no-session-persistence` (print mode): watcher checks leave no transcript behind (2.1.352 verified). */
  noSessionPersistence: boolean
  /**
   * The `outputStyle` setting passed with `--settings` selects the plugin's style for one session (2.1.353: a real run's
   * system/init line reported it). Without it, Settings → Prompts says how to turn the style on with /output-style.
   */
  outputStyleSetting: boolean
  /**
   * The `attribution` setting passed with `--settings` turns off Claude Code's commit and PR attribution for one session
   * (Settings → About). From 2.1.353, where the per-session `--settings` path was proven. Without it, About says how to
   * change it in Claude Code's own settings.
   */
  attributionSetting: boolean
  /**
   * `disableClaudeAiConnectors` and `enabledPlugins` passed with `--settings` leave parts out of one session ("What a ticket session
   * loads"). From 2.1.353, where the per-session `--settings` path was proven; the two keys are by Claude Code's settings docs.
   */
  loadSettings: boolean
  /** A plan, or another question of the main Claude, can be answered by an http hook that waits for the user's click (2.1.356 measured). Without it there is only the terminal. */
  planHook: boolean
  /** A side conversation that branches off a session, with tools that can only read (2.1.358 measured, src/main/side/). Without it there is none. */
  sideChat: boolean
  /** `claude agents --json` lists the sessions on this Mac (2.1.358 measured, src/main/claude/sessionList.ts). Without it nobody can tell whether a conversation is open elsewhere. */
  sessionList: boolean
  /** PreCompact and PostCompact are registered, and the bodies of the other hooks say how large Claude's memory is (from 2.1.345 by the hooks docs, 2.1.358 measured). */
  memoryHooks: boolean
}

export interface ClaudeInfo {
  binary: string | null
  version: string | null
  caps: Capabilities | null
  /** Plain-language reason Start is unavailable; absent when Claude Code is usable. */
  problem?: string
  /** "Claude Code updated from 2.1.352 to 2.1.353": set for the rest of the launch that first saw the new version. */
  versionChange?: string
}

/** One place the app itself connects to (Settings → About). Claude Code's own traffic is never an entry. */
export interface NetworkEntry {
  /** A host name, or for a repo's setup or clean-up command, the command, or the name of a program that the app starts by itself. */
  host: string
  why: string
}

export interface WorktreeInfo {
  path: string
  branch: string | null
  head: string
  isMain: boolean
  locked: boolean
  prunable: boolean
}

export interface WorktreeHealth {
  dirty: boolean
  /** Number of changed or untracked paths (git status --porcelain lines); absent when git could not say. */
  changes?: number
  unpushed: number | null
  hasUpstream: boolean
  /** The worktree is still listed by git, but its folder is gone: nothing else here is known. */
  missing?: true
  /** What git was in the middle of there: it goes with the worktree. `branch`: that of a rebase, which git itself calls none until it is over. */
  halfDone?: { what: HalfDone; branch?: string }
}

/** `cleanup`: what the clean-up command of the repo has printed. It failed, and nothing was removed. */
export type RemoveResult = { ok: true } | { ok: false; reason: string; cleanup?: string }

export type ImpactResult =
  /**
   * `total`: how many pieces of code there are to show, before any is folded or cut. `approximate`: changed lines were matched to the graph only
   * roughly, as where teammates changed the same files.
   */
  | { kind: 'ok'; graph: DiagramGraph; changedCount: number; total: number; truncated: boolean; approximate?: true }
  /** 'no-code': no file of the folder is in a language that the app knows. `sameAs`, with 'no-changes': no file of the ticket differs from this, its default branch. */
  | { kind: 'empty'; reason: 'no-code' | 'no-changes'; approximate?: true; sameAs?: string }
  | NoWorktree
/** `why`: the ticket has a folder, but git has nothing to say of it: one sentence for the user. */
export type NoWorktree = { kind: 'empty'; reason: 'no-worktree'; why?: string; approximate?: undefined; sameAs?: undefined }
/** What a ticket changed, and what relies on it. */
export type ChangeResult =
  | NoWorktree
  | {
      kind: 'ok'
      files: ChangedFile[]
      /** The commit that their lines are counted against, for main: the Changes tab reads the lines from there. */
      since?: string
      /** With no files: none differs from this, the ticket's default branch. */
      sameAs?: string
      repo: string
      /** `none`: there is no code that the app knows. `making`: the first reading goes on, and whoever asks again gets it. */
      graph: { kind: 'none' } | { kind: 'making' } | { kind: 'unreadable'; message: string } | { kind: 'ok'; approximate?: true; impact: ChangeImpact }
    }
/** Days of a long absence that the watcher does not read by itself (design section 4). As many checks as days. */
export interface OlderDaysStatus {
  /** Not read yet. */
  days: number
  /** The user has asked for them, and this is how far it is. */
  reading?: { day: number; of: number }
  /** The notice about them was neither dismissed (`olderDays('told')`) nor answered: the window shows it. */
  isNew?: true
}
/** What the user wants with them, or that the notice was dismissed. */
export const OLDER_ANSWERS = ['read', 'leave', 'told'] as const
export type OlderAnswer = (typeof OLDER_ANSWERS)[number]

export type WatcherStatus = {
  /** `error`: the last check failed and another is scheduled. `stopped`: it will not check again until Resume. */
  state: 'off' | 'idle' | 'checking' | 'paused' | 'error' | 'stopped'
  /** Start of the last check that read Slack. */
  lastCheckAt?: number
  /** Start of the last check whose Jira list was taken. */
  lastJiraSyncAt?: number
  nextCheckAt?: number
  pausedReason?: 'offline' | 'locked' | 'idle'
  message?: string
  /** Why the last check did not read Slack, and when its messages will be read. Also the end of `message`. */
  unread?: string
  /**
   * Why it is `error` or `stopped`: a failed run (`api`), a run that hit the time limit, read tools the user's permissions
   * denied (`denied`: a setting to fix, not counted toward the failure cap), the failure cap, a Claude Code too old for it,
   * or no Slack or Jira connector visible to Claude Code on the first check (`setup`).
   */
  errorKind?: 'api' | 'timeout' | 'denied' | 'stopped' | 'update' | 'setup'
  /**
   * This launch keeps the watcher off (TD_WATCHER=0, TD_NO_WATCHER, or a smoke, e2e or screenshot run): `message` says
   * why, and the on/off switches are disabled.
   */
  held?: boolean
  /** Whose answers the app could not read twice in a day or more, so that Claude copies them. */
  copies?: Array<'slack' | 'jira'>
  /** While there are any, in every state, unless the user does not want Slack read. */
  older?: OlderDaysStatus
  /** No check runs: the user has not said yet what one may read of Slack (`slackScope`). The window asks. */
  asks?: boolean
  /**
   * With `asks`: what one check would read once beyond its days, because older tickets that are open were never read. Their
   * threads, or the user's own direct messages of up to 14 days. The question says it.
   */
  olderTickets?: Array<'threads' | 'messages'>
  /** Idle, and no check runs with these settings: Slack is not to be read, and Jira is not for a check to read. `message` says which. */
  hasNothing?: boolean
}

/** Pause or Resume: done, or refused because this launch holds the watcher off (the reason, as the switches show it). */
export type WatcherSwitchResult = { ok: true } | { ok: false; reason: string }

/** One watcher check: one `claude -p` process. Tool names only, never their inputs or results, but for why a search failed. */
/** `names`: the first few of those who wrote them. */
export interface LeftOutMessages {
  messages: number
  names: string[]
}

export interface WatcherRun {
  /** The run's session id (passed to Claude Code as --session-id). */
  id: string
  startedAt: number
  /** Set once the run has finished. */
  durationMs?: number
  /**
   * `cancelled`: the app stopped it (Pause, quit); not a failure. `ok-with-denials`: the check finished, but Claude Code
   * refused tools that are not reading tools (a message may have asked for them); it counts as a finished check.
   */
  outcome: 'running' | 'success' | 'ok-with-denials' | 'failed' | 'timeout' | 'cancelled'
  /** Tool calls in order, by name. */
  tools: string[]
  /** Slack threads reported (add_to_inbox calls, without those sent back for want of a link). */
  slackItems: number
  /** Channel threads that it reported although nothing in them mentions the user: no ticket was made. */
  leftOut?: number
  /** Messages for the user that an app wrote, as Slack says, and those of conversations that he leaves out by hand: no ticket was made. */
  fromApps?: LeftOutMessages
  byHand?: LeftOutMessages
  /** The keys of the tickets that went to Done, as only an app had written in them. */
  closed?: string[]
  /** Jira tickets sent with sync_jira. */
  jiraTickets: number
  /** Claude Code's final text, shortened. */
  result?: string
  error?: string
  /** What was refused (`ok-with-denials`), and that a finished check did not read Slack, in plain words. */
  warning?: string
  /** Tools Claude Code refused to run (the result's permission_denials). */
  denied?: string[]
  /**
   * Whether Claude Code's init line had a tool of the Slack and of the Jira (Atlassian) connector that the check may use, of Slack
   * a search that sees direct messages; absent without that line. For one that had none: `loading`, its server was still
   * connecting; `signedOut`, it waits for a sign-in; `notAllowed`, a Slack search that is there and not among the watcher's
   * tools, with `notAllowedThread`, what reads the threads of that connector; `publicOnly`, the only one that is among them, which sees public channels only.
   * For a user who lets a check read only public channels `slack` means a search of these, and `noPublicSearch` is the one that the
   * connector has instead, which is not known to see only these.
   */
  connectors?: { slack: boolean; jira: boolean; loading?: Array<'slack' | 'jira'>; signedOut?: Array<'slack' | 'jira'>; notAllowed?: string; notAllowedThread?: string; publicOnly?: string; noPublicSearch?: string }
  /** It searched for mentions, direct messages and the user's own ones, and no search was lost. Absent in runs of version 1.1. */
  slackRead?: boolean
  /** An older day of which nothing is missing but the search for what the user has answered since. */
  lacksAnswers?: boolean
  /** Why a search failed, in Slack's words, shortened. */
  slackError?: string
  /** A finished check that read Slack: the end of its window, where the next one begins. */
  readUpTo?: number
  /** It made the one look back at the user's own direct messages. */
  lookedBack?: boolean
  /** How it got what it was to read: `courier`, or in fixed words why Claude copied it (checkWays.ts). */
  way?: { slack?: string; jira?: string }
  /** The small model that the user has for the checks, and that Claude Code does not have: it ran on Sonnet. */
  refusedModel?: string
  /** Its Jira list was taken. */
  jiraSynced?: boolean
  /** It failed because the app could not take a report, whatever else was refused. */
  reportFailed?: boolean
  /** It was stopped, as Claude Code made a call that the app was not asked about, or had refused: nobody can say what it would read. */
  unguarded?: boolean
  /** The app refused each search that it was for, as they would have brought more than they may. `error` says what was wrong. */
  noSearchPassed?: boolean
}

/** One entry in Settings → Appearance's theme list: a built-in, or a file in the user's themes folder (spec §5.6, §5.7). */
export interface ThemeInfo {
  /** A file that is not a theme uses its file name (which can never be a theme id). */
  id: string
  name: string
  /** Absent for a file that could not be read as a theme. */
  type?: Theme['type']
  author?: string
  license?: string
  source?: string
  origin: 'builtin' | 'user'
  /**
   * The file's name in the themes folder. Every user entry has one, except the closing note that says only the first
   * files were listed.
   */
  file?: string
  /**
   * Why the file does not load, or, alongside `theme`, warnings that still let it load ("Low contrast", "Accent matches
   * a status colour"). Plain text from an untrusted file: never markup, never a link.
   */
  problems: string[]
  /** Present only when the theme loads: no problems, or warnings only. */
  theme?: Theme
}

/** `cancelled`: the file dialog was closed without a choice, so there is nothing to tell the user. */
export type ThemeImportResult = { ok: true; id: string } | { ok: false; reason: string; cancelled?: true }

/** What Settings → Prompts shows for one ticket type (spec §5.9 item 6): the exact text main writes for a session. */
export interface PromptPreview {
  type: TicketSource
  /** The app's own lines for an example ticket of this type, exactly as a session gets them before any additions. */
  appText: string
  /** Added for a ticket started with No repo copy. */
  noCopyLines: string
  /** In `appText`, about what a change affects: they are not there with No repo copy. */
  impactLines: string
  /** The first of the rules in `appText`, which is not there with No repo copy either. */
  scopeLine: string
  /** The skills that come with the app: the one that `impactLines` name first. `when` is what Claude chooses by. */
  skills: Array<{ name: string; when: string; text: string }>
  /** The readable output style; `perSession` when Claude Code can select it for each ticket session. */
  style: { id: string; text: string; perSession: boolean }
}

/** One file in the prompt packs folder: a pack, shown in full, or the reason it is not one. */
export interface PromptPackInfo {
  /** The pack's id; a file that is not a pack uses its file name (which can never be a pack id). */
  id: string
  name: string
  author?: string
  /** Every entry has one, except the closing note that says only the first files were listed. */
  file?: string
  /** Why the file cannot be used. Plain text from an untrusted file: never markup, never a link. */
  problems: string[]
  /** Present only when the pack can be used: its text, cleaned, exactly as a session gets it. */
  pack?: PromptPack
  /** With `pack`: its content hash, which a choice of this pack carries back, so main knows what text was shown. */
  hash?: string
}

/**
 * `turnedOff`: the pack in use was turned off for this import, and stays off until it is read and chosen again. On a
 * failed import it means the turn-off was saved but the file could not be copied.
 */
export type PromptPackImportResult = { ok: true; id: string; turnedOff?: true } | { ok: false; reason: string; cancelled?: true; turnedOff?: true }

/** How many tickets can be in windows of their own. */
export const MAX_OUT = 3
/** What such a window shows: the ticket's live terminal alone, or all of the ticket with its terminal below. Both hold the terminal, and one window changes between them. */
export const FACES = ['terminal', 'ticket'] as const
export type Face = (typeof FACES)[number]
/** What a small window shows by main's word. `n` counts up with each change, as two of them can cross each other on their way. */
export interface FaceNow {
  face: Face
  n: number
}
/** The tickets that are in windows of their own, and of these the ones that are there with all of their page. */
export interface TicketsOut {
  out: string[]
  whole: string[]
}
/** What is taken of the screen of a session that has ended in a small window: so many lines, each of so many characters. */
export const MAX_LAST_SCREEN = 200
export const MAX_SCREEN_LINE = 4000

/**
 * The parts of a ticket that can be read in a window of their own. Another one gets its name here, its list of what it may ask for in
 * src/main/windows/gate.ts, and its page in src/renderer/src/popout/PageWindow.tsx: the types ask for each.
 */
export const OWN_PAGES = ['graph', /** The chat beside Why / Impact. */ 'side', /** The service board alone. */ 'board'] as const
export type OwnPage = (typeof OWN_PAGES)[number]
/** How many of these windows together, one for each ticket and kind. They take none of the places of `MAX_OUT`. */
export const MAX_OWN_PAGES = 3
/**
 * Where a window of a ticket can lead to: Claude's plan, what became of a folder that is gone, a tab, or its messages. From the window with the
 * whole ticket, to what is done in the app alone: Settings, and a thread that is to get a ticket of its own.
 */
export const APP_PARTS = ['plan', 'folder', 'graph', 'why', 'messages', 'settings', 'thread', 'board', 'worktrees'] as const
export type AppPart = (typeof APP_PARTS)[number]
/** What the page is to show. `turn`: of the chat, whose words are to be handed over. */
export interface LeadsTo {
  part?: AppPart
  turn?: string
}
export interface OwnPageOut {
  ticketId: string
  page: OwnPage
}

/** Where somebody is on a board: the view, which of its services, and in the first view the box that is open, with a step of its path. */
export interface BoardSpot {
  view: 'changed' | 'connects' | 'cases'
  service: number
  box?: string
  step?: number
}

/** What a page is for: the app itself, one ticket or its terminal, or a part of a ticket to read. `none`: its window is about to go. `isChosen`: a press for that terminal opened it. `to`: a press led here before the page was there. */
export type WindowSelf =
  | { is: 'app' }
  | { is: 'small'; ticketId: string; face: Face; isChosen: boolean; isOnTop: boolean; to?: LeadsTo }
  | { is: 'page'; page: OwnPage; ticketId: string; isOnTop: boolean; spot?: BoardSpot }
  | { is: 'none' }
export type PopoutAnswer = { ok: true } | { ok: false; reason: string }

export interface TdApi {
  tickets: {
    list(): Promise<Ticket[]>
    create(i: NewTicketInput): Promise<Ticket>
    start(id: string, o: StartOptions): Promise<Ticket>
    resume(id: string): Promise<Ticket>
    /** What can be made again of the folder of a ticket whose Resume said `FOLDER_GONE`. It changes nothing. */
    lookAtFolder(id: string): Promise<FolderLook>
    /** Makes that folder again and resumes. `seal`: that of what the user was shown; when main finds anything else, it only says so. */
    restore(id: string, seal: string): Promise<RestoreResult<Ticket>>
    /** Another model or effort for the ticket's Claude Code. While it runs, the command for it is typed into its terminal, never sent. */
    choose(id: string, change: ModelChange): Promise<ModelChoiceResult>
    /** Whether something listens on the ticket's port now. Only for one that is on screen: main looks once in 10 seconds at most. */
    portOpen(id: string): Promise<boolean>
    /** Opens what listens there in the browser. */
    openPort(id: string): Promise<void>
    /** Its folder may go after that (`doneFolder`), unless `leavesFolder` says that this is no press on "Mark done". It never waits for that. */
    markDone(id: string, leavesFolder?: true): Promise<Ticket>
    /** Opens a done ticket again, and not in To do: what is not answered in it waits. One that is open stays as it is. */
    reopen(id: string): Promise<Ticket>
    /**
     * Puts a ticket in To do or takes it out, or one of its Slack messages by its `ts`. A done ticket that is put there is open
     * again. Taking the ticket out takes its messages out too.
     */
    setTodo(id: string, on: boolean, messageTs?: string): Promise<Ticket>
    /** "Not for me": a tag of a Slack group in the ticket's own thread is shown no more. */
    notForMe(id: string): Promise<Ticket>
    /** A new manual ticket that is in To do. All of a long text is in its description. */
    addTodo(title: string): Promise<Ticket>
    /**
     * "Show as its own ticket": for a thread that is attached to the ticket, or a thread of a direct message. Resolves with the
     * thread's own ticket, which is never attached again. `threadTs` is the attached `SlackRef`'s, or the thread's first message.
     */
    splitThread(ticketId: string, channelId: string, threadTs: string): Promise<Ticket | Refusal>
    onChanged(cb: (t: Ticket) => void): () => void
    /** The Starts and Resumes that are on their way now, whichever window asked for them, and since when. */
    starting(): Promise<Record<string, number>>
    /** One began in another window, or came to nothing there (null). */
    onStarting(cb: (ticketId: string, since: number | null) => void): () => void
    /** A Start or Resume that failed after its call was answered, such as a Claude Code that ended at once. Also one whose page is not where it was pressed any more. */
    onStartFailed(cb: (ticketId: string, problem: StartProblem) => void): () => void
  }
  terminal: {
    write(id: string, d: string): void
    resize(id: string, c: number, r: number): void
    /** Buffered output plus the seq of the last chunk it contains; live chunks with seq <= that are already in `text`. */
    scrollback(id: string): Promise<{ text: string; seq: number }>
    /** In a small window: what stands on the second screen of its session, which has ended. `scrollback` has it from then on. */
    lastScreen(id: string, lines: string[]): void
    /** The output of the tickets whose terminal is in this window. */
    onData(cb: (id: string, d: string, seq: number) => void): () => void
    /** A session whose terminal is in another window has begun to write. */
    onBegun(cb: (id: string) => void): () => void
    /** Ids of tickets whose Claude Code process is alive. */
    running(): Promise<string[]>
    /** True while a paste (the starting message or a summary refresh) is still waiting to be typed into the terminal. */
    prefillPending(id: string): Promise<boolean>
    /** Resolves once Claude Code has its prompt and asks nothing of its own; false when the session has ended before. */
    whenUp(id: string): Promise<boolean>
    /**
     * Saves the images of one paste and pastes their paths, together and without Enter. Resolves once they are in, which can
     * take a while when Claude Code is only starting.
     */
    pasteImage(id: string, ...images: Uint8Array[]): Promise<PasteResult>
    /**
     * Whether all of these files, and at least one, are on disk: files copied in Finder are, and a picture that comes along
     * with copied text is not. Answers at once, for use while a paste event lasts, and never with a path.
     */
    onDisk(files: File[]): boolean
    /** Pastes the paths of dropped files, as `pasteImage` does. The page hands over the files and never learns a path. */
    dropFiles(id: string, files: File[]): Promise<PasteResult>
    onRunningChanged(cb: (ids: string[]) => void): () => void
  }
  events: {
    read(id: string): Promise<TdEvent[]>
    onEvent(cb: (ticketId: string, e: TdEvent) => void): () => void
  }
  summary: {
    read(id: string): Promise<TicketSummary | null>
    /** Pastes a request for a fresh summary into the ticket's terminal; rejects with "Session not running". */
    requestRefresh(id: string): Promise<void>
  }
  /** Claude's plans, and the user's comments on them. A refusal of an answer or a comment comes back as `ok: false` with its reason. */
  plans: {
    /** Of each ticket the latest plan, when there is something to do or to know about it. */
    list(): Promise<TicketPlan[]>
    onChanged(cb: (plan: TicketPlan) => void): () => void
    /** The kept plans before the latest one, oldest first, each with the comments that were written on it or sent with it. Only to read. */
    earlier(ticketId: string): Promise<TicketPlan[]>
    /** Types a request for a plan into the ticket's terminal, never sent; rejects with a reason in the user's words, or "Session not running". */
    ask(ticketId: string): Promise<void>
    /** Why the app would hear of no plan of this ticket, in the user's words; null when it would. */
    whyNotAsk(ticketId: string): Promise<string | null>
    /** A comment as it is now. It is saved with each letter, and an empty text takes it away. */
    comment(ticketId: string, c: PlanCommentInput): Promise<PlanResult>
    /** Counts one that was sent with an earlier version as not sent, so that it goes with the next click on Send. Sends nothing. */
    unsend(ticketId: string, commentId: string): Promise<PlanResult>
    /** Approves this very plan, while it waits: call it for a click of the user on that plan, and never otherwise. */
    approve(ticketId: string, planId: string, how: Approval): Promise<PlanResult>
    /** Sends this very plan back with all comments that are not sent. */
    sendBack(ticketId: string, planId: string): Promise<PlanResult>
    /** Once the plan is no longer open: types the comments into the terminal as a draft, without Enter. */
    toTerminal(ticketId: string, planId: string): Promise<PlanResult>
  }
  /** The questions that can be answered here, for the page "Waiting for you". What is open says the log (openQuestions.ts). A refusal comes back as `ok: false` with its reason. */
  questions: {
    /** Of each ticket that has some those that Claude Code holds open for the app. */
    list(): Promise<Record<string, HeldQuestion[]>>
    /** All of the ticket's, as they are now. */
    onChanged(cb: (ticketId: string, held: HeldQuestion[]) => void): () => void
    /** Allows this very call this one time, while it waits: call it for a click of the user on that question, and never otherwise. */
    allowOnce(ticketId: string, id: string): Promise<QuestionResult>
    /** `why` may be empty. */
    sayNo(ticketId: string, id: string, why: string): Promise<QuestionResult>
  }
  /** The sub-session beside Why / Impact. It reads and answers, with tools that can only read. None of these rejects. */
  side: {
    /** What was said so far, and whether something can be asked. Starts nothing and spends nothing. */
    read(ticketId: string): Promise<SideChat>
    onChanged(cb: (chat: SideChat) => void): () => void
    /** While an answer is written. */
    onWords(cb: (words: SideWords) => void): () => void
    /** Only for a press of the user: the first one branches off the main session. One question at a time for each ticket. */
    ask(ticketId: string, q: SideQuestion): Promise<SideResult>
    /** Ends the answer that is being written. What came of it stays. */
    stop(ticketId: string): Promise<SideResult>
    /** The next question branches off anew, so that it knows what the main session did since. Spends nothing itself. */
    renew(ticketId: string): Promise<SideResult>
    /** Takes away all that was said. */
    clear(ticketId: string): Promise<SideResult>
    /** Types what a turn has `forMain` into the main session's prompt as a draft, without Enter. */
    handOver(ticketId: string, turnId: string): Promise<SideResult>
    /** What waits for this window, once the chat is in it: what was typed in the other one, or a question that was pressed there. */
    take(ticketId: string): Promise<ForChat[]>
    /** Something waits for this window. */
    onWaiting(cb: (ticketId: string) => void): () => void
    /** In the app: the tickets for which something waits already, as after a start. */
    waiting(): Promise<string[]>
    /** Hands this on to the window that has it now: the chat, or the ticket's page. With a `question` that window comes to the front. */
    give(ticketId: string, what: Omit<ForChat, 'n'>): Promise<void>
    /** From a window with the chat or with the whole ticket: what it has that is not sent, all of it, whenever that changes. */
    keep(kept: KeptUnsent): void
  }
  testing: {
    /** Which code is in the ticket's folder now: a look that begins after this call. Never rejects for a look that failed. */
    look(id: string): Promise<CodeLook>
    /** What Claude has written down, and what the user has ticked. */
    read(id: string): Promise<TestingNotes>
    /** Ticks a step by hand, on the code that is there now, or takes the tick back: only for a click of the user on that step. */
    tick(id: string, stepKey: string, on: boolean): Promise<TestingNotes | Refusal>
    /** Pastes a request to run what is left into the ticket's terminal; the user sends it. Rejects with "Session not running". */
    askRuns(id: string): Promise<void>
    /** The same with a request to write a test plan. */
    askTestPlan(id: string): Promise<void>
    /** Puts the command of one run, by the id of its call, on the clipboard: main reads it from the log. */
    copyCommand(id: string, runId: string): Promise<CopiedCommand | Refusal>
    /** What the app sees of the ticket's folder now: files not committed, commits not pushed, and what Claude has said of this very code. Never rejects over git. */
    saw(id: string): Promise<Saw>
  }
  /** The status of a ticket's Jira issue. None of these rejects: a refusal or a doubt comes back as `ok: false` with its reason. */
  jira: {
    /** Whether the status can be changed from here, and how; asks Jira nothing and starts nothing. */
    route(ticketId: string): Promise<JiraRoute>
    /** The changes Jira allows now. Through Claude Code this is a background run and takes a while. */
    moves(ticketId: string): Promise<JiraMoves>
    /** Makes one change of the list last read for this ticket: call it for a click of the person on that change, and never otherwise. */
    move(ticketId: string, moveId: string): Promise<JiraMoveResult>
    /** Reads the issue once more, for a ticket whose last change nobody saw the end of (`jiraChange.isOpen`). Changes nothing in Jira. */
    check(ticketId: string): Promise<JiraMoveResult>
  }
  /** An answer in Slack, through the Slack connector of the user's Claude Code. Refused in a small window with the terminal alone. */
  slackReply: {
    /** What a click would do: send, or make a draft. Starts nothing, and never rejects. */
    way(): Promise<ReplyWay>
    /** Makes one call in Slack: only for a click of the person on that button, or his ⌘Enter in that field. Never rejects over a refusal. */
    sendReply(ticketId: string, r: ReplyRequest): Promise<ReplyResult>
    /** The person has looked in Slack: the app's note about an answer at that place goes. Sends nothing. */
    forget(place: ReplyPlace): Promise<void>
    /** Those that are on their way now, whichever window has sent them, and the `n` of the last one that is over. */
    going(): Promise<{ all: ReplyOnWay[]; n: number }>
    onGoing(cb: (all: ReplyOnWay[]) => void): () => void
    /** What came of one: the window that sent it may be gone by then. */
    onOver(cb: (over: ReplyOver) => void): () => void
  }
  /** A new ticket that is made somewhere else too. Refused in a small window. */
  newTicket: {
    /** What a click would do with the note: send it, or make a draft. Starts nothing. */
    noteWay(): Promise<ReplyWay>
    /** Slack was picked: the app learns who the user is there, once a day. It sends nothing. */
    prepareNote(): Promise<ReplyWay>
    /** Makes the ticket, and one call in Slack: only for a click of the person on that button, or his ⌘Enter in that dialog. */
    createWithNote(r: NoteRequest): Promise<NoteResult>
    /** The sessions that the user had begun himself and no ticket has: asked of Claude Code when he opens that way, and when he presses "Look again". */
    sessions(): Promise<OpenSessions>
    /** Makes a ticket of one of these: only for a click of the person on it. It ends nothing, and starts nothing. */
    takeOver(sessionId: string): Promise<TakeOverResult>
    /** The person has read what became of the note. */
    noteRead(ticketId: string): Promise<Ticket>
    /** Whether an issue can be made in Jira from here, and in which projects. Starts nothing. */
    issueWay(): Promise<JiraNewWay>
    /** The types of issue in a project, and what Jira wants for one of them. Kept for a day; `again` reads anew. Through Claude Code this takes a while. */
    issueTypes(project: JiraProject, again: boolean): Promise<JiraTypesResult>
    issueForm(project: JiraProject, typeId: string, again: boolean): Promise<JiraFormResult>
    /** Makes one issue in Jira: only for a click of the person on that button, or his ⌘Enter in that dialog. */
    createIssue(r: NewIssueRequest): Promise<NewIssueResult>
    /** The same for a ticket that is there, and joins the two: only for a click of the person on that button in the ticket's dialog, or his ⌘Enter there. */
    createIssueFor(r: NewIssueRequest, it: IssueFor): Promise<IssueForResult>
    /** Looks in Jira again for the issue that was asked for this ticket, and joins the two when it is there. Creates nothing. */
    lookForIssueFor(it: IssueFor): Promise<IssueForResult>
    /** For a ticket whose issue nobody saw the end of: looks in Jira again. Creates nothing. */
    lookForIssue(ticketId: string): Promise<NewIssueResult>
    /** The person says that it is this one, or that none is. */
    takeIssue(ticketId: string, key: string): Promise<NewIssueResult>
    issueNotThere(ticketId: string): Promise<NewIssueResult>
  }
  /** A search in all of Slack or Jira, and what stands under an epic there. None of these rejects: a refusal comes back as `ok: false` with its reason. */
  search: {
    /** Whether each can be searched now, and how; asks neither and starts nothing. */
    ways(): Promise<OutsideWays>
    /** One search for the words in `typed`: call it for a click of the person, and never otherwise. Resolves when it is over. */
    run(source: OutsideSource, typed: string): Promise<OutsideResult>
    stop(): void
    /**
     * What was found last under an epic, and whether and how it can be asked now; asks nobody and starts no program. `key`: that of its issue.
     * `again`: for a press of the person, and Claude Code is looked at anew. Waits for the end of a question about this very epic.
     */
    epicLook(key: string, again: boolean): Promise<EpicAsked>
    /** Asks Jira once for everybody's tasks right under an epic: for a press of the person on its button, and never otherwise. `via`: what that said. */
    askEpic(key: string, via: JiraVia): Promise<EpicResult>
    /** The ticket of one hit of the last search, or of what was found last under an epic: the one that has it already, or a new one. */
    makeTicket(hitId: string): Promise<OutsideTicket>
  }
  worktrees: {
    /**
     * `ownFolder`: it is where a start in this repo puts that ticket, and not one that it was given or that is in another place. `isUsers`: the user had
     * begun a session there himself that was taken over, so the app never removes it. `ofDone`: its ticket is done, and nobody else works there.
     */
    list(repo: string): Promise<Array<WorktreeInfo & { health: WorktreeHealth; ticketId?: string; ownFolder?: boolean; isUsers?: true; ofDone?: true }>>
    /** Folders that a restore left behind when it was cut short. The app never deletes them. */
    leftBehind(repo: string): Promise<string[]>
    /**
     * Runs the clean-up command of the repo there first, which can take minutes. `said`: what the user was told is half done there. When main
     * finds anything else, it removes nothing. `withoutCleanup`: the command has failed, and he wants the folder to go all the same.
     */
    remove(repo: string, path: string, said?: HalfDone, withoutCleanup?: true): Promise<RemoveResult>
    /**
     * Removes the folder of a done ticket, only when nothing at all is lost by it: nobody has looked into it. One at a time. `told`: the clean-up command
     * that stood at the button. With another one by now nothing runs, and the folder stays.
     */
    removeOfDone(ticketId: string, told?: string): Promise<RemoveResult>
    /** How much room that folder takes, in bytes. Null when that cannot be said in a while. */
    roomOf(ticketId: string): Promise<number | null>
    /** Gives an existing worktree of `repo` to a ticket; sets the ticket's repo when it has none. */
    adopt(ticketId: string, repo: string, path: string): Promise<Ticket>
  }
  graph: {
    impact(ticketId: string, o: { depth: number; cap: number }): Promise<ImpactResult>
    /** One reading at a time for each ticket: while one runs, this waits for the next. */
    change(ticketId: string): Promise<ChangeResult>
  }
  /** The service board of a ticket's change. None of these rejects, but for a press in a window that has just come to the front by itself (JUST_CAME in gate.ts). */
  board: BoardApi
  /** "What people get" of a ticket's change. None of these rejects, but for the two presses that cost, as those of the board. */
  people: PeopleApi
  /** The lines of the Changes tab. `on`: whose they are, `ON_TICKET` or the address of a pull request that was read before. */
  diff: {
    /** The files that `graph.change` has. One reading at a time for each ticket, shared with that one. */
    list(ticketId: string): Promise<DiffList>
    /** One file of the last list. `whole`: also when it is so large that it is shown on request alone. */
    file(ticketId: string, on: string, path: string, whole: boolean): Promise<ReadBody>
    /** The tick "Viewed", for the lines that were shown (`seal`). It goes from the file when they are others. */
    view(ticketId: string, on: string, path: string, isViewed: boolean, seal?: string): Promise<ReviewResult>
    /**
     * Reads a pull request from GitHub with the user's `gh`: the one of the ticket's branch (null), or what he typed, a link or a number.
     * Changes nothing there, and checks nothing out. `byItself`: nobody has pressed anything for it, so it is read only from where `gh` is
     * signed in.
     */
    pull(ticketId: string, typed: string | null, byItself?: boolean): Promise<PullResult>
    /** All lines of a file of a pull request that was read, for what stands between its parts. Null when nobody has them. */
    after(ticketId: string, on: string, path: string): Promise<string[] | null>
    /** What the user wrote beside the lines. */
    notes(ticketId: string): Promise<ReviewNotes>
    onNotes(cb: (notes: ReviewNotes) => void): () => void
    /** A comment as it is now. It is saved with each letter, and an empty text takes it away. */
    comment(ticketId: string, c: CommentInput): Promise<ReviewResult>
    /** One that was put into the terminal counts as open again, for the next time. Types nothing. */
    again(ticketId: string, commentId: string): Promise<ReviewResult>
    /** One comment with its place and the words of its lines, as main has saved it, on the clipboard. */
    copy(ticketId: string, commentId: string): Promise<ReviewResult>
    /** Types all open comments on these lines into the terminal as one draft, without Enter: only for a press of the user on that button. */
    toClaude(ticketId: string, on: string): Promise<ReviewResult>
    /** What stands above the comments of a review. Saved with each letter. */
    text(ticketId: string, on: string, text: string): Promise<ReviewResult>
    /** Sends one review to GitHub: only for a press of the person on "Send" under what is shown there. Never rejects over a refusal. */
    sendReview(ticketId: string, r: ReviewRequest): Promise<SendResult>
    /** The person has looked on GitHub whether a review is there that nobody saw arrive. Sends nothing. */
    settle(ticketId: string, on: string, isThere: boolean): Promise<ReviewResult>
  }
  /** Other tickets at work that change a file of this one. Main looks by itself; nothing here writes anywhere but in the app's own data. */
  sameFile: {
    /** The ticket is on screen: what is known of it is told at once (`onChanged`), and then main looks again. */
    look(ticketId: string): void
    /** Of all tickets, for a page of the app that begins anew. */
    list(): Promise<SameFile[]>
    onChanged(cb: (known: SameFile) => void): () => void
    /** The line about these files goes. It comes back only for something else, or once "other lines" became "the same lines". */
    putAway(ticketId: string, shown: PutAway[]): Promise<void>
    /** From a ticket's own window: the app comes to the front with the other ticket, when both change a file as far as main knows. */
    openOther(ticketId: string, other: string): Promise<void>
  }
  /** The folder of a ticket that was just marked done (doneFolder.ts). Main has all of it, so that no window that closes changes anything. */
  doneFolder: {
    /** Of all tickets, for a page of the app that begins anew. */
    list(): Promise<Array<{ ticketId: string; state: DoneFolder }>>
    /** The same of one and of those that are joined to it, for its own window. */
    read(ticketId: string): Promise<Array<{ ticketId: string; state: DoneFolder }>>
    onChanged(cb: (ticketId: string, state: DoneFolder | null) => void): () => void
    /** To "Remove its folder too?". */
    answer(ticketId: string, isYes: boolean): Promise<void>
    /** Opens the ticket again. When its folder is gone by then, it is made again after that, and `onChanged` says how it went. */
    undo(ticketId: string): Promise<Ticket>
    putAway(ticketId: string): Promise<void>
  }
  /** The folders that the user has made (folders.ts), for the list "In folders". Only the window of the app has them. */
  folders: {
    list(): Promise<OwnFolder[]>
    onChanged(cb: (all: OwnFolder[]) => void): () => void
    /** `all`: the ticket's whole conversation in Slack or Teams belongs to that folder from now on, which is one of the user's own. */
    put(ticketId: string, to: FolderTarget, all: boolean): Promise<FolderMoved | Refusal>
    rename(id: string, name: string): Promise<OwnFolder[] | Refusal>
    /** No ticket goes with it: each stands where it belongs by itself. */
    remove(id: string): Promise<OwnFolder[]>
    /** Undoes that, for as long as the app runs. */
    putBack(id: string): Promise<OwnFolder[] | Refusal>
  }
  /** Tickets that the user joins by hand (docs/architecture/joined.md). */
  joined: {
    /** `leads`: the one that the window has said would lead. When that is another one by now, nothing is joined. `also`: more of the same press, which one "Undo" takes back with it. */
    join(ticketId: string, withId: string, leads: string, also?: readonly string[], said?: PauseSaid): Promise<Joined | HalfJoined | Refusal>
    /** What each of these has whose session could be paused. It changes nothing. */
    look(ticketIds: readonly string[]): Promise<Worked[]>
    /** The ticket is by itself again, as it was before it was joined. */
    separate(ticketId: string): Promise<Ticket | Refusal>
    /** Takes back the last join (`Joined.n`), with all that it has changed. What was typed for Claude it cannot take back. */
    undo(n: number): Promise<JoinUndone | HalfJoined | Refusal>
    /** Types what Claude does not know yet of the tickets that are joined to this one into its session, as a draft that the user sends. */
    tell(ticketId: string): Promise<TellResult>
    /** The user keeps the sessions of all of these: each has the others beside it, and nothing else is changed. */
    keepBoth(ticketIds: readonly string[]): Promise<{ ok: true } | Refusal>
    /** Those that this ticket has beside it, and what is new in each for its Claude. */
    besides(ticketId: string): Promise<Beside[]>
    /** Types what is new in the other one into the session of this ticket, as a draft that the user sends. */
    tellBeside(ticketId: string, otherId: string): Promise<TellResult>
    /** "No longer together", on both sides. */
    notBeside(ticketId: string, otherId: string): Promise<{ ok: true } | Refusal>
  }
  /** Tickets that look like the same work (docs/architecture/matches.md). Nothing here joins any. */
  matches: {
    view(): Promise<MatchView>
    onChanged(cb: (view: MatchView) => void): () => void
    /** The question is on the screen. Of each group all that were found together: nobody is asked about two of them again. */
    asked(groups: readonly (readonly string[])[]): Promise<void>
    /** For good. Each pair is of two tickets, and of all that are joined to them. */
    keepApart(pairs: readonly (readonly [string, string])[]): Promise<void>
    /** Only for a press: it starts Claude Code once, with a small model. */
    lookNow(): Promise<{ ok: true } | Refusal>
  }
  /** Which Slack groups the user is in, as Slack does not say it (docs/architecture/slack-groups.md). */
  slackGroups: {
    view(): Promise<GroupsView>
    onChanged(cb: (view: GroupsView) => void): () => void
    /** Only of what was shown. The user's own go into the settings, with their names, and onto the tickets that are there. */
    answer(said: { mine: Array<{ id: string; name?: string }>; not: string[] }): Promise<void>
    /** For a press alone: the next check looks through Slack again. */
    lookAgain(): Promise<void>
    /** A link to a message that tags a group. `isThere`: the app has it, else the next check reads its thread. */
    addLink(url: string): Promise<{ ok: true; isThere: boolean } | Refusal>
  }
  watcher: {
    status(): Promise<WatcherStatus>
    checkNow(): void
    onStatus(cb: (s: WatcherStatus) => void): () => void
    /** Pause (false) or resume (true) the watcher; remembered in settings. A launch that holds it off refuses, saving nothing. */
    setEnabled(enabled: boolean): Promise<WatcherSwitchResult>
    /** The answer to `WatcherStatus.older`. Reading them begins at once; leaving them lets a running check end. */
    olderDays(answer: OlderAnswer): void
    /** The last runs, newest first. */
    runs(): Promise<WatcherRun[]>
    onRuns(cb: (runs: WatcherRun[]) => void): () => void
  }
  /** The checks of Microsoft Teams, which are apart from the watcher's. Turned on and off by `settings.patch`. */
  teams: {
    status(): Promise<TeamsStatus>
    checkNow(): void
    onStatus(cb: (s: TeamsStatus) => void): () => void
    /** Puts the report of the last checks on the clipboard, and gives the same text. It holds nothing that was read. */
    copyReport(): Promise<string>
  }
  /** What is left of the limits of Claude and of other providers. */
  usage: {
    read(): Promise<ProviderUsage[]>
    /** The card was opened: main asks those that can be asked, once a minute at most. No run of Claude Code is ever made for it. */
    look(): void
    onChanged(cb: (all: ProviderUsage[]) => void): () => void
    /** What the app's own runs of Claude Code took, today and in the last seven days. */
    ofApp(): Promise<AppUsage>
  }
  /** How each repo's branches are named, learnt from the names that git has of its server (shared/branchForm.ts). */
  branches: {
    /** What is known, at once. Main looks behind it at those of `use` whose look is a day old, and `onChanged` says what came of it. */
    forms(use: string[]): Promise<Record<string, BranchFound>>
    onChanged(cb: (all: Record<string, BranchFound>) => void): () => void
  }
  /** How full Claude's memory of a ticket's conversation is, and what is kept from before each time it was made shorter. */
  memory: {
    read(ticketId: string): Promise<TicketMemory>
    /** The ticket is on screen: main looks at the user's settings, and while Claude works at Claude Code's record, every 30 seconds at most. */
    look(ticketId: string): void
    onChanged(cb: (memory: TicketMemory) => void): () => void
    /** Null when it is not kept any more. */
    checkpoint(ticketId: string, id: string): Promise<Checkpoint | null>
    /** It was read, or its line was closed. */
    seen(ticketId: string, id: string): void
  }
  /** The meetings of today and the next working day (src/main/meetings/). */
  meetings: {
    read(): Promise<MeetingsView>
    /** The user's choice, by a press: from here on that calendar is read. For the Mac's own macOS asks him then. */
    use(from: MeetingsFrom): Promise<MeetingOpened>
    /** Reads them again now. */
    again(): Promise<void>
    /** Opens the call, or the meeting's page. Main has the address, and the window never sees it. */
    open(id: string): Promise<MeetingOpened>
    /** A page of the System Settings: where the permission is, or the accounts of the Mac. */
    goTo(page: MeetingPage): Promise<void>
    onChanged(cb: (view: MeetingsView) => void): () => void
  }
  settings: {
    read(): Promise<Settings>
    /**
     * Saves only the fields in the patch, after every earlier change, and resolves with the settings main saved (repo
     * paths made real). The watcher switch is not a field here: it saves through `watcher.setEnabled`.
     */
    patch(p: SettingsPatch): Promise<Settings>
    /** The plugins that are on in the user's Claude Code, for "What a ticket session loads". Their settings are only read. */
    sessionPlugins(): Promise<SessionPluginsView>
    /** What main has saved, whichever window or part of the app has changed it. */
    onSaved(cb: (s: Settings) => void): () => void
    /** Rejects, in words for the user, for a folder that is no git repository. */
    pickRepo(): Promise<string | null>
    /** The saved repos in which no ticket can start, by path, each with the reason in words for the user. */
    repoProblems(): Promise<Record<string, string>>
    /** What was repaired in settings.json, and the files that could not be read or used, in plain words (see `isFileNotice`). */
    notices(): Promise<string[]>
    /** Optional direct Jira connection with an API token. The token goes in with `save` and never comes back out. */
    jira: {
      status(): Promise<JiraStatus>
      /** Rejects with a plain message (bad address, no secure storage). Starts a first read of Jira in the background. */
      save(c: JiraCredentials): Promise<void>
      clear(): Promise<void>
      test(): Promise<{ ok: boolean; message: string }>
      /** Reads Jira now. Never rejects; a failure comes back as `ok: false`. */
      syncNow(): Promise<{ ok: boolean; message: string }>
      onStatus(cb: (s: JiraStatus) => void): () => void
    }
  }
  /** Built-in themes and the user's theme files (`<appData>/themes/*.json`), re-checked on every list. */
  themes: {
    list(): Promise<ThemeInfo[]>
    /** Main's own file dialog picks the file (the renderer never names a path); it is checked, then copied in as `<id>.json`. */
    import(): Promise<ThemeImportResult>
    /** Opens the themes folder, and only that folder, in the file manager. */
    openFolder(): Promise<void>
  }
  /** The text the app adds to ticket sessions, and the user's prompt packs (`<appData>/prompt-packs/*.json`). */
  prompts: {
    preview(type: TicketSource): Promise<PromptPreview>
    /** Checked again on every list. */
    listPacks(): Promise<PromptPackInfo[]>
    /** Main's own file dialog picks the file; it is checked, then copied in as `<id>.json`. Importing never enables it. */
    importPack(): Promise<PromptPackImportResult>
  }
  /** The windows that hold one chat each. */
  popouts: {
    /** Which window this page is in. To be asked once, before anything is drawn. */
    self(): Promise<WindowSelf>
    /** The tickets whose terminal is in a window of its own. */
    list(): Promise<TicketsOut>
    onChanged(cb: (out: string[], whole: string[]) => void): () => void
    /** From the app's window: all of the ticket goes into a window of its own, also one without a session. Where its terminal is out already, that window grows. */
    openTicket(ticketId: string): Promise<PopoutAnswer>
    /** In a small window: it shows this from now on. Gives what it shows by then, or undefined for a window that is gone. */
    setFace(face: Face): Promise<FaceNow | undefined>
    /** In a small window: a press in the app has changed what it shows. */
    onFace(cb: (now: FaceNow) => void): () => void
    /**
     * From the app's window: a press of the user on that ticket. `later`: the press was some time ago, such as before a Resume, and says
     * whether they are still at that ticket. If not, the window opens without the keyboard. One that is there already stays where it is.
     */
    open(ticketId: string, later?: { isChosen: boolean }): Promise<PopoutAnswer>
    /** From the window that shows the ticket's page: a part of it in a window of its own. One that is there comes to the front. `spot`: of a board, where it begins. */
    openOwnPage(ticketId: string, page: OwnPage, spot?: BoardSpot): Promise<PopoutAnswer>
    /** In the window of a board: a press in the app leads to this place on it. */
    onSpot(cb: (spot: BoardSpot) => void): () => void
    /** Which parts of tickets are in windows of their own. */
    ownPages(): Promise<OwnPageOut[]>
    onOwnPages(cb: (out: OwnPageOut[]) => void): () => void
    /** From the window that shows the ticket's page: closes that one. */
    closeOwnPage(ticketId: string, page: OwnPage): void
    /** From the app's window: brings the ticket's window to the front, into its terminal. With `to` it is for the page there, and nobody is in its terminal. */
    show(ticketId: string, to?: LeadsTo): void
    /** The terminal goes back into the app. In a small window it is that one's own, whatever is named. */
    bringBack(ticketId: string): void
    /** In a window of a ticket: the page of that ticket comes to the front, in the app or in the window that has all of it. `turn`: of the chat, whose words are to be handed over there. */
    openPage(part?: AppPart, turn?: string): void
    /** In a small window: keeps it over the windows of other apps, or not any more. */
    setOnTop(isOnTop: boolean): void
    /** In a small window: the user has looked at its ticket. */
    seen(): void
    /** In the app's window: the ticket was looked at in its own one. `isWhole`: with its messages. */
    onSeen(cb: (ticketId: string, isWhole: boolean) => void): () => void
    /** In a small window: somebody pressed for its terminal, somewhere else. */
    onChoose(cb: () => void): () => void
    /** This window may come to the front without a press for its terminal: nobody is in it from now on. Until `rested` with the same `n` main takes no key. `isByItself`: as another window closed or went away, and not by a press that led here. */
    onRest(cb: (n: number, isByItself: boolean) => void): () => void
    rested(n: number): void
    /** Whether nobody can see this window, as when others lie over it. */
    covered(isCovered: boolean): void
  }
  system: {
    /** `recheck` drops the cached answer and looks again (the Re-check button). */
    claudeInfo(recheck?: boolean): Promise<ClaudeInfo>
    openFile(path: string, line?: number): Promise<void>
    /**
     * Opens a link in the browser: https on atlassian.net or slack.com, a ticket's Jira issue or Slack thread; any other https
     * address only when it stands in a saved Slack message. Main checks that itself.
     */
    openLink(url: string): Promise<void>
    /** Where the app itself connects with the current settings (Settings → About); empty by default. */
    networkList(): Promise<NetworkEntry[]>
    /** A message for the window: about one ticket, or with an empty `ticketId`, about the app (a Claude Code update). */
    onNotice(cb: (ticketId: string, message: string) => void): () => void
    /**
     * What main has just told the person of, for the window to glow. Sent at once, also while nobody can see the app, as behind
     * other windows or a locked screen: `inFront` is false then. An empty batch only says that the app is in front again.
     */
    onNotices(cb: (batch: Notice[], inFront: boolean) => void): () => void
    /**
     * The app asks the window to select a ticket, e.g. after a click on a notification; `terminal` also shows its terminal. `part`: from
     * its own window, to read Claude's plan, to say what becomes of a folder that is gone, or a tab. `turn`: of the chat, to be handed over.
     */
    onSelectTicket(cb: (ticketId: string, opts?: { terminal?: boolean; part?: AppPart; turn?: string }) => void): () => void
    /** A smoke, end-to-end or screenshot run (never in a packaged app): the onboarding tour does not start by itself. */
    testRun(): Promise<boolean>
    /** Whether the Mac is kept awake now, because Claude works (Settings → General). */
    keepingAwake(): Promise<boolean>
    onKeepingAwake(cb: (active: boolean) => void): () => void
  }
  /** What the app needs on this computer: git, Claude Code, and to be signed in there. */
  setup: {
    /** `again`: Claude Code is looked for anew too. */
    look(again?: boolean): Promise<SetupCheck>
    /** Puts one of the commands of `SETUP_COMMANDS` on the clipboard. The app never runs them. */
    copy(command: SetupCommand): Promise<void>
  }
}

export const IPC = {
  ticketsList: 'tickets:list',
  ticketsCreate: 'tickets:create',
  ticketsStart: 'tickets:start',
  ticketsResume: 'tickets:resume',
  ticketsPortOpen: 'tickets:portOpen',
  ticketsOpenPort: 'tickets:openPort',
  ticketsLookAtFolder: 'tickets:lookAtFolder',
  ticketsRestore: 'tickets:restore',
  ticketsChoose: 'tickets:choose',
  ticketsMarkDone: 'tickets:markDone',
  ticketsReopen: 'tickets:reopen',
  ticketsSetTodo: 'tickets:setTodo',
  ticketsNotForMe: 'tickets:notForMe',
  ticketsAddTodo: 'tickets:addTodo',
  ticketsSplitThread: 'tickets:splitThread',
  ticketsOnChanged: 'tickets:onChanged',
  ticketsStarting: 'tickets:starting',
  ticketsOnStarting: 'tickets:onStarting',
  ticketsOnStartFailed: 'tickets:onStartFailed',
  terminalWrite: 'terminal:write',
  terminalResize: 'terminal:resize',
  terminalScrollback: 'terminal:scrollback',
  terminalLastScreen: 'terminal:lastScreen',
  terminalOnData: 'terminal:onData',
  terminalOnBegun: 'terminal:onBegun',
  terminalPrefillPending: 'terminal:prefillPending',
  terminalWhenUp: 'terminal:whenUp',
  terminalPasteImage: 'terminal:pasteImage',
  terminalDropFiles: 'terminal:dropFiles',
  terminalRunning: 'terminal:running',
  terminalOnRunningChanged: 'terminal:onRunningChanged',
  eventsRead: 'events:read',
  eventsOnEvent: 'events:onEvent',
  summaryRead: 'summary:read',
  summaryRequestRefresh: 'summary:requestRefresh',
  plansList: 'plans:list',
  plansOnChanged: 'plans:onChanged',
  plansEarlier: 'plans:earlier',
  plansAsk: 'plans:ask',
  plansWhyNotAsk: 'plans:whyNotAsk',
  plansComment: 'plans:comment',
  plansUnsend: 'plans:unsend',
  plansApprove: 'plans:approve',
  plansSendBack: 'plans:sendBack',
  plansToTerminal: 'plans:toTerminal',
  questionsList: 'questions:list',
  questionsOnChanged: 'questions:onChanged',
  questionsAllow: 'questions:allowOnce',
  questionsSayNo: 'questions:sayNo',
  sideRead: 'side:read',
  sideOnChanged: 'side:onChanged',
  sideOnWords: 'side:onWords',
  sideAsk: 'side:ask',
  sideStop: 'side:stop',
  sideRenew: 'side:renew',
  sideClear: 'side:clear',
  sideHandOver: 'side:handOver',
  sideTake: 'side:take',
  sideOnWaiting: 'side:onWaiting',
  sideWaiting: 'side:waiting',
  sideGive: 'side:give',
  sideKeep: 'side:keep',
  testingLook: 'testing:look',
  testingRead: 'testing:read',
  testingTick: 'testing:tick',
  testingAskRuns: 'testing:askRuns',
  testingAskPlan: 'testing:askPlan',
  testingCopyCommand: 'testing:copyCommand',
  testingSaw: 'testing:saw',
  jiraRoute: 'jira:route',
  jiraMoves: 'jira:moves',
  jiraMove: 'jira:move',
  jiraCheck: 'jira:check',
  slackReplyWay: 'slackReply:way',
  slackReplySend: 'slackReply:send',
  slackReplyForget: 'slackReply:forget',
  slackReplyGoing: 'slackReply:going',
  slackReplyOnGoing: 'slackReply:onGoing',
  slackReplyOnOver: 'slackReply:onOver',
  newTicketNoteWay: 'newTicket:noteWay',
  newTicketPrepareNote: 'newTicket:prepareNote',
  newTicketWithNote: 'newTicket:withNote',
  newTicketSessions: 'newTicket:sessions',
  newTicketTakeOver: 'newTicket:takeOver',
  newTicketNoteRead: 'newTicket:noteRead',
  newTicketIssueWay: 'newTicket:issueWay',
  newTicketIssueTypes: 'newTicket:issueTypes',
  newTicketIssueForm: 'newTicket:issueForm',
  newTicketCreateIssue: 'newTicket:createIssue',
  newTicketCreateIssueFor: 'newTicket:createIssueFor',
  newTicketLookForIssueFor: 'newTicket:lookForIssueFor',
  newTicketLookForIssue: 'newTicket:lookForIssue',
  newTicketTakeIssue: 'newTicket:takeIssue',
  newTicketIssueNotThere: 'newTicket:issueNotThere',
  searchWays: 'search:ways',
  searchRun: 'search:run',
  searchEpicLook: 'search:epicLook',
  searchAskEpic: 'search:askEpic',
  searchStop: 'search:stop',
  searchMakeTicket: 'search:makeTicket',
  worktreesList: 'worktrees:list',
  worktreesLeftBehind: 'worktrees:leftBehind',
  worktreesRemove: 'worktrees:remove',
  worktreesAdopt: 'worktrees:adopt',
  worktreesRemoveOfDone: 'worktrees:removeOfDone',
  worktreesRoomOf: 'worktrees:roomOf',
  doneFolderList: 'doneFolder:list',
  doneFolderRead: 'doneFolder:read',
  doneFolderOnChanged: 'doneFolder:onChanged',
  doneFolderAnswer: 'doneFolder:answer',
  doneFolderUndo: 'doneFolder:undo',
  doneFolderPutAway: 'doneFolder:putAway',
  graphImpact: 'graph:impact',
  graphChange: 'graph:change',
  boardRead: 'board:read',
  boardDraw: 'board:draw',
  boardStop: 'board:stop',
  boardStep: 'board:step',
  boardPicture: 'board:picture',
  boardCopyPicture: 'board:copyPicture',
  boardOnChanged: 'board:onChanged',
  peopleRead: 'people:read',
  peopleFollow: 'people:follow',
  peopleAgain: 'people:again',
  peopleStop: 'people:stop',
  peopleMark: 'people:mark',
  peopleWhose: 'people:whose',
  peopleToClaude: 'people:toClaude',
  peopleOnChanged: 'people:onChanged',
  sameFileLook: 'sameFile:look',
  sameFileList: 'sameFile:list',
  sameFileOnChanged: 'sameFile:onChanged',
  sameFilePutAway: 'sameFile:putAway',
  sameFileOpenOther: 'sameFile:openOther',
  foldersList: 'folders:list',
  foldersOnChanged: 'folders:onChanged',
  foldersPut: 'folders:put',
  foldersRename: 'folders:rename',
  foldersRemove: 'folders:remove',
  foldersPutBack: 'folders:putBack',
  joinedJoin: 'joined:join',
  joinedLook: 'joined:look',
  joinedSeparate: 'joined:separate',
  joinedUndo: 'joined:undo',
  joinedTell: 'joined:tell',
  joinedKeepBoth: 'joined:keep-both',
  joinedBesides: 'joined:besides',
  joinedTellBeside: 'joined:tell-beside',
  joinedNotBeside: 'joined:not-beside',
  matchesView: 'matches:view',
  matchesOnChanged: 'matches:onChanged',
  matchesAsked: 'matches:asked',
  matchesKeepApart: 'matches:keepApart',
  matchesLookNow: 'matches:lookNow',
  slackGroupsView: 'slackGroups:view',
  slackGroupsOnChanged: 'slackGroups:onChanged',
  slackGroupsAnswer: 'slackGroups:answer',
  slackGroupsLookAgain: 'slackGroups:lookAgain',
  slackGroupsAddLink: 'slackGroups:addLink',
  diffList: 'diff:list',
  diffFile: 'diff:file',
  diffView: 'diff:view',
  diffPull: 'diff:pull',
  diffAfter: 'diff:after',
  diffNotes: 'diff:notes',
  diffOnNotes: 'diff:onNotes',
  diffComment: 'diff:comment',
  diffAgain: 'diff:again',
  diffCopy: 'diff:copy',
  diffToClaude: 'diff:toClaude',
  diffText: 'diff:text',
  diffSend: 'diff:send',
  diffSettle: 'diff:settle',
  watcherStatus: 'watcher:status',
  watcherCheckNow: 'watcher:checkNow',
  watcherOnStatus: 'watcher:onStatus',
  watcherSetEnabled: 'watcher:setEnabled',
  watcherOlderDays: 'watcher:olderDays',
  watcherRuns: 'watcher:runs',
  watcherOnRuns: 'watcher:onRuns',
  teamsStatus: 'teams:status',
  teamsCheckNow: 'teams:checkNow',
  teamsOnStatus: 'teams:onStatus',
  teamsCopyReport: 'teams:copyReport',
  branchForms: 'branches:forms',
  branchOnChanged: 'branches:onChanged',
  usageRead: 'usage:read',
  usageLook: 'usage:look',
  usageOfApp: 'usage:ofApp',
  usageOnChanged: 'usage:onChanged',
  memoryRead: 'memory:read',
  memoryLook: 'memory:look',
  memoryOnChanged: 'memory:onChanged',
  memoryCheckpoint: 'memory:checkpoint',
  memorySeen: 'memory:seen',
  meetingsRead: 'meetings:read',
  meetingsUse: 'meetings:use',
  meetingsAgain: 'meetings:again',
  meetingsOpen: 'meetings:open',
  meetingsGoTo: 'meetings:goTo',
  meetingsOnChanged: 'meetings:onChanged',
  settingsRead: 'settings:read',
  settingsPatch: 'settings:patch',
  settingsSessionPlugins: 'settings:sessionPlugins',
  settingsOnSaved: 'settings:onSaved',
  settingsPickRepo: 'settings:pickRepo',
  settingsRepoProblems: 'settings:repoProblems',
  settingsNotices: 'settings:notices',
  settingsJiraStatus: 'settings:jira:status',
  settingsJiraSave: 'settings:jira:save',
  settingsJiraClear: 'settings:jira:clear',
  settingsJiraTest: 'settings:jira:test',
  settingsJiraSyncNow: 'settings:jira:syncNow',
  settingsJiraOnStatus: 'settings:jira:onStatus',
  themesList: 'themes:list',
  themesImport: 'themes:import',
  themesOpenFolder: 'themes:openFolder',
  promptsPreview: 'prompts:preview',
  promptsListPacks: 'prompts:listPacks',
  promptsImportPack: 'prompts:importPack',
  popoutsSelf: 'popouts:self',
  popoutsList: 'popouts:list',
  popoutsOnChanged: 'popouts:onChanged',
  popoutsOpen: 'popouts:open',
  popoutsOpenTicket: 'popouts:openTicket',
  popoutsSetFace: 'popouts:setFace',
  popoutsOnFace: 'popouts:onFace',
  popoutsOnSpot: 'popouts:onSpot',
  popoutsOpenOwnPage: 'popouts:openOwnPage',
  popoutsOwnPages: 'popouts:ownPages',
  popoutsOnOwnPages: 'popouts:onOwnPages',
  popoutsCloseOwnPage: 'popouts:closeOwnPage',
  popoutsShow: 'popouts:show',
  popoutsBringBack: 'popouts:bringBack',
  popoutsOpenPage: 'popouts:openPage',
  popoutsSetOnTop: 'popouts:setOnTop',
  popoutsSeen: 'popouts:seen',
  popoutsOnSeen: 'popouts:onSeen',
  popoutsOnChoose: 'popouts:onChoose',
  popoutsOnRest: 'popouts:onRest',
  popoutsRested: 'popouts:rested',
  popoutsCovered: 'popouts:covered',
  systemClaudeInfo: 'system:claudeInfo',
  systemOpenFile: 'system:openFile',
  systemOpenLink: 'system:openLink',
  systemNetworkList: 'system:networkList',
  systemOnNotice: 'system:onNotice',
  systemOnNotices: 'system:onNotices',
  systemOnSelectTicket: 'system:onSelectTicket',
  systemTestRun: 'system:testRun',
  systemKeepingAwake: 'system:keepingAwake',
  systemOnKeepingAwake: 'system:onKeepingAwake',
  setupLook: 'setup:look',
  setupCopy: 'setup:copy'
} as const
