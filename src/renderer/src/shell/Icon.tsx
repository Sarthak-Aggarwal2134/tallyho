// One line-icon set for the whole app (spec §5.0 "Icons"): Lucide, imported by name so only these ship.
import {
  Bell,
  Bookmark,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  CircleQuestionMark,
  Clock,
  Cloud,
  CloudAlert,
  Coffee,
  Columns2,
  Database,
  Diamond,
  Eye,
  File,
  Files,
  Folder,
  GitBranch,
  Layers2,
  LayoutDashboard,
  Lightbulb,
  Link2,
  List,
  ListChecks,
  MessageCircle,
  MessageSquare,
  OctagonX,
  PanelBottom,
  PanelLeft,
  Pencil,
  PictureInPicture2,
  Pin,
  Play,
  Plus,
  Radar,
  RotateCw,
  Search,
  Server,
  Share2,
  SlidersHorizontal,
  Terminal,
  Ticket,
  Trash2,
  TriangleAlert,
  Undo2,
  UserRound,
  Users,
  Workflow,
  Wrench,
  X,
  type LucideIcon,
  Paperclip
} from 'lucide-react'

const ICONS = {
  ticket: Ticket,
  'git-branch': GitBranch,
  radar: Radar,
  'sliders-horizontal': SlidersHorizontal,
  search: Search,
  plus: Plus,
  /** Slack. */
  'message-circle': MessageCircle,
  /** Microsoft Teams. */
  'message-square': MessageSquare,
  /** Jira. */
  diamond: Diamond,
  pencil: Pencil,
  check: Check,
  /** To do: filled when it is there. */
  bookmark: Bookmark,
  /** A Slack group. */
  users: Users,
  bot: Bot,
  terminal: Terminal,
  file: File,
  /** Two tickets change one file. */
  files: Files,
  /** The two views of the list: by status, and in folders. */
  list: List,
  folder: Folder,
  workflow: Workflow,
  'share-2': Share2,
  lightbulb: Lightbulb,
  /** Any other tool call. */
  wrench: Wrench,
  /** The layout presets (spec §5.2): Dashboard first, Side by side, Flip; and Flip's dashboard face. */
  'panel-bottom': PanelBottom,
  /** Hides the sidebar, and brings it back. */
  'panel-left': PanelLeft,
  'columns-2': Columns2,
  'layers-2': Layers2,
  'layout-dashboard': LayoutDashboard,
  /** The rail's "?": replays the onboarding tour. */
  'circle-question-mark': CircleQuestionMark,
  /** Joins a ticket with another one. */
  'link-2': Link2,
  /** Opens a list below it. */
  'chevron-down': ChevronDown,
  /** A chat in a window of its own, and the way back from there. */
  'picture-in-picture-2': PictureInPicture2,
  'undo-2': Undo2,
  pin: Pin,
  paperclip: Paperclip,
  /** The status bar's cup: the Mac is kept awake. */
  coffee: Coffee,
  /** The steps of a story (dashboard/change/Scene.tsx). */
  play: Play,
  cloud: Cloud,
  'cloud-alert': CloudAlert,
  database: Database,
  user: UserRound,
  'list-checks': ListChecks,
  clock: Clock,
  /** The meetings above the page. */
  calendar: CalendarDays,
  'rotate-cw': RotateCw,
  bell: Bell,
  'octagon-x': OctagonX,
  x: X,
  'trash-2': Trash2,
  'circle-dot': CircleDot,
  /** What stands on a service board (dashboard/board/). */
  server: Server,
  eye: Eye,
  'triangle-alert': TriangleAlert
} satisfies Record<string, LucideIcon>

export type IconName = keyof typeof ICONS

/** A decorative icon (hidden from screen readers): 14 px, stroke 1.8, in the current text colour. */
export function Icon({ name, size = 14, strokeWidth = 1.8, className }: { name: IconName; size?: number; strokeWidth?: number; className?: string }) {
  const Svg = ICONS[name]
  return <Svg size={size} strokeWidth={strokeWidth} className={className ? `icon ${className}` : 'icon'} data-icon={name} aria-hidden="true" focusable="false" />
}
